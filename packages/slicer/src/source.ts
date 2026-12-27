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
  repoFullName?: string;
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
  timeoutMs?: number;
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

  const [owner, repo, kind, rawPrNumStr] = segments;
  if (!owner || !repo || kind !== 'pull' || !rawPrNumStr) {
    return null;
  }
  if (!/^[A-Za-z0-9._-]+$/.test(owner) || !/^[A-Za-z0-9._-]+$/.test(repo)) {
    return null;
  }
  const prNumStr = rawPrNumStr.replace(/\.(?:diff|patch)$/i, '');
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
  base?: {
    ref?: string;
    sha?: string;
    repo?: { full_name?: string } | null;
  };
  head?: {
    ref?: string;
    sha?: string;
    repo?: { full_name?: string } | null;
  };
}

const DEFAULT_GITHUB_TIMEOUT_MS = 20_000;

async function fetchWithTimeout(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchFn(url, {
      ...init,
      redirect: 'follow',
      signal: controller.signal,
    });
  } catch (error) {
    if ((error as Error).name === 'AbortError') {
      throw new Error(`GitHub request timed out after ${timeoutMs}ms fetching ${url}`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function isValidUnifiedDiffResponse(res: Response, text: string): boolean {
  if (!res.ok) return false;
  const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
  if (contentType.includes('text/html') || contentType.includes('application/xhtml+xml')) {
    return false;
  }
  const trimmed = text.trimStart();
  if (/^<!doctype\s+html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed)) {
    return false;
  }
  if (trimmed.length === 0) return true;
  return (
    trimmed.includes('diff --git ') ||
    (trimmed.includes('--- ') && trimmed.includes('+++ '))
  );
}

function buildRateLimitErrorMessage(
  owner: string,
  repo: string,
  prNumber: number,
  res: Response,
  rawBody: string
): string {
  const remaining = res.headers.get('x-ratelimit-remaining');
  const resetRaw = res.headers.get('x-ratelimit-reset');
  const retryAfter = res.headers.get('retry-after');

  let detail = '';
  if (rawBody.trim().startsWith('{')) {
    try {
      const parsedBody = JSON.parse(rawBody) as { message?: unknown };
      if (typeof parsedBody.message === 'string' && parsedBody.message.trim()) {
        detail = ` (${parsedBody.message.trim()})`;
      }
    } catch {
      // ignore non-JSON body
    }
  }

  let resetHint = '';
  if (resetRaw && /^\d+$/.test(resetRaw.trim())) {
    const resetMs = Number.parseInt(resetRaw.trim(), 10) * 1000;
    if (Number.isFinite(resetMs) && resetMs > 0) {
      resetHint = ` Rate limit resets at ${new Date(resetMs).toISOString()}.`;
    }
  } else if (retryAfter && retryAfter.trim()) {
    resetHint = ` Retry after ${retryAfter.trim()}s.`;
  }

  const remainingNote = remaining === '0' ? ' (0 remaining)' : '';
  return `GitHub API rate limit or permission error (HTTP ${res.status}${remainingNote})${detail} fetching ${owner}/${repo}#${prNumber}.${resetHint} Set GITHUB_TOKEN (or GH_TOKEN) for authenticated 5,000 req/hr limits.`;
}

async function fetchPublicDiffFallback(
  fetchFn: typeof fetch,
  diffUrl: string,
  timeoutMs: number
): Promise<{ ok: true; text: string } | { ok: false; status: number }> {
  try {
    const res = await fetchWithTimeout(
      fetchFn,
      diffUrl,
      {
        headers: {
          'User-Agent': 'SpecGate/0.1.0',
          Accept: 'text/plain, */*',
        },
      },
      timeoutMs
    );
    const text = await res.text();
    if (isValidUnifiedDiffResponse(res, text)) {
      return { ok: true, text };
    }
    return { ok: false, status: res.ok ? 422 : res.status };
  } catch {
    return { ok: false, status: 0 };
  }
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

  const timeoutMs = opts?.timeoutMs ?? DEFAULT_GITHUB_TIMEOUT_MS;
  const token = opts?.token ?? process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN;
  const baseHeaders: Record<string, string> = {
    'User-Agent': 'SpecGate/0.1.0',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };

  // 1. Fetch PR metadata from GitHub REST API (zero OAuth for public repos)
  const apiUrl = `https://api.github.com/repos/${owner}/${repo}/pulls/${prNumber}`;
  const metaRes = await fetchWithTimeout(
    fetchFn,
    apiUrl,
    {
      headers: {
        ...baseHeaders,
        Accept: 'application/vnd.github+json',
      },
    },
    timeoutMs
  );

  let title = `${owner}/${repo}#${prNumber}`;
  let author = 'github-user';
  let baseBranch = 'main';
  let headBranch = `pr-${prNumber}`;
  let headSha: string | undefined;
  let canonicalRepoFull = `${owner}/${repo}`;
  let headRepoFull = `${owner}/${repo}`;
  let canonicalPrUrl = `https://github.com/${owner}/${repo}/pull/${prNumber}`;
  let diffText: string | null = null;
  let degradedFromRateLimit = false;

  if (!metaRes.ok) {
    if (metaRes.status === 404) {
      throw new Error(
        `GitHub PR not found (${owner}/${repo}#${prNumber}). If this is a private repository, set GITHUB_TOKEN.`
      );
    }
    if (metaRes.status === 401) {
      throw new Error(
        `GitHub authentication failed (HTTP 401) fetching ${owner}/${repo}#${prNumber}. Verify or unset GITHUB_TOKEN / GH_TOKEN.`
      );
    }
    if (metaRes.status === 403 || metaRes.status === 429) {
      const errBody = await metaRes.text().catch(() => '');
      // Public .diff URLs bypass the 60 req/hr unauthenticated REST API quota and follow repo redirects.
      const fallback = await fetchPublicDiffFallback(
        fetchFn,
        `https://github.com/${owner}/${repo}/pull/${prNumber}.diff`,
        timeoutMs
      );
      if (fallback.ok) {
        diffText = fallback.text;
        degradedFromRateLimit = true;
      } else {
        throw new Error(
          buildRateLimitErrorMessage(owner, repo, prNumber, metaRes, errBody)
        );
      }
    } else {
      throw new Error(
        `Failed to fetch GitHub PR metadata for ${owner}/${repo}#${prNumber}: HTTP ${metaRes.status} ${metaRes.statusText}`
      );
    }
  } else {
    const meta = (await metaRes.json()) as GitHubPrApiResponse;
    title = meta.title?.trim() || title;
    author = meta.user?.login?.trim() || author;
    baseBranch = meta.base?.ref?.trim() || baseBranch;
    headBranch = meta.head?.ref?.trim() || headBranch;
    headSha = meta.head?.sha?.trim() || undefined;
    canonicalRepoFull = meta.base?.repo?.full_name?.trim() || canonicalRepoFull;
    headRepoFull = meta.head?.repo?.full_name?.trim() || canonicalRepoFull;
    canonicalPrUrl =
      meta.html_url?.trim() ||
      `https://github.com/${canonicalRepoFull}/pull/${prNumber}`;
  }

  // 2. Fetch raw unified diff (try GitHub API diff media type, fallback to public .diff URL)
  if (diffText === null) {
    let apiDiffStatus = 0;
    try {
      const apiDiffRes = await fetchWithTimeout(
        fetchFn,
        apiUrl,
        {
          headers: {
            ...baseHeaders,
            Accept: 'application/vnd.github.v3.diff',
          },
        },
        timeoutMs
      );
      apiDiffStatus = apiDiffRes.status;
      if (apiDiffRes.ok) {
        const candidateDiff = await apiDiffRes.text();
        if (isValidUnifiedDiffResponse(apiDiffRes, candidateDiff)) {
          diffText = candidateDiff;
        }
      }
    } catch {
      apiDiffStatus = 0;
    }

    if (diffText === null) {
      const publicDiffUrl = `${canonicalPrUrl.replace(/\/+$/, '')}.diff`;
      const fallback = await fetchPublicDiffFallback(fetchFn, publicDiffUrl, timeoutMs);
      if (fallback.ok) {
        diffText = fallback.text;
      } else {
        if (apiDiffStatus === 403 || apiDiffStatus === 429) {
          throw new Error(
            `GitHub API rate limit or permission error (HTTP ${apiDiffStatus}) fetching diff for ${canonicalRepoFull}#${prNumber} (fallback HTTP ${fallback.status}). Set GITHUB_TOKEN for higher rate limits.`
          );
        }
        throw new Error(
          `Failed to fetch unified diff for ${canonicalRepoFull}#${prNumber}: API HTTP ${apiDiffStatus}, fallback HTTP ${fallback.status}`
        );
      }
    }
  }

  // 3. Best-effort SPEC.md fetch from head ref, falling back to base ref
  const headRefTarget = headSha || headBranch;
  const specCandidates = opts?.specPaths ?? ['SPEC.md', 'docs/SPEC.md'];

  let specPath: string | null = null;
  let specRaw: string | null = null;

  const rawTargets: Array<{ repoFull: string; ref: string }> = degradedFromRateLimit
    ? [
        { repoFull: canonicalRepoFull, ref: 'main' },
        { repoFull: canonicalRepoFull, ref: 'master' },
      ]
    : [
        { repoFull: headRepoFull, ref: headRefTarget },
        { repoFull: canonicalRepoFull, ref: baseBranch },
      ];

  outer: for (const candidate of specCandidates) {
    for (const target of rawTargets) {
      const rawUrl = `https://raw.githubusercontent.com/${target.repoFull}/${encodeURIComponent(
        target.ref
      )}/${candidate}`;
      try {
        const res = await fetchWithTimeout(
          fetchFn,
          rawUrl,
          { headers: baseHeaders },
          Math.min(timeoutMs, 10_000)
        );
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
    repoFullName: canonicalRepoFull,
    prNumber,
    prUrl: canonicalPrUrl,
    diffText,
    specPath,
    specRaw,
    fileContents: {},
  };
}
