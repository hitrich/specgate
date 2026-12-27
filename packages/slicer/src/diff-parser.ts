import {
  DiffHunkSchema,
  FlatFileSchema,
  type DiffHunk,
  type DiffLine,
  type FlatFile,
  type FlatFileStatus,
} from '@specgate/core';

export interface ParsedDiffStats {
  filesChanged: number;
  additions: number;
  deletions: number;
  totalHunks: number;
}

export interface ParsedDiff {
  files: FlatFile[];
  hunks: DiffHunk[];
  stats: ParsedDiffStats;
}

const EXTENSION_LANGUAGE_MAP: Record<string, string> = {
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'tsx',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'jsx',
  py: 'python',
  pyi: 'python',
  sql: 'sql',
  go: 'go',
  rs: 'rust',
  md: 'markdown',
  mdx: 'markdown',
  json: 'json',
  jsonc: 'json',
  yml: 'yaml',
  yaml: 'yaml',
  toml: 'toml',
  css: 'css',
  scss: 'scss',
  sass: 'scss',
  less: 'css',
  html: 'html',
  htm: 'html',
  xml: 'xml',
  svg: 'xml',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  java: 'java',
  kt: 'kotlin',
  kts: 'kotlin',
  rb: 'ruby',
  php: 'php',
  cs: 'csharp',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  swift: 'swift',
  prisma: 'prisma',
  graphql: 'graphql',
  gql: 'graphql',
  proto: 'protobuf',
};

const TEST_DIR_RE =
  /(?:^|\/)(?:tests?|__tests__|__mocks__|__snapshots__|fixtures|e2e|cypress|playwright)\//i;
const TEST_FILE_RE =
  /(?:^|\/)(?:test_[^/]+\.py|conftest\.py|[^/]+_test\.(?:py|go|rs|ts|tsx|js|jsx)|[^/]+\.(?:test|spec|e2e)\.[^/]+|[^/]+\.snap)$/i;

const SPEC_FILE_RE =
  /(?:^|\/)(?:SPEC(?:[._-][^/]*)?\.mdx?|requirements\.mdx?|(?:specs?|rfcs?|adrs?)\/[^/]+\.mdx?)$/i;

const HUNK_HEADER_RE = /^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@(.*)$/;

export function detectLanguage(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const baseName = normalized.slice(normalized.lastIndexOf('/') + 1);
  const lowerBase = baseName.toLowerCase();

  if (lowerBase === 'dockerfile' || lowerBase.startsWith('dockerfile.')) {
    return 'dockerfile';
  }
  if (lowerBase === 'makefile' || lowerBase === 'gnumakefile') {
    return 'makefile';
  }

  const dotIdx = baseName.lastIndexOf('.');
  if (dotIdx > 0 && dotIdx < baseName.length - 1) {
    const ext = baseName.slice(dotIdx + 1).toLowerCase();
    const mapped = EXTENSION_LANGUAGE_MAP[ext];
    if (mapped) {
      return mapped;
    }
  }

  return 'text';
}

export function isTestFilePath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, '/');
  if (SPEC_FILE_RE.test(normalized)) {
    return false;
  }
  return TEST_DIR_RE.test(normalized) || TEST_FILE_RE.test(normalized);
}

export function isSpecFilePath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, '/');
  return SPEC_FILE_RE.test(normalized);
}

/**
 * Unquotes a Git C-escaped path string (e.g. `"a/dir/my \"file\".ts"` or octal UTF-8 escapes).
 */
function unquoteGitPath(raw: string): string {
  const trimmed = raw.trim();
  if (!(trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2)) {
    return trimmed;
  }

  const inner = trimmed.slice(1, -1);
  const bytes: number[] = [];
  let i = 0;
  while (i < inner.length) {
    const ch = inner[i];
    if (ch === '\\' && i + 1 < inner.length) {
      const next = inner[i + 1] ?? '';
      if (next >= '0' && next <= '7') {
        const octStr = inner.slice(i + 1, i + 4);
        const octMatch = octStr.match(/^[0-7]{1,3}/);
        if (octMatch?.[0]) {
          bytes.push(parseInt(octMatch[0], 8) & 0xff);
          i += 1 + octMatch[0].length;
          continue;
        }
      }
      switch (next) {
        case 'n':
          bytes.push(0x0a);
          break;
        case 'r':
          bytes.push(0x0d);
          break;
        case 't':
          bytes.push(0x09);
          break;
        case 'b':
          bytes.push(0x08);
          break;
        case 'f':
          bytes.push(0x0c);
          break;
        case '"':
          bytes.push(0x22);
          break;
        case '\\':
          bytes.push(0x5c);
          break;
        default:
          bytes.push(...Buffer.from(next, 'utf8'));
          break;
      }
      i += 2;
    } else {
      bytes.push(...Buffer.from(ch ?? '', 'utf8'));
      i += 1;
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

function stripDiffPrefix(rawPath: string): string {
  const unquoted = unquoteGitPath(rawPath).replace(/\t.*$/, '').trim();
  if (unquoted === '/dev/null') {
    return '/dev/null';
  }
  if (unquoted.startsWith('a/') || unquoted.startsWith('b/')) {
    return unquoted.slice(2);
  }
  if (unquoted.startsWith('./')) {
    return unquoted.slice(2);
  }
  return unquoted;
}

/**
 * Parses the path pair from a `diff --git ...` header line, handling quotes and spaces.
 */
function parseDiffGitHeader(line: string): { oldPath: string; newPath: string } | null {
  const rest = line.slice('diff --git '.length).trim();
  if (!rest) return null;

  const tokens: string[] = [];
  let i = 0;
  while (i < rest.length && tokens.length < 2) {
    while (i < rest.length && rest[i] === ' ') i++;
    if (i >= rest.length) break;

    if (rest[i] === '"') {
      const start = i;
      i++;
      while (i < rest.length) {
        if (rest[i] === '\\' && i + 1 < rest.length) {
          i += 2;
          continue;
        }
        if (rest[i] === '"') {
          i++;
          break;
        }
        i++;
      }
      tokens.push(rest.slice(start, i));
    } else {
      // Unquoted path (may contain spaces!). If this is the first token and starts with `a/`,
      // find the boundary ` b/` or ` "b/`.
      if (tokens.length === 0) {
        // First check symmetric unquoted case: `a/<X> b/<X>`
        if (rest.startsWith('a/') && (rest.length - 1) % 2 === 0) {
          const half = (rest.length - 1) / 2;
          if (rest[half] === ' ' && rest.slice(half + 1).startsWith('b/')) {
            const left = rest.slice(2, half);
            const right = rest.slice(half + 3);
            if (left === right) {
              tokens.push(`a/${left}`, `b/${right}`);
              break;
            }
          }
        }
        const splitMatch = rest.match(/^(.+?)\s+("?b\/.*)$/);
        if (splitMatch?.[1] && splitMatch[2]) {
          tokens.push(splitMatch[1]);
          i = rest.length - splitMatch[2].length;
          continue;
        }
      }
      tokens.push(rest.slice(i));
      break;
    }
  }

  if (tokens.length < 2 || !tokens[0] || !tokens[1]) {
    return null;
  }

  return {
    oldPath: stripDiffPrefix(tokens[0]),
    newPath: stripDiffPrefix(tokens[1]),
  };
}

interface RawFileBuilder {
  oldPath: string | null;
  newPath: string | null;
  status: FlatFileStatus;
  explicitStatus: boolean;
  isBinary: boolean;
  hunks: DiffHunk[];
  additions: number;
  deletions: number;
}

interface ActiveHunkBuilder {
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  curOld: number;
  curNew: number;
  seenOld: number;
  seenNew: number;
  additions: number;
  deletions: number;
  lines: DiffLine[];
}

export function parseUnifiedDiff(diffText: string): ParsedDiff {
  if (!diffText || !diffText.trim()) {
    return {
      files: [],
      hunks: [],
      stats: {
        filesChanged: 0,
        additions: 0,
        deletions: 0,
        totalHunks: 0,
      },
    };
  }

  const rawLines = diffText.replace(/\r\n?/g, '\n').split('\n');
  const fileBuilders: RawFileBuilder[] = [];
  const state: {
    currentFile: RawFileBuilder | null;
    currentHunk: ActiveHunkBuilder | null;
    inBinaryPatch: boolean;
  } = {
    currentFile: null,
    currentHunk: null,
    inBinaryPatch: false,
  };
  const usedHunkIds = new Set<string>();

  const makeUniqueHunkId = (filePath: string, hunkIndex: number): string => {
    const base = `${filePath}#H${hunkIndex + 1}`;
    if (!usedHunkIds.has(base)) {
      usedHunkIds.add(base);
      return base;
    }
    let suffix = 2;
    while (usedHunkIds.has(`${base}-${suffix}`)) {
      suffix++;
    }
    const candidate = `${base}-${suffix}`;
    usedHunkIds.add(candidate);
    return candidate;
  };

  const resolveFilePath = (fb: RawFileBuilder): string => {
    if (fb.status === 'deleted') {
      return fb.oldPath && fb.oldPath !== '/dev/null'
        ? fb.oldPath
        : fb.newPath && fb.newPath !== '/dev/null'
          ? fb.newPath
          : 'unknown';
    }
    if (fb.newPath && fb.newPath !== '/dev/null') {
      return fb.newPath;
    }
    if (fb.oldPath && fb.oldPath !== '/dev/null') {
      return fb.oldPath;
    }
    return 'unknown';
  };

  const flushHunk = () => {
    const cf = state.currentFile;
    const ch = state.currentHunk;
    if (!cf || !ch) {
      state.currentHunk = null;
      return;
    }
    const filePath = resolveFilePath(cf);
    const oldFilePath =
      cf.oldPath && cf.oldPath !== '/dev/null' && cf.oldPath !== filePath
        ? cf.oldPath
        : undefined;

    const language = detectLanguage(filePath);
    const isTestFile = isTestFilePath(filePath);
    const isSpecFile = isSpecFilePath(filePath);

    const hunk: DiffHunk = DiffHunkSchema.parse({
      id: makeUniqueHunkId(filePath, cf.hunks.length),
      filePath,
      ...(oldFilePath ? { oldFilePath } : {}),
      language,
      header: ch.header,
      oldStart: ch.oldStart,
      oldLines: ch.oldLines,
      newStart: ch.newStart,
      newLines: ch.newLines,
      additions: ch.additions,
      deletions: ch.deletions,
      symbols: [],
      lines: ch.lines,
      isTestFile,
      isSpecFile,
    });

    cf.hunks.push(hunk);
    cf.additions += ch.additions;
    cf.deletions += ch.deletions;
    state.currentHunk = null;
  };

  const flushFile = () => {
    flushHunk();
    if (state.currentFile) {
      const resolved = resolveFilePath(state.currentFile);
      if (resolved !== 'unknown' || state.currentFile.hunks.length > 0) {
        fileBuilders.push(state.currentFile);
      }
      state.currentFile = null;
    }
    state.inBinaryPatch = false;
  };

  const startNewFile = (oldPath: string | null, newPath: string | null): RawFileBuilder => {
    flushFile();
    const fb: RawFileBuilder = {
      oldPath,
      newPath,
      status: 'modified',
      explicitStatus: false,
      isBinary: false,
      hunks: [],
      additions: 0,
      deletions: 0,
    };
    state.currentFile = fb;
    return fb;
  };

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i] ?? '';

    // 1. Standard git diff file boundary
    if (line.startsWith('diff --git ')) {
      const parsed = parseDiffGitHeader(line);
      startNewFile(parsed?.oldPath ?? null, parsed?.newPath ?? null);
      continue;
    }

    // 2. Skip binary patch payload lines until the next diff header
    if (state.inBinaryPatch) {
      continue;
    }

    // 3. Inside an active hunk: consume diff lines while hunk counts remain unsatisfied
    if (state.currentHunk) {
      const ch = state.currentHunk;
      const hunkExhausted =
        ch.seenOld >= ch.oldLines && ch.seenNew >= ch.newLines;

      if (line.startsWith('\\ ')) {
        // "\ No newline at end of file" — valid inside/at end of hunk
        continue;
      }

      if (!hunkExhausted) {
        if (line.startsWith('+') && ch.seenNew < ch.newLines) {
          ch.lines.push({
            type: 'add',
            content: line.slice(1),
            oldLine: null,
            newLine: ch.curNew,
          });
          ch.curNew += 1;
          ch.seenNew += 1;
          ch.additions += 1;
          continue;
        }
        if (line.startsWith('-') && ch.seenOld < ch.oldLines) {
          ch.lines.push({
            type: 'del',
            content: line.slice(1),
            oldLine: ch.curOld,
            newLine: null,
          });
          ch.curOld += 1;
          ch.seenOld += 1;
          ch.deletions += 1;
          continue;
        }
        if (
          line.startsWith(' ') &&
          ch.seenOld < ch.oldLines &&
          ch.seenNew < ch.newLines
        ) {
          ch.lines.push({
            type: 'context',
            content: line.slice(1),
            oldLine: ch.curOld,
            newLine: ch.curNew,
          });
          ch.curOld += 1;
          ch.curNew += 1;
          ch.seenOld += 1;
          ch.seenNew += 1;
          continue;
        }
        // Empty line inside an active hunk (when trailing whitespace on a context line was trimmed)
        if (
          line === '' &&
          i < rawLines.length - 1 &&
          ch.seenOld < ch.oldLines &&
          ch.seenNew < ch.newLines
        ) {
          ch.lines.push({
            type: 'context',
            content: '',
            oldLine: ch.curOld,
            newLine: ch.curNew,
          });
          ch.curOld += 1;
          ch.curNew += 1;
          ch.seenOld += 1;
          ch.seenNew += 1;
          continue;
        }
      }

      // Hunk is complete or hit a new section header -> close hunk and fall through
      flushHunk();
    }

    // 4. Hunk header (`@@ -a,b +c,d @@ ...`)
    const hunkMatch = line.match(HUNK_HEADER_RE);
    if (hunkMatch) {
      if (!state.currentFile) {
        startNewFile(null, null);
      }
      const oldStart = Number.parseInt(hunkMatch[1] ?? '0', 10);
      const oldLines =
        hunkMatch[2] !== undefined ? Number.parseInt(hunkMatch[2], 10) : 1;
      const newStart = Number.parseInt(hunkMatch[3] ?? '0', 10);
      const newLines =
        hunkMatch[4] !== undefined ? Number.parseInt(hunkMatch[4], 10) : 1;

      state.currentHunk = {
        header: line,
        oldStart,
        oldLines,
        newStart,
        newLines,
        curOld: oldStart,
        curNew: newStart,
        seenOld: 0,
        seenNew: 0,
        additions: 0,
        deletions: 0,
        lines: [],
      };
      continue;
    }

    // 5. Bare unified diff without `diff --git` (`--- a/...` followed by `+++ b/...`)
    if (line.startsWith('--- ')) {
      const parsedOld = stripDiffPrefix(line.slice(4));
      let cf = state.currentFile;
      if (!cf || cf.hunks.length > 0) {
        cf = startNewFile(parsedOld, null);
      } else {
        cf.oldPath = parsedOld;
      }
      if (parsedOld === '/dev/null') {
        cf.status = 'added';
        cf.explicitStatus = true;
      }
      continue;
    }

    if (line.startsWith('+++ ')) {
      const parsedNew = stripDiffPrefix(line.slice(4));
      let cf = state.currentFile;
      if (!cf) {
        cf = startNewFile(null, parsedNew);
      } else {
        cf.newPath = parsedNew;
      }
      if (parsedNew === '/dev/null') {
        cf.status = 'deleted';
        cf.explicitStatus = true;
      }
      continue;
    }

    // 6. Git extended metadata headers
    const cf = state.currentFile;
    if (!cf) {
      continue;
    }

    if (line.startsWith('new file mode ')) {
      cf.status = 'added';
      cf.explicitStatus = true;
      continue;
    }
    if (line.startsWith('deleted file mode ')) {
      cf.status = 'deleted';
      cf.explicitStatus = true;
      continue;
    }
    if (line.startsWith('rename from ')) {
      cf.oldPath = stripDiffPrefix(line.slice('rename from '.length));
      cf.status = 'renamed';
      cf.explicitStatus = true;
      continue;
    }
    if (line.startsWith('rename to ')) {
      cf.newPath = stripDiffPrefix(line.slice('rename to '.length));
      cf.status = 'renamed';
      cf.explicitStatus = true;
      continue;
    }
    if (line.startsWith('copy from ')) {
      cf.oldPath = stripDiffPrefix(line.slice('copy from '.length));
      if (!cf.explicitStatus) {
        cf.status = 'added';
        cf.explicitStatus = true;
      }
      continue;
    }
    if (line.startsWith('copy to ')) {
      cf.newPath = stripDiffPrefix(line.slice('copy to '.length));
      continue;
    }
    if (line.startsWith('Binary files ') && line.endsWith(' differ')) {
      cf.isBinary = true;
      const binMatch = line.match(/^Binary files (.+) and (.+) differ$/);
      if (binMatch?.[1] && binMatch[2]) {
        const left = stripDiffPrefix(binMatch[1]);
        const right = stripDiffPrefix(binMatch[2]);
        if (!cf.oldPath) cf.oldPath = left;
        if (!cf.newPath) cf.newPath = right;
        if (left === '/dev/null' && !cf.explicitStatus) {
          cf.status = 'added';
        } else if (right === '/dev/null' && !cf.explicitStatus) {
          cf.status = 'deleted';
        }
      }
      continue;
    }
    if (line === 'GIT binary patch') {
      cf.isBinary = true;
      state.inBinaryPatch = true;
      continue;
    }
  }

  flushFile();

  const files: FlatFile[] = [];
  const allHunks: DiffHunk[] = [];
  let totalAdditions = 0;
  let totalDeletions = 0;

  for (const fb of fileBuilders) {
    const filePath = resolveFilePath(fb);
    const language = detectLanguage(filePath);
    const isTestFile = isTestFilePath(filePath);

    let status = fb.status;
    if (!fb.explicitStatus) {
      if (fb.oldPath === '/dev/null') {
        status = 'added';
      } else if (fb.newPath === '/dev/null') {
        status = 'deleted';
      } else if (fb.oldPath && fb.newPath && fb.oldPath !== fb.newPath) {
        status = 'renamed';
      }
    }

    const flatFile = FlatFileSchema.parse({
      filePath,
      language,
      status,
      additions: fb.additions,
      deletions: fb.deletions,
      isTestFile,
      hunks: fb.hunks,
    });

    files.push(flatFile);
    allHunks.push(...fb.hunks);
    totalAdditions += fb.additions;
    totalDeletions += fb.deletions;
  }

  return {
    files,
    hunks: allHunks,
    stats: {
      filesChanged: files.length,
      additions: totalAdditions,
      deletions: totalDeletions,
      totalHunks: allHunks.length,
    },
  };
}
