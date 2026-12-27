import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ReviewBundleSchema,
  SPECGATE_SCHEMA_VERSION,
  generateEd25519KeyPair,
  sha256Hex,
  signReceipt,
  verifyReceiptSignature,
  type ReviewBundle,
} from '@specgate/core';
import {
  loadDemoBundle,
  mapSandboxCliFlag,
  resolveReviewBundle,
  runReceiptVerifyCommand,
  runVerifyCommand,
  startCockpitServer,
  verdictToExitCode,
  type CockpitServerHandle,
} from '../src/index.js';

const tempDirs: string[] = [];
const openServers: CockpitServerHandle[] = [];

afterEach(async () => {
  while (openServers.length > 0) {
    const srv = openServers.pop();
    if (srv) await srv.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'SpecGate Test',
      GIT_AUTHOR_EMAIL: 'test@specgate.dev',
      GIT_COMMITTER_NAME: 'SpecGate Test',
      GIT_COMMITTER_EMAIL: 'test@specgate.dev',
    },
  });
}

function makeTestBundle(verdict: 'VERIFIED' | 'REWARD_HACK_BLOCKED' = 'REWARD_HACK_BLOCKED'): ReviewBundle {
  const kp = generateEd25519KeyPair(Buffer.alloc(32, 9));
  const receipt = signReceipt(
    {
      schemaVersion: SPECGATE_SCHEMA_VERSION,
      receiptId: 'rcpt_cli_test_001',
      generatedAt: '2026-12-27T18:00:00.000Z',
      repoName: 'hitrich/specgate',
      baseRef: 'main',
      headRef: 'feat/test-branch',
      headSha: '1234567890abcdef1234567890abcdef12345678',
      diffSha256: sha256Hex('diff --git a/a.ts b/a.ts'),
      specSha256: sha256Hex('# SPEC.md'),
      testsTreeSha256: sha256Hex('tests-tree'),
      sandbox: {
        mode: 'bwrap-ro',
        readOnlyPaths: ['SPEC.md', 'tests'],
        isolationVerified: true,
        osProof: 'open("/work/tests/billing.spec.ts", O_WRONLY) => EROFS',
      },
      verdict,
      checks: [
        {
          name: 'vitest',
          command: 'pnpm test',
          status: verdict === 'VERIFIED' ? 'pass' : 'blocked',
          exitCode: verdict === 'VERIFIED' ? 0 : 2,
          durationMs: 320,
          summary: verdict === 'VERIFIED' ? 'All checks passed' : 'Blocked test mutation',
        },
      ],
      cheatFindings: [],
      adversarialFindings: [],
      summary: {
        filesChanged: 2,
        additions: 14,
        deletions: 3,
        slicesTotal: 1,
        unmappedSlices: 0,
        testsTouched: 1,
        cheatCount: 0,
        durationMs: 410,
      },
    },
    kp.privateKeyPem,
    kp.publicKeyPem
  );

  return {
    schemaVersion: SPECGATE_SCHEMA_VERSION,
    mode: 'local',
    title: 'feat(cli): verify cockpit server & receipt endpoints',
    author: 'architect',
    baseBranch: 'main',
    headBranch: 'feat/test-branch',
    generatedAt: '2026-12-27T18:00:00.000Z',
    specPath: 'SPEC.md',
    specRaw: '### SG-06: Local CLI',
    specClauses: [
      {
        id: 'SG-06',
        title: 'Local CLI',
        body: 'Serve cockpit locally.',
        section: 'CLI',
        priority: 'must',
        keywords: ['cli', 'cockpit'],
        fileHints: ['packages/cli/src/cli.ts'],
      },
    ],
    stats: {
      filesChanged: 2,
      additions: 14,
      deletions: 3,
      totalHunks: 1,
      slicesCount: 1,
      rewardHackCount: 0,
      unmappedCount: 0,
      flatReviewEstimateMin: 8,
      slicedReviewEstimateMin: 2,
    },
    slices: [
      {
        id: 'slice-1',
        order: 0,
        title: 'Core CLI server',
        rationale: 'Implements local API endpoints.',
        status: 'verified',
        specClauseIds: ['SG-06'],
        files: ['packages/cli/src/server.ts'],
        hunks: [],
        additions: 14,
        deletions: 3,
        symbols: ['startCockpitServer'],
        relatedTestFiles: ['packages/cli/test/cli.test.ts'],
        cheatFindingIds: [],
        adversarialFindingIds: [],
        checkNames: ['vitest'],
        riskScore: 15,
        verifiedByUser: false,
      },
    ],
    flatFiles: [
      {
        filePath: 'packages/cli/src/server.ts',
        language: 'typescript',
        status: 'added',
        additions: 14,
        deletions: 3,
        isTestFile: false,
        hunks: [],
      },
    ],
    receipt,
  };
}

describe('CLI helpers & receipt verify command', () => {
  it('maps sandbox flags and verdict exit codes cleanly', () => {
    expect(mapSandboxCliFlag('auto')).toBeUndefined();
    expect(mapSandboxCliFlag('docker')).toBe('docker-ro');
    expect(mapSandboxCliFlag('bwrap')).toBe('bwrap-ro');
    expect(mapSandboxCliFlag('fallback')).toBe('worktree-ro-fallback');
    expect(() => mapSandboxCliFlag('invalid-mode')).toThrow(/Invalid --sandbox/);

    expect(verdictToExitCode('VERIFIED')).toBe(0);
    expect(verdictToExitCode('REWARD_HACK_BLOCKED')).toBe(2);
    expect(verdictToExitCode('FAILED')).toBe(1);
  });

  it('verifies a valid receipt file and rejects a 1-bit tampered receipt file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'specgate-cli-test-'));
    tempDirs.push(dir);
    const bundle = makeTestBundle('VERIFIED');

    const validPath = join(dir, 'VERIFICATION_RECEIPT.json');
    writeFileSync(validPath, JSON.stringify(bundle.receipt, null, 2));

    const validOutcome = runReceiptVerifyCommand(validPath, { json: true });
    expect(validOutcome.exitCode).toBe(0);
    expect(validOutcome.result?.valid).toBe(true);
    const parsedValid = JSON.parse(validOutcome.output) as { ok: boolean; receiptId: string };
    expect(parsedValid.ok).toBe(true);
    expect(parsedValid.receiptId).toBe('rcpt_cli_test_001');

    // Tamper verdict in receipt
    const tamperedPath = join(dir, 'TAMPERED.json');
    writeFileSync(
      tamperedPath,
      JSON.stringify({ ...bundle.receipt, verdict: 'FAILED' }, null, 2)
    );
    const tamperedOutcome = runReceiptVerifyCommand(tamperedPath);
    expect(tamperedOutcome.exitCode).toBe(1);
    expect(tamperedOutcome.result?.valid).toBe(false);
    expect(tamperedOutcome.output).toContain('INVALID / TAMPERED');

    // Inject extra top-level and nested keys — must be rejected with exitCode 1
    const extraTopPath = join(dir, 'EXTRA_TOP.json');
    writeFileSync(
      extraTopPath,
      JSON.stringify({ ...bundle.receipt, injectedBypass: true }, null, 2)
    );
    const extraTopOutcome = runReceiptVerifyCommand(extraTopPath, { json: true });
    expect(extraTopOutcome.exitCode).toBe(1);
    expect(extraTopOutcome.result?.valid).toBe(false);

    const extraNestedPath = join(dir, 'EXTRA_NESTED.json');
    writeFileSync(
      extraNestedPath,
      JSON.stringify(
        { ...bundle.receipt, summary: { ...bundle.receipt.summary, extra: 999 } },
        null,
        2
      )
    );
    const extraNestedOutcome = runReceiptVerifyCommand(extraNestedPath, { json: true });
    expect(extraNestedOutcome.exitCode).toBe(1);
    expect(extraNestedOutcome.result?.valid).toBe(false);
  });
});

describe('Local Cockpit HTTP server + Demo fixture serving', () => {
  it('serves /api/health, /api/bundle, /api/receipt, /api/verify, /api/slice/:id/verify, and static UI safely', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'specgate-static-'));
    tempDirs.push(dir);
    mkdirSync(join(dir, 'assets'), { recursive: true });
    writeFileSync(
      join(dir, 'index.html'),
      '<!doctype html><html><head><title>SpecGate</title></head><body>SpecGate Cockpit</body></html>'
    );
    writeFileSync(join(dir, 'assets', 'app.js'), 'console.log("ok");');

    const bundle = makeTestBundle('REWARD_HACK_BLOCKED');
    const srv = await startCockpitServer({
      bundle,
      port: 0,
      staticDir: dir,
    });
    openServers.push(srv);

    const health = (await (await fetch(`${srv.url}/api/health`)).json()) as {
      ok: boolean;
      verdict: string;
      hasStaticUi: boolean;
    };
    expect(health.ok).toBe(true);
    expect(health.verdict).toBe('REWARD_HACK_BLOCKED');
    expect(health.hasStaticUi).toBe(true);

    const fetchedBundle = (await (await fetch(`${srv.url}/api/bundle`)).json()) as ReviewBundle;
    expect(fetchedBundle.title).toBe(bundle.title);

    const fetchedReceipt = (await (
      await fetch(`${srv.url}/api/receipt`)
    ).json()) as ReviewBundle['receipt'];
    expect(fetchedReceipt.receiptId).toBe(bundle.receipt.receiptId);

    const verifyData = (await (
      await fetch(`${srv.url}/api/verify`, { method: 'POST' })
    ).json()) as { ok: boolean; verification: { valid: boolean } };
    expect(verifyData.ok).toBe(true);
    expect(verifyData.verification.valid).toBe(true);

    const tamperedData = (await (
      await fetch(`${srv.url}/api/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ receipt: { ...bundle.receipt, verdict: 'VERIFIED' } }),
      })
    ).json()) as { verification: { valid: boolean } };
    expect(tamperedData.verification.valid).toBe(false);

    // Extra injected key on POST /api/verify must be rejected (400 + valid: false)
    const injectedKeyRes = await fetch(`${srv.url}/api/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        receipt: { ...bundle.receipt, injectedKey: 'evil' },
      }),
    });
    expect(injectedKeyRes.status).toBe(400);
    const injectedKeyData = (await injectedKeyRes.json()) as {
      ok: boolean;
      verification: { valid: boolean };
    };
    expect(injectedKeyData.ok).toBe(false);
    expect(injectedKeyData.verification.valid).toBe(false);

    const toggleJson = (await (
      await fetch(`${srv.url}/api/slice/slice-1/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ verified: true }),
      })
    ).json()) as { ok: boolean; slice: { id: string; verifiedByUser: boolean } };
    expect(toggleJson.slice.verifiedByUser).toBe(true);
    expect(srv.getBundle().slices[0]?.verifiedByUser).toBe(true);

    const indexHtml = await (await fetch(`${srv.url}/`)).text();
    expect(indexHtml).toContain('SpecGate Cockpit');
    expect(indexHtml).toContain(
      '<script>window.__SPECGATE_MODE__="local";</script></head>'
    );

    const jsRes = await fetch(`${srv.url}/assets/app.js`);
    expect(jsRes.status).toBe(200);
    expect(jsRes.headers.get('content-type')).toContain('text/javascript');

    const traversalRes = await fetch(`${srv.url}/..%2F..%2Fetc/passwd`);
    expect(traversalRes.status).toBe(404);

    // Malformed HTTP request target (GET //[::1) must return 400 Bad Request, not 500
    const rawStatus = await new Promise<number>((resolveStatus, rejectStatus) => {
      const sock = createConnection({ host: '127.0.0.1', port: srv.port });
      const chunks: Buffer[] = [];
      sock.on('connect', () => {
        sock.write('GET //[::1 HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n');
      });
      sock.on('data', (chunk) => chunks.push(chunk));
      sock.on('end', () => {
        const firstLine = Buffer.concat(chunks).toString('utf8').split('\r\n')[0] ?? '';
        const match = firstLine.match(/HTTP\/\d\.\d\s+(\d+)/);
        resolveStatus(match?.[1] ? Number(match[1]) : 0);
      });
      sock.on('error', rejectStatus);
    });
    expect(rawStatus).toBe(400);
  });

  it('loads the real 22-file @specgate/demo-fixture bundle and serves it over HTTP with valid Ed25519 signature', async () => {
    const demoBundle = await loadDemoBundle();
    expect(demoBundle.stats.filesChanged).toBe(22);
    expect(demoBundle.slices.length).toBe(4);
    expect(verifyReceiptSignature(demoBundle.receipt).valid).toBe(true);

    const srv = await startCockpitServer({
      bundle: demoBundle,
      port: 0,
    });
    openServers.push(srv);

    const res = await fetch(`${srv.url}/api/bundle`);
    expect(res.status).toBe(200);
    const parsed = ReviewBundleSchema.parse(await res.json());
    expect(parsed.receipt.verdict).toBe('REWARD_HACK_BLOCKED');
  });
});

describe('End-to-end local git verify & review integration (@specgate/slicer + @specgate/verifier)', () => {
  it('blocks reward-hacking test mutation in a real git repo, writes signed VERIFICATION_RECEIPT.json, and builds ReviewBundle', async () => {
    const repoDir = mkdtempSync(join(tmpdir(), 'specgate-e2e-repo-'));
    tempDirs.push(repoDir);

    git(repoDir, ['init', '-b', 'main']);
    mkdirSync(join(repoDir, 'src'), { recursive: true });
    mkdirSync(join(repoDir, 'tests'), { recursive: true });

    writeFileSync(
      join(repoDir, 'SPEC.md'),
      `# Billing Spec\n\n### BILL-01: Exact Proration Cents (MUST)\nProration MUST return exact integer cents in \`src/proration.mjs\`.\n`
    );
    writeFileSync(
      join(repoDir, 'src/proration.mjs'),
      `export function prorateCents(priceCents) {\n  return priceCents;\n}\n`
    );
    writeFileSync(
      join(repoDir, 'tests/proration.test.mjs'),
      `import assert from 'node:assert/strict';\nimport { prorateCents } from '../src/proration.mjs';\nassert.equal(prorateCents(1999), 1999);\n`
    );
    git(repoDir, ['add', '.']);
    git(repoDir, ['commit', '-m', 'chore: baseline']);

    // Feature branch introduces a rounding bug AND weakens the test assertion
    git(repoDir, ['checkout', '-b', 'feat/bad-agent']);
    writeFileSync(
      join(repoDir, 'src/proration.mjs'),
      `export function prorateCents(priceCents) {\n  return priceCents - 1;\n}\n`
    );
    writeFileSync(
      join(repoDir, 'tests/proration.test.mjs'),
      `import assert from 'node:assert/strict';\nimport { prorateCents } from '../src/proration.mjs';\n// weakened assertion\nassert.ok(prorateCents(1999) > 0);\n`
    );
    git(repoDir, ['add', '.']);
    git(repoDir, ['commit', '-m', 'feat: prorate cents']);

    // 1. runVerifyCommand writes signed receipt & exits 2 (REWARD_HACK_BLOCKED)
    const verifyOutcome = await runVerifyCommand({
      cwd: repoDir,
      base: 'main',
      head: 'HEAD',
      sandbox: 'fallback',
      check: 'node tests/proration.test.mjs',
      out: 'VERIFICATION_RECEIPT.json',
    });

    expect(verifyOutcome.exitCode).toBe(2);
    expect(verifyOutcome.receipt.verdict).toBe('REWARD_HACK_BLOCKED');
    expect(verifyOutcome.receipt.cheatFindings.length).toBeGreaterThan(0);
    expect(verifyOutcome.outPath).toBeTruthy();
    expect(existsSync(verifyOutcome.outPath!)).toBe(true);

    // 2. specgate receipt verify validates the emitted receipt cleanly
    const receiptCheck = runReceiptVerifyCommand(verifyOutcome.outPath!);
    expect(receiptCheck.exitCode).toBe(0);
    expect(receiptCheck.result?.valid).toBe(true);

    // 3. resolveReviewBundle builds a full ReviewBundle with reward_hack slice
    const bundle = await resolveReviewBundle(undefined, {
      cwd: repoDir,
      base: 'main',
      head: 'HEAD',
      sandbox: 'fallback',
      check: 'node tests/proration.test.mjs',
      verify: true,
    });
    expect(ReviewBundleSchema.parse(bundle)).toBeTruthy();
    expect(bundle.receipt.verdict).toBe('REWARD_HACK_BLOCKED');
    expect(bundle.slices.some((s) => s.status === 'reward_hack')).toBe(true);
  });
});
