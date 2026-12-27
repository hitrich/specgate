import { execFile } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { parseUnifiedDiff } from './diff-parser.js';

const execFileAsync = promisify(execFile);

const GIT_MAX_BUFFER = 50 * 1024 * 1024;
const MAX_AST_FILE_BYTES = 512 * 1024;
const DEFAULT_SPEC_CANDIDATES = ['SPEC.md', 'spec.md', 'docs/SPEC.md'];

export interface DiffSourcePayload {
  mode: 'local' | 'github-pr';
  title: string;
  author: string;
  baseBranch: string;
  headBranch: string;
  headSha?: string;
  prNumber?: number;
  prUrl?: string;
  diffText: string;
  specPath: string | null;
  specRaw: string | null;
  fileContents: Record<string, string>;
}

export interface LocalGitSourceOptions {
  repoDir: string;
  baseRef?: string;
  headRef?: string;
  specPath?: string;
}

export interface ParsedGitHubPrUrl {
  owner: string;
  repo: string;
  prNumber: number;
}

export interface LoadGitHubPrOptions {
  token?: string;
  fetchImpl?: typeof fetch;
  specPaths?: string[];
}

async function runGit(repoDir: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', args, {
    cwd: repoDir,
    maxBuffer: GIT_MAX_BUFFER,
    encoding: 'utf8',
  });
  return stdout;
}

async function tryRunGit(repoDir: string, args: string[]): Promise<string | null> {
  try {
    return await runGit(repoDir, args);
  } catch {
    return null;
  }
}

async function gitRefExists(repoDir: string, ref: string): Promise<boolean> {
  const res = await tryRunGit(repoDir, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  return res !== null;
}

async function detectDefaultBaseRef(repoDir: string, currentBranch: string): Promise<string> {
  const candidates = ['main', 'master', 'origin/main', 'origin/master'];
  for (const ref of candidates) {
    if (ref === currentBranch) continue;
    if (await gitRefExists(repoDir, ref)) {
      return ref;
    }
  }
  if (await gitRefExists(repoDir, 'HEAD~1')) {
    return 'HEAD~1';
  }
  return currentBranch || 'HEAD';
}

async function readLocalFileSafely(fullPath: string): Promise<string | null> {
  try {
    const info = await stat(fullPath);
    if (!info.isFile() || info.size > MAX_AST_FILE_BYTES) {
      return null;
    }
    return await readFile(fullPath, 'utf8');
  } catch {
    return null;
  }
}

async function loadSpecFromLocalRepo(
  repoDir: string,
  explicitSpecPath: string | undefined,
  headRefForGitShow: string | null
): Promise<{ specPath: string | null; specRaw: string | null }> {
  const candidates = explicitSpecPath
    ? [explicitSpecPath]
    : DEFAULT_SPEC_CANDIDATES;

  for (const candidate of candidates) {
    const normalized = candidate.replace(/^\.\//, '');
    if (headRefForGitShow) {
      const fromGit = await tryRunGit(repoDir, ['show', `${headRefForGitShow}:${normalized}`]);
      if (fromGit !== null && fromGit.trim().length > 0) {
        return { specPath: normalized, specRaw: fromGit };
      }
    }
    const fullPath = path.resolve(repoDir, normalized);
    const fromDisk = await readLocalFileSafely(fullPath);
    if (fromDisk !== null && fromDisk.trim().length > 0) {
      return { specPath: normalized, specRaw: fromDisk };
    }
  }

  return { specPath: null, specRaw: null };
}

export async function loadLocalGitSource(
  opts: LocalGitSourceOptions
): Promise<DiffSourcePayload> {
  const repoDir = path.resolve(opts.repoDir);

  const isGitRepo = await tryRunGit(repoDir, ['rev-parse', '--is-inside-work-tree']);
  if (!isGitRepo || isGitRepo.trim() !== 'true') {
    throw new Error(`Directory is not a git repository: ${repoDir}`);
  }

  const detectedBranch =
    (await tryRunGit(repoDir, ['rev-parse', '--abbrev-ref', 'HEAD']))?.trim() || 'HEAD';

  const statusOutput = (await tryRunGit(repoDir, ['status', '--porcelain']))?.trim() ?? '';
  const hasDirtyTracked = statusOutput
    .split('\n')
    .some((line) => line.length >= 2 && !line.startsWith('??'));

  let baseBranch = opts.baseRef?.trim() || '';
  let headBranch = opts.headRef?.trim() || '';
  let diffArgs: string[];
  let readFromWorkingTree = false;

  if (baseBranch && headBranch) {
    if (headBranch === 'WORKTREE') {
      diffArgs = ['diff', '--unified=3', '--find-renames', baseBranch];
      readFromWorkingTree = true;
    } else {
      diffArgs = ['diff', '--unified=3', '--find-renames', `${baseBranch}..${headBranch}`];
    }
  } else if (baseBranch) {
    headBranch = hasDirtyTracked ? 'WORKTREE' : detectedBranch;
    if (hasDirtyTracked) {
      diffArgs = ['diff', '--unified=3', '--find-renames', baseBranch];
      readFromWorkingTree = true;
    } else {
      diffArgs = ['diff', '--unified=3', '--find-renames', `${baseBranch}..HEAD`];
    }
  } else if (headBranch) {
    baseBranch = await detectDefaultBaseRef(repoDir, headBranch === 'WORKTREE' ? detectedBranch : headBranch);
    if (headBranch === 'WORKTREE') {
      diffArgs = ['diff', '--unified=3', '--find-renames', baseBranch];
      readFromWorkingTree = true;
    } else {
      diffArgs = ['diff', '--unified=3', '--find-renames', `${baseBranch}..${headBranch}`];
    }
  } else {
    // Auto-detect base & head
    const defaultBase = await detectDefaultBaseRef(repoDir, detectedBranch);
    if (detectedBranch === defaultBase && hasDirtyTracked) {
      baseBranch = 'HEAD';
      headBranch = 'WORKTREE';
      diffArgs = ['diff', '--unified=3', '--find-renames', 'HEAD'];
      readFromWorkingTree = true;
    } else if (hasDirtyTracked) {
      baseBranch = defaultBase;
      headBranch = 'WORKTREE';
      diffArgs = ['diff', '--unified=3', '--find-renames', baseBranch];
      readFromWorkingTree = true;
    } else {
      baseBranch = defaultBase;
      headBranch = detectedBranch;
      diffArgs = ['diff', '--unified=3', '--find-renames', `${baseBranch}..HEAD`];
    }
  }

  const diffText = await runGit(repoDir, diffArgs);

  const headRefForMeta = readFromWorkingTree ? 'HEAD' : headBranch;
  const headSha =
    (await tryRunGit(repoDir, ['rev-parse', headRefForMeta]))?.trim() ??
    (await tryRunGit(repoDir, ['rev-parse', 'HEAD']))?.trim() ??
    '0'.repeat(40);
  const author =
    (await tryRunGit(repoDir, ['log', '-1', '--format=%an', headRefForMeta]))?.trim() ||
    'local';
  const commitSubject =
    (await tryRunGit(repoDir, ['log', '-1', '--format=%s', headRefForMeta]))?.trim() ||
    `Local diff: ${baseBranch}..${headBranch}`;

  const { specPath, specRaw } = await loadSpecFromLocalRepo(
    repoDir,
    opts.specPath,
    readFromWorkingTree ? null : headRefForMeta
  );

  // Read changed file contents for AST symbol & import graph extraction
  const parsedDiff = parseUnifiedDiff(diffText);
  const fileContents: Record<string, string> = {};

  for (const file of parsedDiff.files) {
    if (file.status === 'deleted') continue;
    let content: string | null = null;
    if (readFromWorkingTree) {
      content = await readLocalFileSafely(path.resolve(repoDir, file.filePath));
    } else {
      const shown = await tryRunGit(repoDir, ['show', `${headRefForMeta}:${file.filePath}`]);
      if (shown !== null && Buffer.byteLength(shown, 'utf8') <= MAX_AST_FILE_BYTES) {
        content = shown;
      } else {
        content = await readLocalFileSafely(path.resolve(repoDir, file.filePath));
      }
    }
    if (content !== null) {
      fileContents[file.filePath] = content;
    }
  }

  return {
    mode: 'local',
    title: commitSubject,
    author,
    baseBranch,
    headBranch,
    headSha,
    diffText,
    specPath,
    specRaw,
    fileContents,
  };
}

export function parseGitHubPrUrl(url: string): ParsedGitHubPrUrl | null {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return null;

  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (host !== 'github.com' && host !== 'www.github.com') {
    return null;
  }

  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length < 4) return null;

  const [owner, repo, kind, prNumStr] = segments;
  if (!owner || !repo || kind !== 'pull' || !prNumStr) {
    return null;
  }
  if (!/^[A-Za-z0-9._-]+$/.test(owner) || !/^[A-Za-z0-9._-]+$/.test(repo)) {
    return null;
  }
  if (!/^\d+$/.test(prNumStr)) {
    return null;
  }

  const prNumber = Number.parseInt(prNumStr, 10);
  if (!Number.isSafeInteger(prNumber) || prNumber <= 0) {
    return null;
  }

  return { owner, repo, prNumber };
}

interface GitHubPrApiResponse {
  title?: string;
  html_url?: string;
  user?: { login?: string };
  base?: { ref?: string; sha?: string };
  head?: {
    ref?: string;
    sha?: string;
    repo?: { full_name?: string } | null;
  };
}

export async function loadGitHubPrSource(
  prUrl: string,
  opts?: LoadGitHubPrOptions
): Promise<DiffSourcePayload> {
  const parsed = parseGitHubPrUrl(prUrl);
  if (!parsed) {
    throw new Error(
      `Invalid GitHub Pull Request URL: "${prUrl}". Expected format: https://github.com/<owner>/<repo>/pull/<number>`
    );
  }

  const { owner, repo, prNumber } = parsed;
  const fetchFn = opts?.fetchImpl ?? globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    throw new Error('Fetch implementation is not available in this runtime.');
  }

  const token = opts?.token ?? process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN;
  const baseHeaders: Record<string, string> = {
    'User-Agent': 'SpecGate/0.1.0',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };

  // 1. Fetch PR metadata from GitHub REST API (zero OAuth for public repos)
  const apiUrl = `https://api.github.com/repos/${owner}/${repo}/pulls/${prNumber}`;
  const metaRes = await fetchFn(apiUrl, {
    headers: {
      ...baseHeaders,
      Accept: 'application/vnd.github+json',
    },
  });

  if (!metaRes.ok) {
    if (metaRes.status === 404) {
      throw new Error(
        `GitHub PR not found (${owner}/${repo}#${prNumber}). If this is a private repository, set GITHUB_TOKEN.`
      );
    }
    if (metaRes.status === 403 || metaRes.status === 429) {
      throw new Error(
        `GitHub API rate limit or permission error (HTTP ${metaRes.status}) fetching ${owner}/${repo}#${prNumber}. Set GITHUB_TOKEN for higher rate limits.`
      );
    }
    throw new Error(
      `Failed to fetch GitHub PR metadata for ${owner}/${repo}#${prNumber}: HTTP ${metaRes.status} ${metaRes.statusText}`
    );
  }

  const meta = (await metaRes.json()) as GitHubPrApiResponse;
  const title = meta.title?.trim() || `${owner}/${repo}#${prNumber}`;
  const author = meta.user?.login?.trim() || 'github-user';
  const baseBranch = meta.base?.ref?.trim() || 'main';
  const headBranch = meta.head?.ref?.trim() || `pr-${prNumber}`;
  const headSha = meta.head?.sha?.trim();
  const canonicalPrUrl =
    meta.html_url?.trim() || `https://github.com/${owner}/${repo}/pull/${prNumber}`;

  // 2. Fetch raw unified diff (try GitHub API diff media type, fallback to public .diff URL)
  let diffText: string | null = null;
  const apiDiffRes = await fetchFn(apiUrl, {
    headers: {
      ...baseHeaders,
      Accept: 'application/vnd.github.v3.diff',
    },
  });

  if (apiDiffRes.ok) {
    diffText = await apiDiffRes.text();
  } else {
    const publicDiffUrl = `https://github.com/${owner}/${repo}/pull/${prNumber}.diff`;
    const fallbackDiffRes = await fetchFn(publicDiffUrl, {
      headers: {
        'User-Agent': 'SpecGate/0.1.0',
      },
    });
    if (fallbackDiffRes.ok) {
      diffText = await fallbackDiffRes.text();
    } else {
      throw new Error(
        `Failed to fetch unified diff for ${owner}/${repo}#${prNumber}: API HTTP ${apiDiffRes.status}, fallback HTTP ${fallbackDiffRes.status}`
      );
    }
  }

  // 3. Best-effort SPEC.md fetch from head ref, falling back to base ref
  const headRepoFull = meta.head?.repo?.full_name || `${owner}/${repo}`;
  const headRefTarget = headSha || headBranch;
  const specCandidates = opts?.specPaths ?? ['SPEC.md', 'docs/SPEC.md'];

  let specPath: string | null = null;
  let specRaw: string | null = null;

  const rawTargets: Array<{ repoFull: string; ref: string }> = [
    { repoFull: headRepoFull, ref: headRefTarget },
    { repoFull: `${owner}/${repo}`, ref: baseBranch },
  ];

  outer: for (const candidate of specCandidates) {
    for (const target of rawTargets) {
      const rawUrl = `https://raw.githubusercontent.com/${target.repoFull}/${encodeURIComponent(
        target.ref
      )}/${candidate}`;
      try {
        const res = await fetchFn(rawUrl, { headers: baseHeaders });
        if (res.ok) {
          const text = await res.text();
          if (text.trim().length > 0) {
            specPath = candidate;
            specRaw = text;
            break outer;
          }
        }
      } catch {
        // Ignore network/missing-file failures on best-effort SPEC.md lookup
      }
    }
  }

  return {
    mode: 'github-pr',
    title,
    author,
    baseBranch,
    headBranch,
    ...(headSha ? { headSha } : {}),
    prNumber,
    prUrl: canonicalPrUrl,
    diffText,
    specPath,
    specRaw,
    fileContents: {},
  };
}
