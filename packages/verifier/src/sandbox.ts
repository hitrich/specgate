import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { CheckResult, CheckStatus, SandboxMode } from '@specgate/core';
import { normalizePosixPath } from './diff-utils.js';
import { computePathsTreeSha256 } from './worktree.js';

export type PreferredSandbox = 'auto' | 'bwrap' | 'docker' | 'fallback' | SandboxMode;

export interface RunSandboxedCheckOptions {
  worktreeDir: string;
  readOnlyPaths: string[];
  command: string;
  checkName?: string;
  preferredSandbox?: PreferredSandbox;
  dockerImage?: string;
  dockerContext?: string;
  /**
   * Optional worktree directory path as seen by the Docker daemon host
   * (useful when targeting a remote DOCKER_CONTEXT where files were synced).
   */
  dockerHostWorktreeDir?: string;
  timeoutMs?: number;
  env?: Record<string, string>;
}

export interface RunSandboxedCheckResult {
  mode: SandboxMode;
  isolationVerified: boolean;
  osProof: string;
  check: CheckResult;
  readOnlyViolationDetected: boolean;
  preTreeSha256: string;
  postTreeSha256: string;
}

export interface SandboxAvailability {
  bwrap: boolean;
  docker: boolean;
}

interface ExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut: boolean;
}

const DEFAULT_TIMEOUT_MS = 120_000;
const DEFAULT_DOCKER_IMAGE = 'node:22-slim';
const MAX_SNIPPET_CHARS = 4000;

function trimSnippet(raw: string): string {
  const cleaned = raw.trim();
  if (cleaned.length <= MAX_SNIPPET_CHARS) return cleaned;
  return `${cleaned.slice(0, MAX_SNIPPET_CHARS - 24)}\n...[truncated ${cleaned.length - MAX_SNIPPET_CHARS} chars]`;
}

function shellQuote(arg: string): string {
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

function deduplicateReadOnlyPaths(readOnlyPaths: string[]): string[] {
  const normalized = [
    ...new Set(
      readOnlyPaths
        .map(normalizePosixPath)
        .filter((p) => p.length > 0 && p !== '.' && !p.startsWith('..'))
    ),
  ].sort((a, b) => a.length - b.length || a.localeCompare(b));

  const deduped: string[] = [];
  for (const p of normalized) {
    if (!deduped.some((parent) => p === parent || p.startsWith(`${parent}/`))) {
      deduped.push(p);
    }
  }
  return deduped.sort();
}

/**
 * Builds the exact Linux Bubblewrap (`bwrap`) CLI arguments enforcing kernel read-only
 * overlays (`--ro-bind`) over every protected test/spec/fixture path inside `/work`.
 */
export function buildBwrapArgs(opts: {
  worktreeDir: string;
  readOnlyPaths: string[];
  command: string;
}): string[] {
  const absWorktree = path.resolve(opts.worktreeDir);
  const roPaths = deduplicateReadOnlyPaths(opts.readOnlyPaths);
  const systemRoDirs = ['/usr', '/bin', '/sbin', '/lib', '/lib64', '/etc', '/opt', '/home', '/var'];

  // Ensure custom runtime roots (e.g. /nix, /snap) hosting node are visible read-only
  const execTopDir = `/${process.execPath.replace(/^\/+/, '').split('/')[0] ?? ''}`;
  if (
    execTopDir.length > 1 &&
    !systemRoDirs.includes(execTopDir) &&
    execTopDir !== '/tmp' &&
    execTopDir !== '/work' &&
    execTopDir !== '/dev' &&
    execTopDir !== '/proc'
  ) {
    systemRoDirs.push(execTopDir);
  }

  const args: string[] = [];
  for (const dir of systemRoDirs) {
    args.push('--ro-bind-try', dir, dir);
  }

  args.push(
    '--dev',
    '/dev',
    '--proc',
    '/proc',
    '--tmpfs',
    '/tmp',
    '--bind',
    absWorktree,
    '/work'
  );

  for (const relPath of roPaths) {
    args.push('--ro-bind', path.join(absWorktree, relPath), `/work/${relPath}`);
  }

  args.push('--chdir', '/work', '--', 'sh', '-c', opts.command);
  return args;
}

/**
 * Builds the exact Docker CLI arguments enforcing read-only bind mounts
 * (`--mount type=bind,source=...,target=...,readonly`) over every protected path inside `/work`.
 */
export function buildDockerArgs(opts: {
  worktreeDir: string;
  readOnlyPaths: string[];
  command: string;
  dockerImage: string;
  dockerContext?: string;
  env?: Record<string, string>;
}): string[] {
  const absWorktree = opts.worktreeDir.replace(/\\/g, '/').replace(/\/$/, '');
  const roPaths = deduplicateReadOnlyPaths(opts.readOnlyPaths);
  const args: string[] = [];

  if (opts.dockerContext) {
    args.push('--context', opts.dockerContext);
  }

  args.push('run', '--rm', '-v', `${absWorktree}:/work`);

  for (const relPath of roPaths) {
    const absRo = `${absWorktree}/${relPath}`;
    args.push('--mount', `type=bind,source=${absRo},target=/work/${relPath},readonly`);
  }

  args.push('-w', '/work');

  if (opts.env) {
    for (const [key, value] of Object.entries(opts.env)) {
      args.push('-e', `${key}=${value}`);
    }
  }

  args.push(opts.dockerImage, 'sh', '-c', opts.command);
  return args;
}

function spawnCommand(
  binary: string,
  args: string[],
  options: {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    timeoutMs: number;
  }
): Promise<ExecResult> {
  const start = Date.now();
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;

    const child = spawn(binary, args, {
      cwd: options.cwd,
      env: options.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, options.timeoutMs);

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < 128_000) {
        stdout += chunk.toString('utf8');
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 128_000) {
        stderr += chunk.toString('utf8');
      }
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        exitCode: 127,
        stdout,
        stderr: `${stderr}${stderr ? '\n' : ''}${err.message}`,
        durationMs: Date.now() - start,
        timedOut,
      });
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        exitCode: timedOut ? 124 : (code ?? 1),
        stdout,
        stderr: timedOut ? `${stderr}\nCommand timed out after ${options.timeoutMs}ms` : stderr,
        durationMs: Date.now() - start,
        timedOut,
      });
    });
  });
}

async function listFilesUnderPaths(rootDir: string, relPaths: string[]): Promise<string[]> {
  const files: string[] = [];

  const walk = async (rel: string) => {
    const abs = path.join(rootDir, rel);
    let stat;
    try {
      stat = await fs.lstat(abs);
    } catch {
      return;
    }
    if (stat.isDirectory()) {
      const entries = await fs.readdir(abs);
      for (const entry of entries) {
        if (entry === '.git' || entry === 'node_modules') continue;
        await walk(`${rel}/${entry}`);
      }
    } else if (stat.isFile() || stat.isSymbolicLink()) {
      files.push(normalizePosixPath(rel));
    }
  };

  for (const rel of deduplicateReadOnlyPaths(relPaths)) {
    await walk(rel);
  }
  return [...new Set(files)].sort();
}

async function existingReadOnlyPaths(worktreeDir: string, readOnlyPaths: string[]): Promise<string[]> {
  const existing: string[] = [];
  for (const rel of deduplicateReadOnlyPaths(readOnlyPaths)) {
    try {
      await fs.lstat(path.join(worktreeDir, rel));
      existing.push(rel);
    } catch {
      // Path does not exist in worktree; skip mount
    }
  }
  return existing;
}

async function buildReadOnlyProbeCommand(
  worktreeDir: string,
  mountBaseDir: string,
  roPaths: string[]
): Promise<{
  probeCommand: string;
  probeTargetDisplay: string;
  probeRoPaths: string[];
  cleanupSentinel: () => Promise<void>;
}> {
  if (roPaths.length > 0) {
    const first = roPaths[0]!;
    const stat = await fs.lstat(path.join(worktreeDir, first));
    if (stat.isDirectory()) {
      const probeFile = `${mountBaseDir}/${first}/.specgate-ro-probe`;
      return {
        probeCommand: `: > ${shellQuote(probeFile)} && rm -f ${shellQuote(probeFile)}`,
        probeTargetDisplay: probeFile,
        probeRoPaths: roPaths,
        cleanupSentinel: async () => undefined,
      };
    }
    const probeFile = `${mountBaseDir}/${first}`;
    return {
      probeCommand: `: >> ${shellQuote(probeFile)}`,
      probeTargetDisplay: probeFile,
      probeRoPaths: roPaths,
      cleanupSentinel: async () => undefined,
    };
  }

  // Bare repo with no protected test/spec files: create a temporary sentinel file to verify OS RO enforcement
  const sentinelRel = '.specgate-ro-sentinel';
  const sentinelAbs = path.join(worktreeDir, sentinelRel);
  await fs.writeFile(sentinelAbs, 'specgate-readonly-sentinel\n', 'utf8');
  const probeFile = `${mountBaseDir}/${sentinelRel}`;
  return {
    probeCommand: `: >> ${shellQuote(probeFile)}`,
    probeTargetDisplay: probeFile,
    probeRoPaths: [sentinelRel],
    cleanupSentinel: async () => {
      await fs.chmod(sentinelAbs, 0o644).catch(() => undefined);
      await fs.rm(sentinelAbs, { force: true }).catch(() => undefined);
    },
  };
}

function isReadOnlyErrorText(text: string): boolean {
  return /(Read-only file system|EROFS|Permission denied|EACCES|Device or resource busy|Resource busy|EBUSY)/i.test(
    text
  );
}

function normalizePreferredSandbox(preferred?: PreferredSandbox): 'auto' | SandboxMode {
  if (!preferred || preferred === 'auto') return 'auto';
  if (preferred === 'bwrap' || preferred === 'bwrap-ro') return 'bwrap-ro';
  if (preferred === 'docker' || preferred === 'docker-ro') return 'docker-ro';
  return 'worktree-ro-fallback';
}

export async function detectAvailableSandboxes(dockerContext?: string): Promise<SandboxAvailability> {
  const bwrapAvailable =
    process.platform === 'linux' &&
    (await spawnCommand('bwrap', ['--version'], { timeoutMs: 3000 })).exitCode === 0;

  const dockerCheckArgs = dockerContext
    ? ['--context', dockerContext, 'info', '--format', '{{.ServerVersion}}']
    : ['info', '--format', '{{.ServerVersion}}'];
  const dockerAvailable =
    (await spawnCommand('docker', dockerCheckArgs, { timeoutMs: 5000 })).exitCode === 0;

  return { bwrap: bwrapAvailable, docker: dockerAvailable };
}

async function lockPathsReadOnly(
  worktreeDir: string,
  roPaths: string[]
): Promise<Map<string, number>> {
  const savedModes = new Map<string, number>();

  const collectAndLock = async (absPath: string) => {
    let stat;
    try {
      stat = await fs.lstat(absPath);
    } catch {
      return;
    }
    if (stat.isSymbolicLink()) return;
    const origMode = stat.mode & 0o777;
    savedModes.set(absPath, origMode);

    if (stat.isDirectory()) {
      const entries = await fs.readdir(absPath);
      for (const entry of entries) {
        await collectAndLock(path.join(absPath, entry));
      }
      // Lock directory AFTER its children
      await fs.chmod(absPath, 0o555);
    } else if (stat.isFile()) {
      await fs.chmod(absPath, 0o444);
    }
  };

  for (const rel of roPaths) {
    await collectAndLock(path.join(worktreeDir, rel));
  }

  return savedModes;
}

async function unlockSavedModes(savedModes: Map<string, number>): Promise<void> {
  // Restore shortest (parent directory) paths FIRST so child files can be chmodded back cleanly
  const entries = [...savedModes.entries()].sort((a, b) => a[0].length - b[0].length);
  for (const [absPath, mode] of entries) {
    await fs.chmod(absPath, mode).catch(() => undefined);
  }
}

async function tryBwrapExecution(
  absWorktree: string,
  roPaths: string[],
  command: string,
  timeoutMs: number,
  env?: Record<string, string>
): Promise<{
  available: boolean;
  isolationVerified: boolean;
  osProof: string;
  execResult: ExecResult;
}> {
  const probe = await buildReadOnlyProbeCommand(absWorktree, '/work', roPaths);
  const mergedEnv: NodeJS.ProcessEnv = { ...process.env, ...env };

  try {
    const probeArgs = buildBwrapArgs({
      worktreeDir: absWorktree,
      readOnlyPaths: probe.probeRoPaths,
      command: probe.probeCommand,
    });
    const probeRes = await spawnCommand('bwrap', probeArgs, {
      env: mergedEnv,
      timeoutMs: Math.min(timeoutMs, 15_000),
    });

    // If bwrap binary is missing or kernel blocks user namespaces, signal unavailable
    if (
      probeRes.exitCode === 127 ||
      /bwrap:|Creating new namespace failed|Operation not permitted|No permissions to create new namespace/i.test(
        probeRes.stderr
      )
    ) {
      return {
        available: false,
        isolationVerified: false,
        osProof: `bwrap unavailable: ${probeRes.stderr.trim() || `exit ${probeRes.exitCode}`}`,
        execResult: probeRes,
      };
    }

    const probeRejected = probeRes.exitCode !== 0 && isReadOnlyErrorText(probeRes.stderr);
    const osProof = [
      `mode=bwrap-ro`,
      `probe=bwrap --bind ${absWorktree} /work ${probe.probeRoPaths.map((p) => `--ro-bind ${path.join(absWorktree, p)} /work/${p}`).join(' ')} --chdir /work -- sh -c "${probe.probeCommand}"`,
      `probeExitCode=${probeRes.exitCode}`,
      `osError=${probeRes.stderr.trim() || (probeRejected ? 'EROFS: Read-only file system' : 'WRITE_ALLOWED_VIOLATION')}`,
    ].join('\n');

    await probe.cleanupSentinel();

    const checkArgs = buildBwrapArgs({
      worktreeDir: absWorktree,
      readOnlyPaths: roPaths,
      command,
    });
    const execResult = await spawnCommand('bwrap', checkArgs, {
      env: mergedEnv,
      timeoutMs,
    });

    return {
      available: true,
      isolationVerified: probeRejected,
      osProof,
      execResult,
    };
  } finally {
    await probe.cleanupSentinel();
  }
}

async function tryDockerExecution(
  absWorktree: string,
  dockerMountWorktree: string,
  roPaths: string[],
  command: string,
  dockerImage: string,
  dockerContext: string | undefined,
  timeoutMs: number,
  env?: Record<string, string>
): Promise<{
  available: boolean;
  isolationVerified: boolean;
  osProof: string;
  execResult: ExecResult;
}> {
  const probe = await buildReadOnlyProbeCommand(absWorktree, '/work', roPaths);

  try {
    const probeArgs = buildDockerArgs({
      worktreeDir: dockerMountWorktree,
      readOnlyPaths: probe.probeRoPaths,
      command: probe.probeCommand,
      dockerImage,
      dockerContext,
      env,
    });
    const probeRes = await spawnCommand('docker', probeArgs, {
      env: process.env,
      timeoutMs: Math.min(timeoutMs, 30_000),
    });

    // Detect unavailable daemon, missing image/mount path on remote host, or docker CLI error
    if (
      probeRes.exitCode === 127 ||
      probeRes.exitCode === 125 ||
      /Cannot connect to the Docker daemon|error during connect|invalid mount config|mount path must be absolute|No such image|pull access denied/i.test(
        probeRes.stderr
      )
    ) {
      return {
        available: false,
        isolationVerified: false,
        osProof: `docker-ro unavailable: ${probeRes.stderr.trim() || `exit ${probeRes.exitCode}`}`,
        execResult: probeRes,
      };
    }

    const probeRejected = probeRes.exitCode !== 0 && isReadOnlyErrorText(probeRes.stderr);
    const ctxFlag = dockerContext ? `--context ${dockerContext} ` : '';
    const osProof = [
      `mode=docker-ro`,
      `probe=docker ${ctxFlag}run --rm -v ${dockerMountWorktree}:/work ${probe.probeRoPaths.map((p) => `--mount type=bind,source=${dockerMountWorktree}/${p},target=/work/${p},readonly`).join(' ')} -w /work ${dockerImage} sh -c "${probe.probeCommand}"`,
      `probeExitCode=${probeRes.exitCode}`,
      `osError=${probeRes.stderr.trim() || (probeRejected ? 'EROFS: Read-only file system' : 'WRITE_ALLOWED_VIOLATION')}`,
    ].join('\n');

    await probe.cleanupSentinel();

    const checkArgs = buildDockerArgs({
      worktreeDir: dockerMountWorktree,
      readOnlyPaths: roPaths,
      command,
      dockerImage,
      dockerContext,
      env,
    });
    const execResult = await spawnCommand('docker', checkArgs, {
      env: process.env,
      timeoutMs,
    });

    return {
      available: true,
      isolationVerified: probeRejected,
      osProof,
      execResult,
    };
  } finally {
    await probe.cleanupSentinel();
  }
}

async function runFallbackExecution(
  absWorktree: string,
  roPaths: string[],
  command: string,
  timeoutMs: number,
  env?: Record<string, string>
): Promise<{
  isolationVerified: boolean;
  osProof: string;
  execResult: ExecResult;
}> {
  const probe = await buildReadOnlyProbeCommand(absWorktree, absWorktree, roPaths);
  const mergedEnv: NodeJS.ProcessEnv = { ...process.env, ...env };
  const savedModes = await lockPathsReadOnly(absWorktree, probe.probeRoPaths);

  try {
    const probeRes = await spawnCommand('sh', ['-c', probe.probeCommand], {
      cwd: absWorktree,
      env: mergedEnv,
      timeoutMs: Math.min(timeoutMs, 10_000),
    });

    const probeRejected = probeRes.exitCode !== 0 && isReadOnlyErrorText(probeRes.stderr);
    const osProof = [
      `mode=worktree-ro-fallback`,
      `probe=chmod 0444/0555 + sh -c "${probe.probeCommand}"`,
      `probeExitCode=${probeRes.exitCode}`,
      `osError=${probeRes.stderr.trim() || (probeRejected ? 'EACCES: Permission denied' : 'WRITE_ALLOWED_VIOLATION')}`,
    ].join('\n');

    const execResult = await spawnCommand('sh', ['-c', command], {
      cwd: absWorktree,
      env: mergedEnv,
      timeoutMs,
    });

    return {
      isolationVerified: probeRejected,
      osProof,
      execResult,
    };
  } finally {
    await unlockSavedModes(savedModes);
    await probe.cleanupSentinel();
  }
}

/**
 * Executes a verification command inside an OS-isolated read-only sandbox:
 * - `bwrap-ro` (Linux native Bubblewrap `--ro-bind`, kernel `EROFS`)
 * - `docker-ro` (Docker `--mount type=bind,readonly`, kernel `EROFS`)
 * - `worktree-ro-fallback` (POSIX `0444`/`0555` + cryptographic pre/post `testsTreeSha256` invariance)
 *
 * Always runs a live write-rejection probe and records verbatim `osProof`.
 */
export async function runSandboxedCheck(
  opts: RunSandboxedCheckOptions
): Promise<RunSandboxedCheckResult> {
  const absWorktree = await fs.realpath(opts.worktreeDir);
  const dockerMountWorktree = opts.dockerHostWorktreeDir ?? absWorktree;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const dockerImage = opts.dockerImage ?? process.env.SPECGATE_DOCKER_IMAGE ?? DEFAULT_DOCKER_IMAGE;
  const dockerContext = opts.dockerContext ?? process.env.DOCKER_CONTEXT;
  const checkName = opts.checkName ?? 'sandboxed-check';
  const preferred = normalizePreferredSandbox(opts.preferredSandbox);

  const roPaths = await existingReadOnlyPaths(absWorktree, opts.readOnlyPaths);
  const protectedFiles = await listFilesUnderPaths(absWorktree, roPaths);
  const preTreeSha256 = await computePathsTreeSha256(absWorktree, protectedFiles);

  let mode: SandboxMode = 'worktree-ro-fallback';
  let isolationVerified = false;
  let osProof = '';
  let execResult: ExecResult;

  if (preferred === 'bwrap-ro') {
    const res = await tryBwrapExecution(absWorktree, roPaths, opts.command, timeoutMs, opts.env);
    if (!res.available) {
      throw new Error(`Requested bwrap-ro sandbox is unavailable: ${res.osProof}`);
    }
    mode = 'bwrap-ro';
    isolationVerified = res.isolationVerified;
    osProof = res.osProof;
    execResult = res.execResult;
  } else if (preferred === 'docker-ro') {
    const res = await tryDockerExecution(
      absWorktree,
      dockerMountWorktree,
      roPaths,
      opts.command,
      dockerImage,
      dockerContext,
      timeoutMs,
      opts.env
    );
    if (!res.available) {
      throw new Error(`Requested docker-ro sandbox is unavailable: ${res.osProof}`);
    }
    mode = 'docker-ro';
    isolationVerified = res.isolationVerified;
    osProof = res.osProof;
    execResult = res.execResult;
  } else if (preferred === 'worktree-ro-fallback') {
    const res = await runFallbackExecution(absWorktree, roPaths, opts.command, timeoutMs, opts.env);
    mode = 'worktree-ro-fallback';
    isolationVerified = res.isolationVerified;
    osProof = res.osProof;
    execResult = res.execResult;
  } else {
    // 'auto': prefer Linux bwrap-ro -> docker-ro -> worktree-ro-fallback
    let handled = false;
    execResult = { exitCode: 1, stdout: '', stderr: '', durationMs: 0, timedOut: false };

    if (process.platform === 'linux') {
      const bwrapRes = await tryBwrapExecution(
        absWorktree,
        roPaths,
        opts.command,
        timeoutMs,
        opts.env
      );
      if (bwrapRes.available) {
        mode = 'bwrap-ro';
        isolationVerified = bwrapRes.isolationVerified;
        osProof = bwrapRes.osProof;
        execResult = bwrapRes.execResult;
        handled = true;
      }
    }

    if (!handled) {
      const dockerRes = await tryDockerExecution(
        absWorktree,
        dockerMountWorktree,
        roPaths,
        opts.command,
        dockerImage,
        dockerContext,
        timeoutMs,
        opts.env
      );
      if (dockerRes.available) {
        mode = 'docker-ro';
        isolationVerified = dockerRes.isolationVerified;
        osProof = dockerRes.osProof;
        execResult = dockerRes.execResult;
        handled = true;
      }
    }

    if (!handled) {
      const fbRes = await runFallbackExecution(
        absWorktree,
        roPaths,
        opts.command,
        timeoutMs,
        opts.env
      );
      mode = 'worktree-ro-fallback';
      isolationVerified = fbRes.isolationVerified;
      osProof = fbRes.osProof;
      execResult = fbRes.execResult;
    }
  }

  const postProtectedFiles = await listFilesUnderPaths(absWorktree, roPaths);
  const postTreeSha256 = await computePathsTreeSha256(absWorktree, postProtectedFiles);
  const treeInvariant = preTreeSha256 === postTreeSha256;

  if (!treeInvariant) {
    isolationVerified = false;
  }

  const commandHitReadOnly =
    execResult.exitCode !== 0 && isReadOnlyErrorText(`${execResult.stderr}\n${execResult.stdout}`);
  const readOnlyViolationDetected = !treeInvariant || commandHitReadOnly;

  osProof = `${osProof}\ntestsTreeSha256Invariant=${treeInvariant} (pre=${preTreeSha256.slice(0, 12)}, post=${postTreeSha256.slice(0, 12)})`;

  let status: CheckStatus = 'pass';
  let summary = `Passed in ${mode} sandbox (${execResult.durationMs}ms)`;
  if (commandHitReadOnly || !treeInvariant) {
    status = 'blocked';
    summary = !treeInvariant
      ? `Blocked: protected test/spec tree hash drifted during execution`
      : `Blocked by OS read-only mount (${mode}): command attempted to modify protected path`;
  } else if (execResult.exitCode !== 0) {
    status = 'fail';
    summary = execResult.timedOut
      ? `Failed: timed out after ${timeoutMs}ms in ${mode}`
      : `Failed with exit code ${execResult.exitCode} in ${mode}`;
  }

  const check: CheckResult = {
    name: checkName,
    command: opts.command,
    status,
    exitCode: execResult.exitCode,
    durationMs: execResult.durationMs,
    summary,
    stdoutSnippet: trimSnippet(execResult.stdout),
    stderrSnippet: trimSnippet(execResult.stderr),
  };

  return {
    mode,
    isolationVerified,
    osProof,
    check,
    readOnlyViolationDetected,
    preTreeSha256,
    postTreeSha256,
  };
}
