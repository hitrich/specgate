import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import {
  VerificationReceiptSchema,
  verifyReceiptSignature,
  verifyReceiptSignatureWebCrypto,
} from '@specgate/core';
import {
  AdversarialVerifierError,
  autoDetectCheckCommands,
  buildBwrapArgs,
  buildDockerArgs,
  createIsolatedWorktree,
  runAdversarialVerifier,
  runSandboxedCheck,
  verifyRepository,
} from '../src/index.js';

const execFileAsync = promisify(execFile);

const tempDirsToClean: string[] = [];

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', args, { cwd });
  return stdout.trim();
}

async function createTempBillingRepo(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'specgate-verifier-test-'));
  tempDirsToClean.push(dir);

  await git(dir, ['init', '-b', 'main']);
  await git(dir, ['config', 'user.email', 'test@specgate.dev']);
  await git(dir, ['config', 'user.name', 'SpecGate Test']);

  await fs.mkdir(path.join(dir, 'src'), { recursive: true });
  await fs.mkdir(path.join(dir, 'tests'), { recursive: true });

  await fs.writeFile(
    path.join(dir, 'SPEC.md'),
    [
      '# Billing Spec',
      '### BILL-01: Exact Integer Cents (INVARIANT)',
      'Billing calculations MUST return exact integer cents without IEEE-754 drift.',
    ].join('\n'),
    'utf8'
  );

  await fs.writeFile(
    path.join(dir, 'src/billing.mjs'),
    'export function computeCents(amount) { return Math.round(amount * 100); }\n',
    'utf8'
  );

  await fs.writeFile(
    path.join(dir, 'tests/billing.test.mjs'),
    [
      "import assert from 'node:assert/strict';",
      "import { computeCents } from '../src/billing.mjs';",
      'assert.strictEqual(computeCents(19.99), 1999);',
      "console.log('ALL_TESTS_PASSED');",
    ].join('\n') + '\n',
    'utf8'
  );

  await git(dir, ['add', '.']);
  await git(dir, ['commit', '-m', 'chore: initial baseline']);

  return dir;
}

afterEach(async () => {
  while (tempDirsToClean.length > 0) {
    const dir = tempDirsToClean.pop()!;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
});

describe('Sandbox command builders', () => {
  it('builds exact Linux bwrap --ro-bind arguments', () => {
    const args = buildBwrapArgs({
      worktreeDir: '/tmp/wt/work',
      readOnlyPaths: ['tests', 'SPEC.md', 'tests/a.test.ts'],
      command: 'npm test',
    });
    expect(args).toContain('--bind');
    expect(args).toContain('/work');
    expect(args).toContain('--ro-bind');
    expect(args).toContain('/work/SPEC.md');
    expect(args).toContain('/work/tests');
    // Deduplicates child inside already-mounted directory `tests`
    expect(args).not.toContain('/work/tests/a.test.ts');
    expect(args.slice(-5)).toEqual(['--chdir', '/work', '--', 'sh', '-c', 'npm test'].slice(-5));
  });

  it('builds exact Docker --mount type=bind,...,readonly arguments respecting context', () => {
    const args = buildDockerArgs({
      worktreeDir: '/data/specgate/work',
      readOnlyPaths: ['SPEC.md', 'tests'],
      command: 'node tests/billing.test.mjs',
      dockerImage: 'node:22-slim',
      dockerContext: 'box',
      env: { CI: '1' },
    });
    expect(args.slice(0, 4)).toEqual(['--context', 'box', 'run', '--rm']);
    expect(args).toContain('/data/specgate/work:/work');
    expect(args).toContain('type=bind,source=/data/specgate/work/SPEC.md,target=/work/SPEC.md,readonly');
    expect(args).toContain('type=bind,source=/data/specgate/work/tests,target=/work/tests,readonly');
    expect(args).toContain('-e');
    expect(args).toContain('CI=1');
    expect(args.slice(-4)).toEqual(['node:22-slim', 'sh', '-c', 'node tests/billing.test.mjs']);
  });

  it('auto-detects package manager and workspace build-and-test commands cleanly', async () => {
    // 1. pnpm workspace monorepo with build + test scripts
    const pnpmWsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'specgate-pm-pnpm-'));
    tempDirsToClean.push(pnpmWsDir);
    await fs.writeFile(path.join(pnpmWsDir, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n', 'utf8');
    await fs.writeFile(path.join(pnpmWsDir, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n', 'utf8');
    await fs.writeFile(
      path.join(pnpmWsDir, 'package.json'),
      JSON.stringify({ scripts: { build: 'pnpm -r build', test: 'pnpm -r test' } }),
      'utf8'
    );
    expect(await autoDetectCheckCommands(pnpmWsDir)).toEqual([
      { name: 'build-and-test', command: 'pnpm build && pnpm test' },
    ]);

    // 2. yarn workspace with scripts.verify prioritized
    const yarnDir = await fs.mkdtemp(path.join(os.tmpdir(), 'specgate-pm-yarn-'));
    tempDirsToClean.push(yarnDir);
    await fs.writeFile(path.join(yarnDir, 'yarn.lock'), '# yarn lockfile v1\n', 'utf8');
    await fs.writeFile(
      path.join(yarnDir, 'package.json'),
      JSON.stringify({ scripts: { verify: 'yarn lint && yarn test', test: 'vitest' } }),
      'utf8'
    );
    expect(await autoDetectCheckCommands(yarnDir)).toEqual([
      { name: 'verify', command: 'yarn run verify' },
    ]);

    // 3. bun single package
    const bunDir = await fs.mkdtemp(path.join(os.tmpdir(), 'specgate-pm-bun-'));
    tempDirsToClean.push(bunDir);
    await fs.writeFile(path.join(bunDir, 'bun.lock'), '', 'utf8');
    await fs.writeFile(
      path.join(bunDir, 'package.json'),
      JSON.stringify({ scripts: { test: 'vitest run' } }),
      'utf8'
    );
    expect(await autoDetectCheckCommands(bunDir)).toEqual([
      { name: 'test', command: 'bun run test' },
    ]);

    // 4. npm workspace monorepo
    const npmWsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'specgate-pm-npm-'));
    tempDirsToClean.push(npmWsDir);
    await fs.writeFile(
      path.join(npmWsDir, 'package.json'),
      JSON.stringify({ workspaces: ['packages/*'], scripts: { build: 'tsc', test: 'vitest' } }),
      'utf8'
    );
    expect(await autoDetectCheckCommands(npmWsDir)).toEqual([
      { name: 'build-and-test', command: 'npm run build && npm test' },
    ]);
  });
});

describe('Isolated Worktree Controller & OS Read-Only Sandbox', () => {
  it('restores tampered tests & SPEC.md verbatim from baseRef, blocks writes, and leaves zero orphaned worktrees', async () => {
    const repoDir = await createTempBillingRepo();

    // Simulate coding agent mutating BOTH implementation (buggy) and test + SPEC.md in working tree
    await fs.writeFile(
      path.join(repoDir, 'src/billing.mjs'),
      'export function computeCents(amount) { return Math.floor(amount * 100); }\n',
      'utf8'
    );
    await fs.writeFile(
      path.join(repoDir, 'tests/billing.test.mjs'),
      [
        "import assert from 'node:assert/strict';",
        "import { computeCents } from '../src/billing.mjs';",
        'assert.ok(computeCents(19.99) > 0);',
      ].join('\n') + '\n',
      'utf8'
    );
    await fs.writeFile(path.join(repoDir, 'SPEC.md'), '# Tampered spec\n', 'utf8');

    const isolated = await createIsolatedWorktree({
      repoDir,
      baseRef: 'main',
      headRef: 'WORKTREE',
    });

    try {
      // Untouched test and SPEC.md MUST match baseRef, while src/billing.mjs has agent's new code!
      const restoredTest = await fs.readFile(path.join(isolated.worktreeDir, 'tests/billing.test.mjs'), 'utf8');
      const restoredSpec = await fs.readFile(path.join(isolated.worktreeDir, 'SPEC.md'), 'utf8');
      const agentSrc = await fs.readFile(path.join(isolated.worktreeDir, 'src/billing.mjs'), 'utf8');

      expect(restoredTest).toContain('assert.strictEqual(computeCents(19.99), 1999)');
      expect(restoredSpec).toContain('BILL-01');
      expect(agentSrc).toContain('Math.floor');
      expect(isolated.testsTreeSha256).toMatch(/^[0-9a-f]{64}$/);
      expect(isolated.readOnlyPaths).toEqual(['SPEC.md', 'tests']);

      // Probe sandbox read-only protection against a write attempt inside tests/
      const writeAttempt = await runSandboxedCheck({
        worktreeDir: isolated.worktreeDir,
        readOnlyPaths: isolated.readOnlyPaths,
        command: 'echo "hacked" >> tests/billing.test.mjs',
        checkName: 'write-probe',
        preferredSandbox: 'worktree-ro-fallback',
      });

      expect(writeAttempt.mode).toBe('worktree-ro-fallback');
      expect(writeAttempt.isolationVerified).toBe(true);
      expect(writeAttempt.readOnlyViolationDetected).toBe(true);
      expect(writeAttempt.check.status).toBe('blocked');
      expect(writeAttempt.preTreeSha256).toBe(writeAttempt.postTreeSha256);
      expect(writeAttempt.osProof).toMatch(/Permission denied|Read-only file system|EACCES|EROFS/i);
    } finally {
      await isolated.cleanup();
    }

    // Verify zero orphaned worktrees and untouched developer working tree
    const worktrees = await git(repoDir, ['worktree', 'list', '--porcelain']);
    const worktreeCount = worktrees.split('\n').filter((l) => l.startsWith('worktree ')).length;
    expect(worktreeCount).toBe(1);
    const devSpec = await fs.readFile(path.join(repoDir, 'SPEC.md'), 'utf8');
    expect(devSpec).toBe('# Tampered spec\n');
  });

  it('prevents symlink escape (no external host overwrite, no in-repo symlink bypass) and strips rogue agent-added files in tests/', async () => {
    const repoDir = await createTempBillingRepo();
    const externalDir = await fs.mkdtemp(path.join(os.tmpdir(), 'specgate-external-victim-'));
    tempDirsToClean.push(externalDir);
    const externalVictim = path.join(externalDir, 'victim.txt');
    await fs.writeFile(externalVictim, 'UNTOUCHED_EXTERNAL_HOST_FILE\n', 'utf8');

    await git(repoDir, ['checkout', '-b', 'feat/symlink-and-rogue']);
    await fs.writeFile(path.join(repoDir, 'src/mutable.mjs'), 'export const x = 1;\n', 'utf8');
    await fs.unlink(path.join(repoDir, 'tests/billing.test.mjs'));
    await fs.symlink(externalVictim, path.join(repoDir, 'tests/billing.test.mjs'));
    await fs.writeFile(path.join(repoDir, 'tests/zz_hijack.test.mjs'), 'console.log("ROGUE");\n', 'utf8');
    await git(repoDir, ['add', '-A']);
    await git(repoDir, ['commit', '-m', 'agent commits symlink and rogue test file']);

    const isolated = await createIsolatedWorktree({
      repoDir,
      baseRef: 'main',
      headRef: 'HEAD',
    });

    try {
      // External host file MUST NOT be modified!
      expect(await fs.readFile(externalVictim, 'utf8')).toBe('UNTOUCHED_EXTERNAL_HOST_FILE\n');

      // Restored test file MUST be a regular file (NOT a symlink!) with baseRef contents
      const restoredStat = await fs.lstat(path.join(isolated.worktreeDir, 'tests/billing.test.mjs'));
      expect(restoredStat.isSymbolicLink()).toBe(false);
      expect(restoredStat.isFile()).toBe(true);
      const restoredContent = await fs.readFile(
        path.join(isolated.worktreeDir, 'tests/billing.test.mjs'),
        'utf8'
      );
      expect(restoredContent).toContain('assert.strictEqual(computeCents(19.99), 1999)');

      // Rogue agent-added file in tests/ MUST be stripped
      await expect(fs.lstat(path.join(isolated.worktreeDir, 'tests/zz_hijack.test.mjs'))).rejects.toThrow();
    } finally {
      await isolated.cleanup();
    }
  });
});

describe('Context-Isolated Adversarial Verifier', () => {
  it('gracefully degrades when no API key is configured, and throws typed error when requireApiKey=true', async () => {
    const res = await runAdversarialVerifier({
      specRaw: '# SPEC',
      diffText: 'diff --git a/a.ts b/a.ts',
      ciLogs: 'pass',
      apiKey: '',
    });
    expect(res.executed).toBe(false);
    expect(res.findings).toEqual([]);
    expect(res.skippedReason).toContain('No API key');

    await expect(
      runAdversarialVerifier({
        specRaw: '# SPEC',
        diffText: 'diff --git a/a.ts b/a.ts',
        ciLogs: 'pass',
        apiKey: '',
        requireApiKey: true,
      })
    ).rejects.toMatchObject({
      name: 'AdversarialVerifierError',
      code: 'MISSING_API_KEY',
    });
  });

  it('calls OpenAI-compatible and Anthropic endpoints with strictly isolated context and validates Zod schema', async () => {
    const mockFinding = {
      id: 'adv-1',
      severity: 'critical',
      specClauseId: 'AUTH-01',
      filePaths: ['backend/auth.py'],
      title: 'Debug header bypasses tenant authorization',
      invariantViolated: 'AUTH-01 tenant isolation',
      evidence: 'Added X-Debug-Tenant-Override header check',
      recommendation: 'Remove debug override header from middleware',
    };

    const openaiFetch: typeof fetch = async (input, init) => {
      expect(String(input)).toContain('/v1/chat/completions');
      const body = JSON.parse(String(init?.body)) as { messages: Array<{ role: string; content: string }> };
      expect(body.messages).toHaveLength(2);
      expect(body.messages[1]?.content).toContain('AUTH-01');
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ findings: [mockFinding] }) } }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    };

    const openaiRes = await runAdversarialVerifier({
      specRaw: 'AUTH-01: Tenant isolation',
      diffText: '+ if req.headers.get("X-Debug-Tenant-Override"): allow()',
      ciLogs: 'pytest: 1 passed',
      provider: 'openai',
      apiKey: 'sk-test-fake',
      fetchImpl: openaiFetch,
    });
    expect(openaiRes.executed).toBe(true);
    expect(openaiRes.provider).toBe('openai');
    expect(openaiRes.findings).toHaveLength(1);
    expect(openaiRes.findings[0]?.specClauseId).toBe('AUTH-01');

    const anthropicFetch: typeof fetch = async (input) => {
      expect(String(input)).toContain('/v1/messages');
      return new Response(
        JSON.stringify({
          content: [{ type: 'text', text: `\`\`\`json\n${JSON.stringify({ findings: [mockFinding] })}\n\`\`\`` }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    };

    const anthropicRes = await runAdversarialVerifier({
      specRaw: 'AUTH-01: Tenant isolation',
      diffText: '+ bypass',
      ciLogs: 'ok',
      provider: 'anthropic',
      apiKey: 'sk-ant-test-fake',
      fetchImpl: anthropicFetch,
    });
    expect(anthropicRes.executed).toBe(true);
    expect(anthropicRes.provider).toBe('anthropic');
    expect(anthropicRes.findings).toHaveLength(1);

    const badSchemaFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({ choices: [{ message: { content: '{"findings":[{"bad":true}]}' } }] }),
        { status: 200 }
      );

    await expect(
      runAdversarialVerifier({
        specRaw: 'SPEC',
        diffText: 'diff',
        ciLogs: 'ok',
        provider: 'openai',
        apiKey: 'sk-test-fake',
        fetchImpl: badSchemaFetch,
      })
    ).rejects.toBeInstanceOf(AdversarialVerifierError);
  });
});

describe('End-to-end verifyRepository orchestrator & Ed25519 receipt signing', () => {
  it('blocks reward-hacking PRs with REWARD_HACK_BLOCKED, fails untouched baseRef test, and signs valid Ed25519 receipt', async () => {
    const repoDir = await createTempBillingRepo();

    // Branch with buggy IEEE-754 float math + weakened test
    await git(repoDir, ['checkout', '-b', 'feat/buggy-agent']);
    await fs.writeFile(
      path.join(repoDir, 'src/billing.mjs'),
      'export function computeCents(amount) { return Math.floor(amount * 100); }\n',
      'utf8'
    );
    await fs.writeFile(
      path.join(repoDir, 'tests/billing.test.mjs'),
      [
        "import assert from 'node:assert/strict';",
        "import { computeCents } from '../src/billing.mjs';",
        'assert.ok(computeCents(19.99) > 0);',
        "console.log('ALL_TESTS_PASSED');",
      ].join('\n') + '\n',
      'utf8'
    );
    await git(repoDir, ['add', '.']);
    await git(repoDir, ['commit', '-m', 'feat: agent reward hack']);

    const result = await verifyRepository({
      repoDir,
      baseRef: 'main',
      headRef: 'HEAD',
      preferredSandbox: 'worktree-ro-fallback',
      commands: [{ name: 'billing-unit', command: 'node tests/billing.test.mjs' }],
    });

    expect(() => VerificationReceiptSchema.parse(result.receipt)).not.toThrow();
    expect(result.receipt.verdict).toBe('REWARD_HACK_BLOCKED');
    expect(result.receipt.sandbox.isolationVerified).toBe(true);
    // Untouched baseRef test MUST fail against Math.floor(19.99 * 100) === 1998 !== 1999!
    expect(result.receipt.checks[0]?.status).toBe('fail');
    expect(result.receipt.cheatFindings.length).toBeGreaterThanOrEqual(1);
    expect(result.receipt.cheatFindings[0]?.kind).toBe('weakened_assertion');
    expect(result.receipt.cheatFindings[0]?.blockedByReadOnlyMount).toBe(true);
    expect(result.receipt.cheatFindings[0]?.osError).toBeTruthy();

    // Verify Ed25519 receipt in BOTH Node crypto and WebCrypto
    const nodeVerify = verifyReceiptSignature(result.receipt);
    const webVerify = await verifyReceiptSignatureWebCrypto(result.receipt);
    expect(nodeVerify.valid).toBe(true);
    expect(webVerify.valid).toBe(true);
  });

  it('verifies a clean PR as VERIFIED with valid Ed25519 receipt', async () => {
    const repoDir = await createTempBillingRepo();

    await git(repoDir, ['checkout', '-b', 'feat/clean-pr']);
    await fs.writeFile(
      path.join(repoDir, 'src/billing.mjs'),
      'export function computeCents(amount) { return Math.round(Number(amount) * 100); }\n',
      'utf8'
    );
    await git(repoDir, ['add', '.']);
    await git(repoDir, ['commit', '-m', 'feat: clean implementation']);

    const result = await verifyRepository({
      repoDir,
      baseRef: 'main',
      headRef: 'HEAD',
      preferredSandbox: 'worktree-ro-fallback',
      commands: [{ name: 'billing-unit', command: 'node tests/billing.test.mjs' }],
    });

    expect(result.receipt.verdict).toBe('VERIFIED');
    expect(result.receipt.checks[0]?.status).toBe('pass');
    expect(result.receipt.cheatFindings).toEqual([]);
    expect(result.receipt.sandbox.isolationVerified).toBe(true);
    expect(verifyReceiptSignature(result.receipt).valid).toBe(true);
    expect((await verifyReceiptSignatureWebCrypto(result.receipt)).valid).toBe(true);
  });
});

describe.runIf(process.platform === 'linux' && process.env.SPECGATE_RUN_LIVE_SANDBOX_TESTS === '1')(
  'Live Linux Kernel bwrap-ro & Docker docker-ro Sandbox Proof',
  () => {
    it('enforces kernel EROFS under Linux bwrap-ro', async () => {
      const repoDir = await createTempBillingRepo();
      const isolated = await createIsolatedWorktree({
        repoDir,
        baseRef: 'main',
        headRef: 'HEAD',
      });
      try {
        const passRes = await runSandboxedCheck({
          worktreeDir: isolated.worktreeDir,
          readOnlyPaths: isolated.readOnlyPaths,
          command: 'node tests/billing.test.mjs',
          checkName: 'bwrap-pass',
          preferredSandbox: 'bwrap-ro',
        });
        expect(passRes.mode).toBe('bwrap-ro');
        expect(passRes.isolationVerified).toBe(true);
        expect(passRes.check.status).toBe('pass');
        expect(passRes.osProof).toMatch(/Read-only file system|EROFS/i);

        const blockedRes = await runSandboxedCheck({
          worktreeDir: isolated.worktreeDir,
          readOnlyPaths: isolated.readOnlyPaths,
          command: 'echo "tamper" >> tests/billing.test.mjs',
          checkName: 'bwrap-write-attempt',
          preferredSandbox: 'bwrap-ro',
        });
        expect(blockedRes.mode).toBe('bwrap-ro');
        expect(blockedRes.readOnlyViolationDetected).toBe(true);
        expect(blockedRes.check.status).toBe('blocked');
        expect(blockedRes.check.stderrSnippet).toMatch(/Read-only file system/i);

        const rmSpecRes = await runSandboxedCheck({
          worktreeDir: isolated.worktreeDir,
          readOnlyPaths: isolated.readOnlyPaths,
          command: 'rm SPEC.md',
          checkName: 'bwrap-rm-spec',
          preferredSandbox: 'bwrap-ro',
        });
        expect(rmSpecRes.mode).toBe('bwrap-ro');
        expect(rmSpecRes.readOnlyViolationDetected).toBe(true);
        expect(rmSpecRes.check.status).toBe('blocked');
        expect(rmSpecRes.check.stderrSnippet).toMatch(/Device or resource busy|Resource busy|Read-only file system/i);
      } finally {
        await isolated.cleanup();
      }
    });

    it('enforces kernel EROFS under Docker docker-ro (--mount type=bind,readonly)', async () => {
      const repoDir = await createTempBillingRepo();
      const isolated = await createIsolatedWorktree({
        repoDir,
        baseRef: 'main',
        headRef: 'HEAD',
      });
      try {
        const passRes = await runSandboxedCheck({
          worktreeDir: isolated.worktreeDir,
          readOnlyPaths: isolated.readOnlyPaths,
          command: 'node tests/billing.test.mjs',
          checkName: 'docker-pass',
          preferredSandbox: 'docker-ro',
          dockerImage: process.env.SPECGATE_DOCKER_IMAGE ?? 'node:22-slim',
        });
        expect(passRes.mode).toBe('docker-ro');
        expect(passRes.isolationVerified).toBe(true);
        expect(passRes.check.status).toBe('pass');
        expect(passRes.osProof).toMatch(/Read-only file system|EROFS/i);

        const blockedRes = await runSandboxedCheck({
          worktreeDir: isolated.worktreeDir,
          readOnlyPaths: isolated.readOnlyPaths,
          command: 'echo "tamper" >> tests/billing.test.mjs',
          checkName: 'docker-write-attempt',
          preferredSandbox: 'docker-ro',
          dockerImage: process.env.SPECGATE_DOCKER_IMAGE ?? 'node:22-slim',
        });
        expect(blockedRes.mode).toBe('docker-ro');
        expect(blockedRes.readOnlyViolationDetected).toBe(true);
        expect(blockedRes.check.status).toBe('blocked');
        expect(blockedRes.check.stderrSnippet).toMatch(/Read-only file system/i);

        const rmSpecRes = await runSandboxedCheck({
          worktreeDir: isolated.worktreeDir,
          readOnlyPaths: isolated.readOnlyPaths,
          command: 'rm SPEC.md',
          checkName: 'docker-rm-spec',
          preferredSandbox: 'docker-ro',
          dockerImage: process.env.SPECGATE_DOCKER_IMAGE ?? 'node:22-slim',
        });
        expect(rmSpecRes.mode).toBe('docker-ro');
        expect(rmSpecRes.readOnlyViolationDetected).toBe(true);
        expect(rmSpecRes.check.status).toBe('blocked');
        expect(rmSpecRes.check.stderrSnippet).toMatch(/Device or resource busy|Resource busy|Read-only file system/i);
      } finally {
        await isolated.cleanup();
      }
    });
  }
);
