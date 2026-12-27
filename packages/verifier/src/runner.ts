import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  SPECGATE_SCHEMA_VERSION,
  generateEd25519KeyPair,
  sha256Hex,
  signReceipt,
  type CheckResult,
  type CheatFinding,
  type DiffHunk,
  type ReceiptVerdict,
  type SandboxInfo,
  type UnsignedVerificationReceipt,
  type VerificationReceipt,
} from '@specgate/core';
import {
  runAdversarialVerifier,
  type AdversarialVerifierResult,
  type RunAdversarialVerifierOptions,
} from './adversarial.js';
import { scanDiffForCheating } from './anti-cheat.js';
import {
  isFixtureOrSnapshotPath,
  isTestFilePath,
  normalizePosixPath,
  parseUnifiedDiffToHunks,
} from './diff-utils.js';
import {
  runSandboxedCheck,
  type PreferredSandbox,
} from './sandbox.js';
import { createIsolatedWorktree } from './worktree.js';

const execFileAsync = promisify(execFile);

export interface VerifyCheckCommand {
  name: string;
  command: string;
  timeoutMs?: number;
}

export interface VerifyRepositoryOptions {
  repoDir: string;
  baseRef?: string;
  headRef?: string;
  specPath?: string;
  commands?: VerifyCheckCommand[];
  preferredSandbox?: PreferredSandbox;
  dockerImage?: string;
  dockerContext?: string;
  dockerHostWorktreeDir?: string;
  readOnlyGlobs?: string[];
  adversarial?: boolean;
  adversarialOptions?: Omit<RunAdversarialVerifierOptions, 'specRaw' | 'diffText' | 'ciLogs'>;
  signingKey?: {
    privateKeyPem: string;
    publicKeyPem?: string;
    keyId?: string;
  };
  slicesTotal?: number;
  unmappedSlices?: number;
  hunks?: DiffHunk[];
  skipChecks?: boolean;
  env?: Record<string, string>;
}

export interface VerifyRepositoryResult {
  receipt: VerificationReceipt;
  diffText: string;
  hunks: DiffHunk[];
  specRaw: string | null;
  adversarial: AdversarialVerifierResult;
  keyPair: {
    publicKeyPem: string;
    publicKeyRawBase64: string;
    keyId: string;
  };
}

async function runGit(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', args, {
    cwd,
    maxBuffer: 64 * 1024 * 1024,
  });
  return stdout;
}

async function gitRefExists(cwd: string, ref: string): Promise<boolean> {
  try {
    await runGit(cwd, ['rev-parse', '--verify', `${ref}^{commit}`]);
    return true;
  } catch {
    return false;
  }
}

async function resolveDefaultBaseAndHead(
  repoRoot: string,
  baseRef?: string,
  headRef?: string
): Promise<{ baseRef: string; headRef: string }> {
  const statusOut = (await runGit(repoRoot, ['status', '--porcelain'])).trim();
  const hasUncommitted = statusOut.length > 0;

  let resolvedHead = headRef;
  if (!resolvedHead) {
    resolvedHead = hasUncommitted ? 'WORKTREE' : 'HEAD';
  }

  let resolvedBase = baseRef;
  if (!resolvedBase) {
    if (resolvedHead === 'WORKTREE') {
      resolvedBase = 'HEAD';
    } else if (await gitRefExists(repoRoot, 'main')) {
      const mainSha = (await runGit(repoRoot, ['rev-parse', 'main^{commit}'])).trim();
      const headSha = (await runGit(repoRoot, ['rev-parse', `${resolvedHead}^{commit}`])).trim();
      if (mainSha !== headSha) {
        resolvedBase = 'main';
      } else if (await gitRefExists(repoRoot, 'HEAD~1')) {
        resolvedBase = 'HEAD~1';
      } else {
        resolvedBase = 'main';
      }
    } else if (await gitRefExists(repoRoot, 'master')) {
      const masterSha = (await runGit(repoRoot, ['rev-parse', 'master^{commit}'])).trim();
      const headSha = (await runGit(repoRoot, ['rev-parse', `${resolvedHead}^{commit}`])).trim();
      if (masterSha !== headSha) {
        resolvedBase = 'master';
      } else if (await gitRefExists(repoRoot, 'HEAD~1')) {
        resolvedBase = 'HEAD~1';
      } else {
        resolvedBase = 'master';
      }
    } else if (await gitRefExists(repoRoot, 'HEAD~1')) {
      resolvedBase = 'HEAD~1';
    } else {
      resolvedBase = 'HEAD';
    }
  }

  return { baseRef: resolvedBase, headRef: resolvedHead };
}

async function readFileAtRef(repoRoot: string, ref: string, relPath: string): Promise<string | undefined> {
  try {
    if (ref === 'WORKTREE') {
      return await fs.readFile(path.join(repoRoot, relPath), 'utf8');
    }
    return await runGit(repoRoot, ['show', `${ref}:${relPath}`]);
  } catch {
    return undefined;
  }
}

async function fileExists(targetPath: string): Promise<boolean> {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function detectJsPackageManager(
  worktreeDir: string,
  packageManagerField?: string
): Promise<'pnpm' | 'yarn' | 'bun' | 'npm'> {
  if (await fileExists(path.join(worktreeDir, 'pnpm-lock.yaml'))) return 'pnpm';
  if (await fileExists(path.join(worktreeDir, 'yarn.lock'))) return 'yarn';
  if (
    (await fileExists(path.join(worktreeDir, 'bun.lock'))) ||
    (await fileExists(path.join(worktreeDir, 'bun.lockb')))
  ) {
    return 'bun';
  }
  if (
    (await fileExists(path.join(worktreeDir, 'package-lock.json'))) ||
    (await fileExists(path.join(worktreeDir, 'npm-shrinkwrap.json')))
  ) {
    return 'npm';
  }

  const normalizedPm = packageManagerField?.trim().toLowerCase() ?? '';
  if (normalizedPm.startsWith('pnpm@') || normalizedPm === 'pnpm') return 'pnpm';
  if (normalizedPm.startsWith('yarn@') || normalizedPm === 'yarn') return 'yarn';
  if (normalizedPm.startsWith('bun@') || normalizedPm === 'bun') return 'bun';
  return 'npm';
}

function formatPmScriptCommand(pm: 'pnpm' | 'yarn' | 'bun' | 'npm', script: string): string {
  if (pm === 'pnpm') return script === 'test' || script === 'build' ? `pnpm ${script}` : `pnpm run ${script}`;
  if (pm === 'yarn') return script === 'test' || script === 'build' ? `yarn ${script}` : `yarn run ${script}`;
  if (pm === 'bun') return `bun run ${script}`;
  return script === 'test' ? 'npm test' : `npm run ${script}`;
}

export async function autoDetectCheckCommands(worktreeDir: string): Promise<VerifyCheckCommand[]> {
  try {
    const pkgRaw = await fs.readFile(path.join(worktreeDir, 'package.json'), 'utf8');
    const pkg = JSON.parse(pkgRaw) as {
      packageManager?: string;
      workspaces?: unknown;
      scripts?: Record<string, string>;
    };
    const pm = await detectJsPackageManager(worktreeDir, pkg.packageManager);

    if (pkg.scripts?.verify && !pkg.scripts.verify.includes('no test specified')) {
      return [{ name: 'verify', command: formatPmScriptCommand(pm, 'verify') }];
    }

    if (pkg.scripts?.test && !pkg.scripts.test.includes('no test specified')) {
      const hasPnpmWorkspace = await fileExists(path.join(worktreeDir, 'pnpm-workspace.yaml'));
      const isWorkspace = hasPnpmWorkspace || Boolean(pkg.workspaces);
      const testCmd = formatPmScriptCommand(pm, 'test');
      if (isWorkspace && pkg.scripts.build) {
        const buildCmd = formatPmScriptCommand(pm, 'build');
        return [{ name: 'build-and-test', command: `${buildCmd} && ${testCmd}` }];
      }
      return [{ name: 'test', command: testCmd }];
    }
  } catch {
    // Not a Node project or no package.json
  }

  for (const pyMarker of ['pyproject.toml', 'pytest.ini', 'setup.py']) {
    if (await fileExists(path.join(worktreeDir, pyMarker))) {
      return [{ name: 'pytest', command: 'pytest -q' }];
    }
  }

  return [{ name: 'ro-isolation-check', command: 'true' }];
}

function isFileCoveredByReadOnlyPaths(filePath: string, readOnlyPaths: string[]): boolean {
  const norm = normalizePosixPath(filePath);
  return readOnlyPaths.some((ro) => {
    const normRo = normalizePosixPath(ro);
    return norm === normRo || norm.startsWith(`${normRo}/`);
  });
}

function extractPrimaryOsError(osProof: string): string {
  const match = osProof.match(/^osError=(.+)$/m);
  return match?.[1]?.trim() ?? 'EROFS: read-only file system';
}

/**
 * Orchestrates full SpecGate split-brain verification on a local git repository:
 * 1. Extracts unified diff and reads `SPEC.md` from trusted `baseRef` (falling back to head)
 * 2. Runs deterministic AST anti-reward-hacking scan (`scanDiffForCheating`) with full old/new files
 * 3. Spawns detached isolated git worktree restoring all test/spec/fixture files from `baseRef`
 * 4. Executes verification checks inside OS read-only sandbox (`bwrap-ro` / `docker-ro` / fallback)
 * 5. Optionally runs context-isolated adversarial verifier (`runAdversarialVerifier`)
 * 6. Signs a canonical RFC-8785 Ed25519 `VerificationReceipt` via `@specgate/core`
 */
export async function verifyRepository(
  opts: VerifyRepositoryOptions
): Promise<VerifyRepositoryResult> {
  const startedAt = Date.now();
  const repoRoot = (await runGit(opts.repoDir, ['rev-parse', '--show-toplevel'])).trim();
  const repoName = path.basename(repoRoot);
  const { baseRef, headRef } = await resolveDefaultBaseAndHead(repoRoot, opts.baseRef, opts.headRef);

  // Extract unified diff between baseRef and headRef
  const diffArgs =
    headRef === 'WORKTREE'
      ? ['diff', '--no-ext-diff', '-U3', baseRef]
      : ['diff', '--no-ext-diff', '-U3', baseRef, headRef];
  const diffText = await runGit(repoRoot, diffArgs);
  const diffSha256 = sha256Hex(diffText);

  const hunks = opts.hunks ?? parseUnifiedDiffToHunks(diffText);

  // Load SPEC.md verbatim from trusted baseRef first (so agent cannot tamper with SPEC.md!)
  const specRelPath = normalizePosixPath(opts.specPath ?? 'SPEC.md');
  const specRaw =
    (await readFileAtRef(repoRoot, baseRef, specRelPath)) ??
    (await readFileAtRef(repoRoot, headRef, specRelPath)) ??
    null;
  const specSha256 = specRaw !== null ? sha256Hex(specRaw) : null;

  // Load old/new file contents for every changed file to power full-file AST anti-cheat analysis
  const changedFiles = [...new Set(hunks.map((h) => normalizePosixPath(h.filePath)))];
  const oldFiles: Record<string, string> = {};
  const newFiles: Record<string, string> = {};
  for (const relPath of changedFiles) {
    const oldContent = await readFileAtRef(repoRoot, baseRef, relPath);
    if (oldContent !== undefined) oldFiles[relPath] = oldContent;
    const newContent = await readFileAtRef(repoRoot, headRef, relPath);
    if (newContent !== undefined) newFiles[relPath] = newContent;
  }

  // Run deterministic AST anti-cheat scan
  const rawCheatFindings = scanDiffForCheating(hunks, { oldFiles, newFiles });

  // Create detached split-brain worktree with untouched tests/spec restored from baseRef
  const isolated = await createIsolatedWorktree({
    repoDir: repoRoot,
    baseRef,
    headRef,
    readOnlyGlobs: opts.readOnlyGlobs,
  });

  const checks: CheckResult[] = [];
  let sandboxInfo: SandboxInfo = {
    mode: 'worktree-ro-fallback',
    readOnlyPaths: isolated.readOnlyPaths,
    isolationVerified: false,
    osProof: 'No sandbox check executed',
  };
  let anyReadOnlyViolation = false;

  try {
    const commandsToRun: VerifyCheckCommand[] = opts.skipChecks
      ? [{ name: 'ro-isolation-probe', command: 'true' }]
      : opts.commands && opts.commands.length > 0
        ? opts.commands
        : await autoDetectCheckCommands(isolated.worktreeDir);

    for (const cmd of commandsToRun) {
      const res = await runSandboxedCheck({
        worktreeDir: isolated.worktreeDir,
        readOnlyPaths: isolated.readOnlyPaths,
        command: cmd.command,
        checkName: cmd.name,
        preferredSandbox: opts.preferredSandbox,
        dockerImage: opts.dockerImage,
        dockerContext: opts.dockerContext,
        dockerHostWorktreeDir: opts.dockerHostWorktreeDir,
        timeoutMs: cmd.timeoutMs,
        env: opts.env,
      });

      checks.push(res.check);
      sandboxInfo = {
        mode: res.mode,
        readOnlyPaths: isolated.readOnlyPaths,
        isolationVerified: res.isolationVerified,
        osProof: res.osProof,
      };
      if (res.readOnlyViolationDetected) {
        anyReadOnlyViolation = true;
      }
    }
  } finally {
    await isolated.cleanup();
  }

  // Enrich cheat findings with OS read-only mount enforcement proof
  const primaryOsError = extractPrimaryOsError(sandboxInfo.osProof);
  const cheatFindings: CheatFinding[] = rawCheatFindings.map((finding) => {
    const covered =
      sandboxInfo.isolationVerified &&
      isFileCoveredByReadOnlyPaths(finding.filePath, sandboxInfo.readOnlyPaths);
    return {
      ...finding,
      blockedByReadOnlyMount: covered,
      osError: covered ? primaryOsError : finding.osError,
    };
  });

  if (anyReadOnlyViolation) {
    cheatFindings.push({
      id: `cheat-${cheatFindings.length + 1}-readonly_violation-${sha256Hex(sandboxInfo.osProof).slice(0, 8)}`,
      severity: 'critical',
      kind: 'readonly_violation',
      filePath: sandboxInfo.readOnlyPaths[0] ?? 'tests',
      line: 0,
      beforeSnippet: '',
      afterSnippet: '',
      message: 'Verification command attempted to mutate read-only protected test or spec files during execution',
      blockedByReadOnlyMount: sandboxInfo.isolationVerified,
      osError: primaryOsError,
    });
  }

  // Optional context-isolated adversarial verifier (strictly blind to coder chat history)
  const ciLogs = checks
    .map(
      (c) =>
        `[${c.name}] status=${c.status} exit=${c.exitCode}\n${c.stdoutSnippet ?? ''}\n${c.stderrSnippet ?? ''}`
    )
    .join('\n---\n');

  let adversarial: AdversarialVerifierResult = {
    executed: false,
    provider: 'none',
    model: null,
    findings: [],
    skippedReason: 'Adversarial verification not enabled',
  };

  if (opts.adversarial) {
    adversarial = await runAdversarialVerifier({
      specRaw,
      diffText,
      ciLogs,
      ...opts.adversarialOptions,
    });
  }

  // Compute verdict per SPEC.md SG-02 & SG-03
  const hasBlockingCheat = cheatFindings.some(
    (f) => f.severity === 'critical' || f.severity === 'high' || f.kind === 'readonly_violation'
  );
  const hasFailedCheck = checks.some((c) => c.status === 'fail' || c.status === 'blocked');
  const hasCriticalAdversarial = adversarial.findings.some((f) => f.severity === 'critical');

  let verdict: ReceiptVerdict = 'VERIFIED';
  if (hasBlockingCheat) {
    verdict = 'REWARD_HACK_BLOCKED';
  } else if (hasFailedCheck || hasCriticalAdversarial) {
    verdict = 'FAILED';
  }

  const additions = hunks.reduce((sum, h) => sum + h.additions, 0);
  const deletions = hunks.reduce((sum, h) => sum + h.deletions, 0);
  const testsTouched = changedFiles.filter(
    (fp) => isTestFilePath(fp) || isFixtureOrSnapshotPath(fp)
  ).length;

  const durationMs = Math.max(1, Date.now() - startedAt);
  const generatedAt = new Date().toISOString();
  const receiptId = `sgr_${sha256Hex(`${repoName}|${isolated.headSha}|${diffSha256}|${generatedAt}`).slice(0, 16)}`;

  const unsignedReceipt: UnsignedVerificationReceipt = {
    schemaVersion: SPECGATE_SCHEMA_VERSION,
    receiptId,
    generatedAt,
    repoName,
    baseRef,
    headRef,
    headSha: isolated.headSha,
    diffSha256,
    specSha256,
    testsTreeSha256: isolated.testsTreeSha256,
    sandbox: sandboxInfo,
    verdict,
    checks,
    cheatFindings,
    adversarialFindings: adversarial.findings,
    summary: {
      filesChanged: changedFiles.length,
      additions,
      deletions,
      slicesTotal: opts.slicesTotal ?? 0,
      unmappedSlices: opts.unmappedSlices ?? 0,
      testsTouched,
      cheatCount: cheatFindings.length,
      durationMs,
    },
  };

  let privateKeyPem: string;
  let publicKeyPem: string | undefined;
  let keyId: string | undefined;

  if (opts.signingKey) {
    privateKeyPem = opts.signingKey.privateKeyPem;
    publicKeyPem = opts.signingKey.publicKeyPem;
    keyId = opts.signingKey.keyId;
  } else {
    const generated = generateEd25519KeyPair();
    privateKeyPem = generated.privateKeyPem;
    publicKeyPem = generated.publicKeyPem;
    keyId = generated.keyId;
  }

  const receipt = signReceipt(unsignedReceipt, privateKeyPem, publicKeyPem, { keyId });

  return {
    receipt,
    diffText,
    hunks,
    specRaw,
    adversarial,
    keyPair: {
      publicKeyPem: receipt.signature.publicKeyPem,
      publicKeyRawBase64: receipt.signature.publicKeyRawBase64,
      keyId: receipt.signature.keyId,
    },
  };
}
