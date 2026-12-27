import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { isProtectedPath, normalizePosixPath } from './diff-utils.js';

const execFileAsync = promisify(execFile);

export interface CreateIsolatedWorktreeOptions {
  repoDir: string;
  baseRef: string;
  headRef: string;
  readOnlyGlobs?: string[];
  tempBaseDir?: string;
}

export interface IsolatedWorktree {
  worktreeDir: string;
  baseRef: string;
  headRef: string;
  baseSha: string;
  headSha: string;
  readOnlyPaths: string[];
  readOnlyFiles: string[];
  restoredPaths: string[];
  testsTreeSha256: string;
  cleanup: () => Promise<void>;
}

async function runGit(
  cwd: string,
  args: string[],
  options?: { maxBuffer?: number; input?: Buffer }
): Promise<{ stdout: string; stderr: string }> {
  if (options?.input !== undefined) {
    const { spawn } = await import('node:child_process');
    return new Promise((resolve, reject) => {
      const child = spawn('git', args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
      const outChunks: Buffer[] = [];
      const errChunks: Buffer[] = [];
      child.stdout.on('data', (chunk: Buffer) => outChunks.push(chunk));
      child.stderr.on('data', (chunk: Buffer) => errChunks.push(chunk));
      child.on('error', reject);
      child.on('close', (code) => {
        const stdout = Buffer.concat(outChunks).toString('utf8');
        const stderr = Buffer.concat(errChunks).toString('utf8');
        if (code === 0) {
          resolve({ stdout, stderr });
        } else {
          reject(new Error(`git ${args.join(' ')} failed (exit ${code}): ${stderr.trim()}`));
        }
      });
      child.stdin.end(options.input);
    });
  }

  const { stdout, stderr } = await execFileAsync('git', args, {
    cwd,
    maxBuffer: options?.maxBuffer ?? 64 * 1024 * 1024,
  });
  return { stdout, stderr };
}

interface WorktreeEntry {
  relPath: string;
  isSymlink: boolean;
  isDirectory: boolean;
}

async function listEntriesRecursive(rootDir: string, relDir = ''): Promise<WorktreeEntry[]> {
  const fullDir = relDir ? path.join(rootDir, relDir) : rootDir;
  let entries;
  try {
    entries = await fs.readdir(fullDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const results: WorktreeEntry[] = [];
  for (const entry of entries) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    const relPath = normalizePosixPath(relDir ? `${relDir}/${entry.name}` : entry.name);
    if (entry.isSymbolicLink()) {
      // Never traverse into symlinked directories
      results.push({ relPath, isSymlink: true, isDirectory: false });
    } else if (entry.isDirectory()) {
      results.push({ relPath, isSymlink: false, isDirectory: true });
      const sub = await listEntriesRecursive(rootDir, relPath);
      results.push(...sub);
    } else if (entry.isFile()) {
      results.push({ relPath, isSymlink: false, isDirectory: false });
    }
  }
  return results;
}

async function listFilesRecursive(rootDir: string, relDir = ''): Promise<string[]> {
  const entries = await listEntriesRecursive(rootDir, relDir);
  return entries.filter((e) => !e.isDirectory).map((e) => e.relPath);
}

/**
 * Verifies every path segment from `rootDir` down to `relPath` via `lstat`,
 * removing any symlinked parent directories or existing symlink/directory at the target
 * BEFORE writing a trusted `baseRef` regular file. Prevents external host overwrites and
 * in-repo symlink escapes into mutable source paths.
 */
async function unlinkSymlinkAncestorsAndTarget(rootDir: string, relPath: string): Promise<void> {
  const segments = normalizePosixPath(relPath).split('/').filter(Boolean);
  let cursor = rootDir;

  // Inspect every ancestor directory component
  for (let i = 0; i < segments.length - 1; i += 1) {
    cursor = path.join(cursor, segments[i]!);
    try {
      const stat = await fs.lstat(cursor);
      if (stat.isSymbolicLink() || !stat.isDirectory()) {
        await fs.rm(cursor, { recursive: true, force: true });
        return;
      }
    } catch {
      // Directory does not exist yet; safe to mkdir later
      return;
    }
  }

  // Inspect final file target itself — MUST unlink if it is a symlink or directory
  const targetPath = path.join(rootDir, ...segments);
  try {
    const stat = await fs.lstat(targetPath);
    if (stat.isSymbolicLink() || stat.isDirectory()) {
      await fs.rm(targetPath, { recursive: true, force: true });
    }
  } catch {
    // Target does not exist yet
  }
}

function isPathInsideRoot(realRoot: string, candidatePath: string): boolean {
  const rel = path.relative(realRoot, candidatePath);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * Computes a deterministic SHA-256 hash over a set of relative file paths under `rootDir`.
 * Paths are sorted lexicographically and hashed as `<posixPath>\0<fileBytes>\0`.
 * Rejects any symlink whose target escapes `rootDir` or points outside the protected file set.
 */
export async function computePathsTreeSha256(
  rootDir: string,
  relativeFiles: string[]
): Promise<string> {
  const sorted = [...new Set(relativeFiles.map(normalizePosixPath))].sort();
  const protectedSet = new Set(sorted);
  const realRoot = await fs.realpath(rootDir);
  const hash = createHash('sha256');

  for (const relPath of sorted) {
    const absPath = path.join(rootDir, relPath);
    let data: Buffer;
    try {
      const stat = await fs.lstat(absPath);
      if (stat.isSymbolicLink()) {
        const linkTarget = await fs.readlink(absPath);
        const resolvedLogical = path.resolve(path.dirname(absPath), linkTarget);
        let resolvedReal = resolvedLogical;
        try {
          resolvedReal = await fs.realpath(resolvedLogical);
        } catch {
          // Dangling symlink still checked logically
        }
        const relTarget = normalizePosixPath(path.relative(realRoot, resolvedReal));
        if (!isPathInsideRoot(realRoot, resolvedReal) || !protectedSet.has(relTarget)) {
          throw new Error(
            `Protected path "${relPath}" is a symlink pointing outside protected tree ("${linkTarget}")`
          );
        }
        const targetBytes = await fs.readFile(resolvedReal);
        data = Buffer.concat([Buffer.from(`symlink:${linkTarget}\0`, 'utf8'), targetBytes]);
      } else if (stat.isFile()) {
        data = await fs.readFile(absPath);
      } else {
        continue;
      }
    } catch (error) {
      if ((error as Error).message.includes('Protected path "')) {
        throw error;
      }
      continue;
    }
    hash.update(relPath, 'utf8');
    hash.update('\0');
    hash.update(data);
    hash.update('\0');
  }

  return hash.digest('hex');
}

/**
 * Collapses protected file paths into minimal OS mount points:
 * if every file inside a directory (e.g. `tests`, `packages/foo/test`) is protected,
 * mounts the whole directory read-only so new rogue test files cannot be created inside it either.
 * Standalone files in mixed directories (e.g. `SPEC.md`, `src/foo.test.ts`) stay file mounts.
 */
function collapseReadOnlyMountPaths(
  allWorktreeFiles: string[],
  protectedFiles: string[]
): string[] {
  const protectedSet = new Set(protectedFiles.map(normalizePosixPath));
  if (protectedSet.size === 0) return [];

  // Identify directories that contain at least one non-protected file
  const mixedDirs = new Set<string>(['']);
  for (const file of allWorktreeFiles) {
    const norm = normalizePosixPath(file);
    if (protectedSet.has(norm)) continue;
    const parts = norm.split('/');
    for (let i = 1; i < parts.length; i += 1) {
      mixedDirs.add(parts.slice(0, i).join('/'));
    }
  }

  const mounts = new Set<string>();
  for (const file of [...protectedSet].sort()) {
    const parts = file.split('/');
    let chosenMount = file;
    // Walk top-down to find the highest purely-protected directory
    for (let i = 1; i < parts.length; i += 1) {
      const dir = parts.slice(0, i).join('/');
      if (!mixedDirs.has(dir)) {
        chosenMount = dir;
        break;
      }
    }
    mounts.add(chosenMount);
  }

  // Deduplicate any mount nested inside an already selected parent mount
  const sortedMounts = [...mounts].sort((a, b) => a.length - b.length || a.localeCompare(b));
  const minimal: string[] = [];
  for (const candidate of sortedMounts) {
    const coveredByParent = minimal.some(
      (parent) => candidate === parent || candidate.startsWith(`${parent}/`)
    );
    if (!coveredByParent) {
      minimal.push(candidate);
    }
  }
  return minimal.sort();
}

async function makeWritableRecursive(targetPath: string): Promise<void> {
  try {
    const stat = await fs.lstat(targetPath);
    if (stat.isSymbolicLink()) return;
    if (stat.isDirectory()) {
      await fs.chmod(targetPath, 0o755).catch(() => undefined);
      const entries = await fs.readdir(targetPath);
      for (const entry of entries) {
        await makeWritableRecursive(path.join(targetPath, entry));
      }
    } else {
      await fs.chmod(targetPath, 0o644).catch(() => undefined);
    }
  } catch {
    // Ignore already removed entries during cleanup
  }
}

/**
 * Creates a detached git worktree at `headRef` (applying uncommitted working-tree changes
 * when `headRef === 'WORKTREE'`) and restores all protected test, fixture, and spec paths
 * verbatim from `baseRef` so the verifier NEVER executes agent-mutated tests.
 */
export async function createIsolatedWorktree(
  opts: CreateIsolatedWorktreeOptions
): Promise<IsolatedWorktree> {
  const { stdout: topLevelOut } = await runGit(opts.repoDir, ['rev-parse', '--show-toplevel']);
  const repoRoot = topLevelOut.trim();

  const { stdout: baseShaOut } = await runGit(repoRoot, [
    'rev-parse',
    '--verify',
    `${opts.baseRef}^{commit}`,
  ]);
  const baseSha = baseShaOut.trim();

  const isWorkingTree = opts.headRef === 'WORKTREE';
  const headRefForCommit = isWorkingTree ? 'HEAD' : opts.headRef;
  const { stdout: headShaOut } = await runGit(repoRoot, [
    'rev-parse',
    '--verify',
    `${headRefForCommit}^{commit}`,
  ]);
  const headSha = headShaOut.trim();

  const tempBase = opts.tempBaseDir ?? os.tmpdir();
  const tempParent = await fs.mkdtemp(path.join(tempBase, 'specgate-wt-'));
  const worktreeDir = path.join(tempParent, 'work');

  let cleanedUp = false;
  const cleanup = async () => {
    if (cleanedUp) return;
    cleanedUp = true;
    await makeWritableRecursive(worktreeDir);
    try {
      await runGit(repoRoot, ['worktree', 'remove', '--force', worktreeDir]);
    } catch {
      // Fallback: prune stale worktree metadata after directory removal
    }
    await fs.rm(tempParent, { recursive: true, force: true }).catch(() => undefined);
    await runGit(repoRoot, ['worktree', 'prune']).catch(() => undefined);
  };

  try {
    await runGit(repoRoot, ['worktree', 'add', '--detach', '--force', worktreeDir, headSha]);

    // If verifying uncommitted working-tree edits, replicate them strictly into the detached worktree
    if (isWorkingTree) {
      const { stdout: patchText } = await runGit(repoRoot, ['diff', '--binary', 'HEAD']);
      if (patchText.length > 0) {
        await runGit(worktreeDir, ['apply', '--whitespace=nowarn'], {
          input: Buffer.from(patchText, 'utf8'),
        });
      }

      const { stdout: untrackedOut } = await runGit(repoRoot, [
        'ls-files',
        '--others',
        '--exclude-standard',
      ]);
      const untrackedFiles = untrackedOut
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      for (const relPath of untrackedFiles) {
        const src = path.join(repoRoot, relPath);
        const dst = path.join(worktreeDir, relPath);
        try {
          const stat = await fs.lstat(src);
          if (!stat.isFile()) continue;
          await fs.mkdir(path.dirname(dst), { recursive: true });
          await fs.copyFile(src, dst);
        } catch {
          // Skip transient untracked files
        }
      }
    }

    // List all tracked files in baseRef matching protected test/spec/fixture patterns
    const { stdout: baseTreeOut } = await runGit(repoRoot, [
      'ls-tree',
      '-r',
      '--name-only',
      baseSha,
    ]);
    const baseProtectedFiles = baseTreeOut
      .split(/\r?\n/)
      .map((line) => normalizePosixPath(line.trim()))
      .filter((p) => p.length > 0 && isProtectedPath(p, opts.readOnlyGlobs));
    const baseProtectedSet = new Set(baseProtectedFiles);

    // Strip ALL agent-added rogue files and symlinks in protected paths/directories
    // that did NOT exist in baseRef (e.g., rogue tests/conftest.py, tests/zz_hijack.test.mjs, or symlinked tests/)
    const preRestoreEntries = await listEntriesRecursive(worktreeDir);
    for (const entry of preRestoreEntries) {
      const matchesProtectedSelf = isProtectedPath(entry.relPath, opts.readOnlyGlobs);
      const isProtectedDirSymlink =
        entry.isSymlink && isProtectedPath(`${entry.relPath}/__probe__`, opts.readOnlyGlobs);

      if ((matchesProtectedSelf || isProtectedDirSymlink) && !baseProtectedSet.has(entry.relPath)) {
        await fs
          .rm(path.join(worktreeDir, entry.relPath), { recursive: true, force: true })
          .catch(() => undefined);
      }
    }

    // Restore every baseRef protected file verbatim into worktreeDir (unlinking any symlinks first!)
    const restoredPaths: string[] = [];
    const realWorktreeRoot = await fs.realpath(worktreeDir);

    for (const relPath of baseProtectedFiles) {
      const destPath = path.join(worktreeDir, relPath);

      // Remove any existing symlink or symlinked ancestor directory BEFORE writing
      await unlinkSymlinkAncestorsAndTarget(worktreeDir, relPath);
      await fs.mkdir(path.dirname(destPath), { recursive: true });

      const { stdout: modeLine } = await runGit(repoRoot, [
        'ls-tree',
        baseSha,
        '--',
        relPath,
      ]);
      const fileMode = modeLine.trim().split(/\s+/)[0] ?? '100644';

      const { spawn } = await import('node:child_process');
      const content = await new Promise<Buffer>((resolve, reject) => {
        const child = spawn('git', ['show', `${baseSha}:${relPath}`], {
          cwd: repoRoot,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        const chunks: Buffer[] = [];
        const errChunks: Buffer[] = [];
        child.stdout.on('data', (c: Buffer) => chunks.push(c));
        child.stderr.on('data', (c: Buffer) => errChunks.push(c));
        child.on('error', reject);
        child.on('close', (code) => {
          if (code === 0) resolve(Buffer.concat(chunks));
          else reject(new Error(`git show ${baseSha}:${relPath} failed: ${Buffer.concat(errChunks).toString('utf8')}`));
        });
      });

      if (fileMode === '120000') {
        // BaseRef itself stored a symlink — only restore if target stays inside worktree & protected set
        const linkTarget = content.toString('utf8').trim();
        const resolvedLogical = path.resolve(path.dirname(destPath), linkTarget);
        const relTarget = normalizePosixPath(path.relative(realWorktreeRoot, resolvedLogical));
        if (isPathInsideRoot(realWorktreeRoot, resolvedLogical) && baseProtectedSet.has(relTarget)) {
          await fs.symlink(linkTarget, destPath);
          restoredPaths.push(relPath);
        }
        continue;
      }

      await fs.writeFile(destPath, content);
      if (fileMode === '100755') {
        await fs.chmod(destPath, 0o755);
      }
      restoredPaths.push(relPath);
    }

    // Enumerate all files in the worktree after restoration to compute minimal mount points and hash
    const allWorktreeFiles = await listFilesRecursive(worktreeDir);
    const readOnlyFiles = [...new Set(baseProtectedFiles)].sort();

    const readOnlyPaths = collapseReadOnlyMountPaths(allWorktreeFiles, readOnlyFiles);
    const testsTreeSha256 = await computePathsTreeSha256(worktreeDir, readOnlyFiles);

    return {
      worktreeDir,
      baseRef: opts.baseRef,
      headRef: opts.headRef,
      baseSha,
      headSha,
      readOnlyPaths,
      readOnlyFiles,
      restoredPaths,
      testsTreeSha256,
      cleanup,
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
