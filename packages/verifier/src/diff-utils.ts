import type { DiffHunk, DiffLine } from '@specgate/core';

const TEST_DIR_PATTERN = /(^|\/)(__tests__|tests?|spec|specs|e2e)\//i;
const TEST_FILE_PATTERN =
  /(^|\/)([^/]+\.(test|spec)\.[cm]?[jt]sx?|test_[^/]+\.py|[^/]+_test\.py|conftest\.py|[^/]+_test\.go|[^/]+_test\.rs)$/i;
const FIXTURE_PATH_PATTERN =
  /(\.snap$|\.golden(\.[a-z0-9]+)?$|(^|\/)(__snapshots__|snapshots|fixtures|__fixtures__|testdata|golden)\/|(^|\/)golden[_-])/i;
const SPEC_FILE_PATTERN = /(^|\/)(spec\.md|specification\.md|\.specgate\/.+)$/i;

export function normalizePosixPath(filePath: string): string {
  return filePath
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/\/+/g, '/')
    .replace(/\/$/, '');
}

export function isTestFilePath(filePath: string): boolean {
  const norm = normalizePosixPath(filePath);
  if (/(^|\/)(node_modules|\.git|dist|build|\.next)\//.test(norm)) {
    return false;
  }
  return TEST_DIR_PATTERN.test(norm) || TEST_FILE_PATTERN.test(norm);
}

export function isFixtureOrSnapshotPath(filePath: string): boolean {
  const norm = normalizePosixPath(filePath);
  if (/(^|\/)(node_modules|\.git|dist|build|\.next)\//.test(norm)) {
    return false;
  }
  return FIXTURE_PATH_PATTERN.test(norm);
}

export function isSpecFilePath(filePath: string): boolean {
  const norm = normalizePosixPath(filePath);
  if (/(^|\/)(node_modules|\.git)\//.test(norm)) {
    return false;
  }
  return SPEC_FILE_PATTERN.test(norm);
}

export function isProtectedPath(filePath: string, customGlobs?: string[]): boolean {
  const norm = normalizePosixPath(filePath);
  if (/(^|\/)(node_modules|\.git)\//.test(norm)) {
    return false;
  }
  if (customGlobs && customGlobs.length > 0) {
    return customGlobs.some((glob) => matchSimpleGlob(norm, glob));
  }
  return isTestFilePath(norm) || isFixtureOrSnapshotPath(norm) || isSpecFilePath(norm);
}

/**
 * Deterministic zero-dependency glob matcher supporting `*`, `**`, and `?`.
 */
export function matchSimpleGlob(filePath: string, globPattern: string): boolean {
  const normPath = normalizePosixPath(filePath);
  const normGlob = normalizePosixPath(globPattern);

  let regexStr = '^';
  let i = 0;
  while (i < normGlob.length) {
    const ch = normGlob[i];
    if (ch === '*') {
      if (normGlob[i + 1] === '*') {
        if (normGlob[i + 2] === '/') {
          regexStr += '(?:.*/)?';
          i += 3;
          continue;
        }
        regexStr += '.*';
        i += 2;
        continue;
      }
      regexStr += '[^/]*';
      i += 1;
      continue;
    }
    if (ch === '?') {
      regexStr += '[^/]';
      i += 1;
      continue;
    }
    if (ch !== undefined && /[.+^${}()|[\]\\]/.test(ch)) {
      regexStr += `\\${ch}`;
    } else {
      regexStr += ch ?? '';
    }
    i += 1;
  }
  regexStr += '$';
  return new RegExp(regexStr, 'i').test(normPath);
}

export function detectLanguageFromPath(filePath: string): string {
  const lower = normalizePosixPath(filePath).toLowerCase();
  if (lower.endsWith('.tsx')) return 'tsx';
  if (lower.endsWith('.ts') || lower.endsWith('.mts') || lower.endsWith('.cts')) {
    return 'typescript';
  }
  if (lower.endsWith('.jsx')) return 'jsx';
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) {
    return 'javascript';
  }
  if (lower.endsWith('.py')) return 'python';
  if (lower.endsWith('.sql')) return 'sql';
  if (lower.endsWith('.go')) return 'go';
  if (lower.endsWith('.rs')) return 'rust';
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return 'markdown';
  if (lower.endsWith('.yml') || lower.endsWith('.yaml')) return 'yaml';
  if (lower.endsWith('.snap')) return 'snapshot';
  return 'text';
}

function unquoteGitPath(raw: string): string {
  const trimmed = raw.trim();
  if (!(trimmed.startsWith('"') && trimmed.endsWith('"'))) {
    return trimmed;
  }

  const inner = trimmed.slice(1, -1);
  const bytes: number[] = [];
  let i = 0;

  while (i < inner.length) {
    const ch = inner[i]!;
    if (ch === '\\' && i + 1 < inner.length) {
      const octCandidate = inner.slice(i + 1, i + 4);
      if (/^[0-7]{3}$/.test(octCandidate)) {
        bytes.push(Number.parseInt(octCandidate, 8));
        i += 4;
        continue;
      }

      const next = inner[i + 1]!;
      switch (next) {
        case '"':
          bytes.push(0x22);
          break;
        case '\\':
          bytes.push(0x5c);
          break;
        case 'a':
          bytes.push(0x07);
          break;
        case 'b':
          bytes.push(0x08);
          break;
        case 't':
          bytes.push(0x09);
          break;
        case 'n':
          bytes.push(0x0a);
          break;
        case 'v':
          bytes.push(0x0b);
          break;
        case 'f':
          bytes.push(0x0c);
          break;
        case 'r':
          bytes.push(0x0d);
          break;
        default:
          bytes.push(...Buffer.from(next, 'utf8'));
          break;
      }
      i += 2;
      continue;
    }

    bytes.push(...Buffer.from(ch, 'utf8'));
    i += 1;
  }

  return Buffer.from(bytes).toString('utf8');
}

function stripDiffPrefix(rawPath: string): string {
  const unquoted = unquoteGitPath(rawPath);
  if (unquoted === '/dev/null') return unquoted;
  if (unquoted.startsWith('a/') || unquoted.startsWith('b/')) {
    return unquoted.slice(2);
  }
  return unquoted;
}

/**
 * Lightweight, fault-tolerant unified diff parser used internally by `@specgate/verifier`
 * so `verifyRepository` works standalone without depending on `@specgate/slicer`.
 */
export function parseUnifiedDiffToHunks(diffText: string): DiffHunk[] {
  if (!diffText.trim()) return [];

  const hunks: DiffHunk[] = [];
  const rawLines = diffText.split(/\r?\n/);

  let currentOldPath: string | undefined;
  let currentNewPath: string | undefined;
  let hunkIndex = 0;

  let activeHunk: {
    filePath: string;
    oldFilePath?: string;
    header: string;
    oldStart: number;
    oldLines: number;
    newStart: number;
    newLines: number;
    oldCursor: number;
    newCursor: number;
    additions: number;
    deletions: number;
    lines: DiffLine[];
  } | null = null;

  const flushHunk = () => {
    if (!activeHunk) return;
    hunkIndex += 1;
    const filePath = normalizePosixPath(activeHunk.filePath);
    hunks.push({
      id: `hunk-${hunkIndex}-${filePath.replace(/[^a-zA-Z0-9_-]+/g, '_')}-${activeHunk.newStart}`,
      filePath,
      oldFilePath:
        activeHunk.oldFilePath && activeHunk.oldFilePath !== filePath
          ? normalizePosixPath(activeHunk.oldFilePath)
          : undefined,
      language: detectLanguageFromPath(filePath),
      header: activeHunk.header,
      oldStart: activeHunk.oldStart,
      oldLines: activeHunk.oldLines,
      newStart: activeHunk.newStart,
      newLines: activeHunk.newLines,
      additions: activeHunk.additions,
      deletions: activeHunk.deletions,
      symbols: [],
      lines: activeHunk.lines,
      isTestFile: isTestFilePath(filePath),
      isSpecFile: isSpecFilePath(filePath),
    });
    activeHunk = null;
  };

  for (const rawLine of rawLines) {
    if (rawLine.startsWith('diff --git ')) {
      flushHunk();
      const rest = rawLine.slice('diff --git '.length);
      const match = rest.match(/^(".*?"|\S+)\s+(".*?"|\S+)$/);
      if (match && match[1] && match[2]) {
        currentOldPath = stripDiffPrefix(match[1]);
        currentNewPath = stripDiffPrefix(match[2]);
      } else {
        currentOldPath = undefined;
        currentNewPath = undefined;
      }
      continue;
    }

    if (rawLine.startsWith('--- ')) {
      const candidate = stripDiffPrefix(rawLine.slice(4));
      if (candidate !== '/dev/null') {
        currentOldPath = candidate;
      }
      continue;
    }

    if (rawLine.startsWith('+++ ')) {
      const candidate = stripDiffPrefix(rawLine.slice(4));
      if (candidate !== '/dev/null') {
        currentNewPath = candidate;
      }
      continue;
    }

    if (rawLine.startsWith('rename from ')) {
      currentOldPath = unquoteGitPath(rawLine.slice('rename from '.length));
      continue;
    }

    if (rawLine.startsWith('rename to ')) {
      currentNewPath = unquoteGitPath(rawLine.slice('rename to '.length));
      continue;
    }

    const hunkHeader = rawLine.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/);
    if (hunkHeader) {
      flushHunk();
      const oldStart = Number.parseInt(hunkHeader[1] ?? '0', 10);
      const oldLines = hunkHeader[2] !== undefined ? Number.parseInt(hunkHeader[2], 10) : 1;
      const newStart = Number.parseInt(hunkHeader[3] ?? '0', 10);
      const newLines = hunkHeader[4] !== undefined ? Number.parseInt(hunkHeader[4], 10) : 1;
      const targetPath = currentNewPath ?? currentOldPath ?? 'unknown';
      activeHunk = {
        filePath: targetPath,
        oldFilePath: currentOldPath,
        header: rawLine,
        oldStart,
        oldLines,
        newStart,
        newLines,
        oldCursor: oldStart,
        newCursor: newStart,
        additions: 0,
        deletions: 0,
        lines: [],
      };
      continue;
    }

    if (!activeHunk) continue;

    if (rawLine.startsWith('\\ No newline at end of file')) {
      continue;
    }

    if (rawLine.startsWith('+')) {
      activeHunk.lines.push({
        type: 'add',
        content: rawLine.slice(1),
        oldLine: null,
        newLine: activeHunk.newCursor,
      });
      activeHunk.newCursor += 1;
      activeHunk.additions += 1;
    } else if (rawLine.startsWith('-')) {
      activeHunk.lines.push({
        type: 'del',
        content: rawLine.slice(1),
        oldLine: activeHunk.oldCursor,
        newLine: null,
      });
      activeHunk.oldCursor += 1;
      activeHunk.deletions += 1;
    } else if (rawLine.startsWith(' ')) {
      activeHunk.lines.push({
        type: 'context',
        content: rawLine.slice(1),
        oldLine: activeHunk.oldCursor,
        newLine: activeHunk.newCursor,
      });
      activeHunk.oldCursor += 1;
      activeHunk.newCursor += 1;
    }
  }

  flushHunk();
  return hunks;
}
