import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import {
  loadGitHubPrSource,
  loadLocalGitSource,
  parseGitHubPrUrl,
} from '../src/source.js';

const execFileAsync = promisify(execFile);

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

async function git(cwd: string, args: string[]): Promise<void> {
  await execFileAsync('git', args, {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'SpecGate Tester',
      GIT_AUTHOR_EMAIL: 'tester@specgate.dev',
      GIT_COMMITTER_NAME: 'SpecGate Tester',
      GIT_COMMITTER_EMAIL: 'tester@specgate.dev',
    },
  });
}

describe('loadLocalGitSource', () => {
  it('loads branch diff, SPEC.md, metadata, and changed file contents from a real git repo', async () => {
    const repoDir = await mkdtemp(path.join(os.tmpdir(), 'specgate-slicer-git-'));
    tempDirs.push(repoDir);

    await git(repoDir, ['init', '-b', 'main']);
    await mkdir(path.join(repoDir, 'src'), { recursive: true });
    await writeFile(
      path.join(repoDir, 'SPEC.md'),
      '# Demo\n\n### CORE-01: Calculator (MUST)\nAdd two integers.\n',
      'utf8'
    );
    await writeFile(
      path.join(repoDir, 'src/calc.ts'),
      'export function add(a: number, b: number) {\n  return a + b;\n}\n',
      'utf8'
    );
    await git(repoDir, ['add', '.']);
    await git(repoDir, ['commit', '-m', 'chore: initial commit']);

    await git(repoDir, ['checkout', '-b', 'feat/multiply']);
    await writeFile(
      path.join(repoDir, 'src/calc.ts'),
      'export function add(a: number, b: number) {\n  return a + b;\n}\n\nexport function multiply(a: number, b: number) {\n  return a * b;\n}\n',
      'utf8'
    );
    await git(repoDir, ['add', '.']);
    await git(repoDir, ['commit', '-m', 'feat: add multiply helper']);

    const payload = await loadLocalGitSource({ repoDir });

    expect(payload.mode).toBe('local');
    expect(payload.baseBranch).toBe('main');
    expect(payload.headBranch).toBe('feat/multiply');
    expect(payload.author).toBe('SpecGate Tester');
    expect(payload.title).toBe('feat: add multiply helper');
    expect(payload.specPath).toBe('SPEC.md');
    expect(payload.specRaw).toContain('CORE-01');
    expect(payload.diffText).toContain('+export function multiply');
    expect(payload.fileContents['src/calc.ts']).toContain('export function multiply');

    // Also test uncommitted working-tree diff detection
    await writeFile(
      path.join(repoDir, 'src/calc.ts'),
      'export function add(a: number, b: number) {\n  return a + b;\n}\n\nexport function multiply(a: number, b: number) {\n  return a * b;\n}\n\nexport function subtract(a: number, b: number) {\n  return a - b;\n}\n',
      'utf8'
    );
    const dirtyPayload = await loadLocalGitSource({
      repoDir,
      baseRef: 'main',
      headRef: 'WORKTREE',
    });
    expect(dirtyPayload.headBranch).toBe('WORKTREE');
    expect(dirtyPayload.diffText).toContain('+export function subtract');
    expect(dirtyPayload.fileContents['src/calc.ts']).toContain('export function subtract');
  });

  it('throws a clean error for non-git directories', async () => {
    const nonGitDir = await mkdtemp(path.join(os.tmpdir(), 'specgate-non-git-'));
    tempDirs.push(nonGitDir);

    await expect(loadLocalGitSource({ repoDir: nonGitDir })).rejects.toThrow(
      /not a git repository/i
    );
  });
});

describe('parseGitHubPrUrl & loadGitHubPrSource', () => {
  it('parses valid GitHub PR URLs and rejects invalid ones', () => {
    expect(parseGitHubPrUrl('https://github.com/vercel/next.js/pull/12345')).toEqual({
      owner: 'vercel',
      repo: 'next.js',
      prNumber: 12345,
    });
    expect(parseGitHubPrUrl('https://github.com/acme/spec_gate/pull/42/files?w=1#diff')).toEqual({
      owner: 'acme',
      repo: 'spec_gate',
      prNumber: 42,
    });
    expect(parseGitHubPrUrl('github.com/org/repo/pull/7')).toEqual({
      owner: 'org',
      repo: 'repo',
      prNumber: 7,
    });
    expect(parseGitHubPrUrl('https://github.com/octocat/Hello-World/pull/1.diff')).toEqual({
      owner: 'octocat',
      repo: 'Hello-World',
      prNumber: 1,
    });
    expect(parseGitHubPrUrl('https://github.com/octocat/Hello-World/pull/1.patch')).toEqual({
      owner: 'octocat',
      repo: 'Hello-World',
      prNumber: 1,
    });

    expect(parseGitHubPrUrl('https://github.com/org/repo/issues/12')).toBeNull();
    expect(parseGitHubPrUrl('https://gitlab.com/org/repo/pull/12')).toBeNull();
    expect(parseGitHubPrUrl('https://github.com/org/repo/pull/0')).toBeNull();
    expect(parseGitHubPrUrl('https://github.com/org/repo/pull/abc')).toBeNull();
    expect(parseGitHubPrUrl('')).toBeNull();
  });

  it('fetches PR metadata, diff, and SPEC.md with zero OAuth and supports token + .diff fallback', async () => {
    const seenHeaders: Array<{ url: string; accept?: string; auth?: string }> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      seenHeaders.push({
        url,
        accept: headers.get('accept') ?? undefined,
        auth: headers.get('authorization') ?? undefined,
      });

      if (
        url === 'https://api.github.com/repos/acme/billing/pulls/482' &&
        headers.get('accept') === 'application/vnd.github+json'
      ) {
        return new Response(
          JSON.stringify({
            title: 'feat(billing): usage ledger',
            html_url: 'https://github.com/acme/billing/pull/482',
            user: { login: 'dev-bot' },
            base: { ref: 'main', sha: '1111111' },
            head: {
              ref: 'feat/billing',
              sha: 'abcdef123456',
              repo: { full_name: 'acme/billing' },
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (
        url === 'https://api.github.com/repos/acme/billing/pulls/482' &&
        headers.get('accept') === 'application/vnd.github.v3.diff'
      ) {
        // Simulate API diff rejection to exercise public .diff fallback!
        return new Response('Too Large', { status: 406 });
      }

      if (url === 'https://github.com/acme/billing/pull/482.diff') {
        return new Response(
          'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new\n',
          { status: 200 }
        );
      }

      if (url.includes('raw.githubusercontent.com/acme/billing/abcdef123456/SPEC.md')) {
        return new Response('Not Found', { status: 404 });
      }

      if (url.includes('raw.githubusercontent.com/acme/billing/main/SPEC.md')) {
        return new Response('# Billing\n### BILL-01: Ledger (MUST)\nKeep ledger exact.\n', {
          status: 200,
        });
      }

      return new Response('Not Found', { status: 404 });
    };

    const payload = await loadGitHubPrSource('https://github.com/acme/billing/pull/482', {
      token: 'ghp_test_token',
      fetchImpl: mockFetch,
    });

    expect(payload.mode).toBe('github-pr');
    expect(payload.prNumber).toBe(482);
    expect(payload.title).toBe('feat(billing): usage ledger');
    expect(payload.author).toBe('dev-bot');
    expect(payload.baseBranch).toBe('main');
    expect(payload.headBranch).toBe('feat/billing');
    expect(payload.diffText).toContain('+new');
    expect(payload.specPath).toBe('SPEC.md');
    expect(payload.specRaw).toContain('BILL-01');
    expect(seenHeaders[0]?.auth).toBe('Bearer ghp_test_token');
  });

  it('surfaces crisp errors on invalid URLs, 404 PRs, and 403 rate limits', async () => {
    await expect(
      loadGitHubPrSource('https://example.com/not-a-pr')
    ).rejects.toThrow(/Invalid GitHub Pull Request URL/i);

    const fetch404: typeof fetch = async () => new Response('Not Found', { status: 404 });
    await expect(
      loadGitHubPrSource('https://github.com/acme/private/pull/9', { fetchImpl: fetch404 })
    ).rejects.toThrow(/not found.*GITHUB_TOKEN/i);

    const fetch403: typeof fetch = async () => new Response('Rate limited', { status: 403 });
    await expect(
      loadGitHubPrSource('https://github.com/acme/public/pull/9', { fetchImpl: fetch403 })
    ).rejects.toThrow(/rate limit.*GITHUB_TOKEN/i);

    const fetch401: typeof fetch = async () => new Response('Bad credentials', { status: 401 });
    await expect(
      loadGitHubPrSource('https://github.com/acme/public/pull/9', { fetchImpl: fetch401 })
    ).rejects.toThrow(/authentication failed.*401.*GITHUB_TOKEN/i);
  });

  it('gracefully falls back to public .diff when GitHub REST API is rate-limited, rejects HTML login pages, and resolves transferred repo names', async () => {
    // 1. REST API returns 403 rate limit, public .diff succeeds
    const rateLimitedWithDiffFallback: typeof fetch = async (input) => {
      const url = String(input);
      if (url.startsWith('https://api.github.com/')) {
        return new Response(JSON.stringify({ message: 'API rate limit exceeded' }), {
          status: 403,
          headers: {
            'x-ratelimit-remaining': '0',
            'x-ratelimit-reset': '1800000000',
          },
        });
      }
      if (url === 'https://github.com/acme/public/pull/77.diff') {
        return new Response(
          'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new\n',
          { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' } }
        );
      }
      return new Response('Not Found', { status: 404 });
    };

    const degraded = await loadGitHubPrSource('https://github.com/acme/public/pull/77', {
      fetchImpl: rateLimitedWithDiffFallback,
    });
    expect(degraded.mode).toBe('github-pr');
    expect(degraded.diffText).toContain('+new');
    expect(degraded.repoFullName).toBe('acme/public');

    // 2. REST API returns 403 rate limit and .diff redirects to an HTML login page -> must reject HTML and surface reset timestamp
    const rateLimitedHtmlLogin: typeof fetch = async (input) => {
      const url = String(input);
      if (url.startsWith('https://api.github.com/')) {
        return new Response(JSON.stringify({ message: 'API rate limit exceeded' }), {
          status: 403,
          headers: {
            'x-ratelimit-remaining': '0',
            'x-ratelimit-reset': '1800000000',
          },
        });
      }
      return new Response('<!DOCTYPE html><html><body>Sign in to GitHub</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    };

    await expect(
      loadGitHubPrSource('https://github.com/acme/private/pull/77', {
        fetchImpl: rateLimitedHtmlLogin,
      })
    ).rejects.toThrow(/rate limit.*2027-01-15T08:00:00\.000Z.*GITHUB_TOKEN/i);

    // 3. Transferred/redirected repo resolves canonical base.repo.full_name and canonical html_url
    const redirectedRepoFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      if (
        url === 'https://api.github.com/repos/facebook/jest/pulls/1' &&
        headers.get('accept') === 'application/vnd.github+json'
      ) {
        return new Response(
          JSON.stringify({
            title: 'Set rootDir',
            html_url: 'https://github.com/jestjs/jest/pull/1',
            user: { login: 'sophiebits' },
            base: { ref: 'main', sha: '111', repo: { full_name: 'jestjs/jest' } },
            head: { ref: 'rootdir', sha: '222', repo: { full_name: 'jestjs/jest' } },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (
        url === 'https://api.github.com/repos/facebook/jest/pulls/1' &&
        headers.get('accept') === 'application/vnd.github.v3.diff'
      ) {
        return new Response('Too Large', { status: 406 });
      }
      if (url === 'https://github.com/jestjs/jest/pull/1.diff') {
        return new Response(
          'diff --git a/package.json b/package.json\n--- a/package.json\n+++ b/package.json\n@@ -1 +1 @@\n-old\n+new\n',
          { status: 200, headers: { 'content-type': 'text/plain' } }
        );
      }
      return new Response('Not Found', { status: 404 });
    };

    const redirected = await loadGitHubPrSource('https://github.com/facebook/jest/pull/1', {
      fetchImpl: redirectedRepoFetch,
    });
    expect(redirected.repoFullName).toBe('jestjs/jest');
    expect(redirected.prUrl).toBe('https://github.com/jestjs/jest/pull/1');
    expect(redirected.diffText).toContain('+new');
  });
});
