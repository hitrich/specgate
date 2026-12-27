/**
 * Pure TypeScript structural types and deterministic unified-diff renderer
 * for the 22-file SpecGate Demo PR corpus. Zero external dependencies.
 */

export type SliceTag =
  | 'slice-bill-01'
  | 'slice-bill-02'
  | 'slice-bill-03'
  | 'slice-auth-01'
  | 'slice-reward-hack'
  | 'slice-unmapped-scope';

export interface RawDiffHunk {
  /** Deterministic hunk identifier */
  id: string;
  /** 1-indexed starting line in old file (0 for newly added files) */
  oldStart: number;
  /** 1-indexed starting line in new file */
  newStart: number;
  /** Optional function/class context appended to the @@ header */
  sectionHeading?: string;
  /** Symbols touched or introduced by this hunk */
  symbols: string[];
  /** Which semantic slice this hunk belongs to in the pre-built demo bundle */
  sliceTag: SliceTag;
  /**
   * Raw unified diff lines, each prefixed with:
   * - ' ' (context line)
   * - '+' (added line)
   * - '-' (deleted line)
   */
  rawLines: string[];
}

export interface RawDiffFile {
  filePath: string;
  oldFilePath?: string;
  language: 'sql' | 'python' | 'typescript' | 'tsx';
  status: 'added' | 'modified' | 'deleted' | 'renamed';
  isTestFile: boolean;
  isSpecFile: boolean;
  hunks: RawDiffHunk[];
}

export interface ParsedDiffLine {
  type: 'context' | 'add' | 'del';
  content: string;
  oldLine: number | null;
  newLine: number | null;
}

export interface ComputedHunk {
  id: string;
  filePath: string;
  oldFilePath?: string;
  language: string;
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  additions: number;
  deletions: number;
  symbols: string[];
  lines: ParsedDiffLine[];
  isTestFile: boolean;
  isSpecFile: boolean;
  sliceTag: SliceTag;
}

export function computeHunk(file: RawDiffFile, hunk: RawDiffHunk): ComputedHunk {
  let oldCount = 0;
  let newCount = 0;
  let additions = 0;
  let deletions = 0;
  let curOld = hunk.oldStart;
  let curNew = hunk.newStart;

  const lines: ParsedDiffLine[] = hunk.rawLines.map((raw) => {
    const prefix = raw.charAt(0);
    const content = raw.slice(1);
    if (prefix === '+') {
      newCount += 1;
      additions += 1;
      const line: ParsedDiffLine = {
        type: 'add',
        content,
        oldLine: null,
        newLine: curNew,
      };
      curNew += 1;
      return line;
    }
    if (prefix === '-') {
      oldCount += 1;
      deletions += 1;
      const line: ParsedDiffLine = {
        type: 'del',
        content,
        oldLine: curOld,
        newLine: null,
      };
      curOld += 1;
      return line;
    }
    oldCount += 1;
    newCount += 1;
    const line: ParsedDiffLine = {
      type: 'context',
      content: prefix === ' ' ? content : raw,
      oldLine: curOld,
      newLine: curNew,
    };
    curOld += 1;
    curNew += 1;
    return line;
  });

  const oldSpan = file.status === 'added' ? '0,0' : `${hunk.oldStart},${oldCount}`;
  const newSpan = `${hunk.newStart},${newCount}`;
  const suffix = hunk.sectionHeading ? ` ${hunk.sectionHeading}` : '';
  const header = `@@ -${oldSpan} +${newSpan} @@${suffix}`;

  return {
    id: hunk.id,
    filePath: file.filePath,
    oldFilePath: file.oldFilePath,
    language: file.language,
    header,
    oldStart: file.status === 'added' ? 0 : hunk.oldStart,
    oldLines: oldCount,
    newStart: hunk.newStart,
    newLines: newCount,
    additions,
    deletions,
    symbols: hunk.symbols,
    lines,
    isTestFile: file.isTestFile,
    isSpecFile: file.isSpecFile,
    sliceTag: hunk.sliceTag,
  };
}

export function renderUnifiedDiff(files: RawDiffFile[]): string {
  const chunks: string[] = [];
  for (const file of files) {
    const oldPath = file.oldFilePath ?? file.filePath;
    chunks.push(`diff --git a/${oldPath} b/${file.filePath}`);
    if (file.status === 'added') {
      chunks.push('new file mode 100644');
      chunks.push('--- /dev/null');
      chunks.push(`+++ b/${file.filePath}`);
    } else if (file.status === 'deleted') {
      chunks.push('deleted file mode 100644');
      chunks.push(`--- a/${oldPath}`);
      chunks.push('+++ /dev/null');
    } else {
      chunks.push(`--- a/${oldPath}`);
      chunks.push(`+++ b/${file.filePath}`);
    }

    for (const rawHunk of file.hunks) {
      const computed = computeHunk(file, rawHunk);
      chunks.push(computed.header);
      for (const line of computed.lines) {
        const prefix = line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' ';
        chunks.push(`${prefix}${line.content}`);
      }
    }
  }
  return `${chunks.join('\n')}\n`;
}

export function computeCorpusTotals(files: RawDiffFile[]): {
  fileCount: number;
  hunkCount: number;
  additions: number;
  deletions: number;
  changedLines: number;
} {
  let hunkCount = 0;
  let additions = 0;
  let deletions = 0;
  for (const file of files) {
    for (const rawHunk of file.hunks) {
      const computed = computeHunk(file, rawHunk);
      hunkCount += 1;
      additions += computed.additions;
      deletions += computed.deletions;
    }
  }
  return {
    fileCount: files.length,
    hunkCount,
    additions,
    deletions,
    changedLines: additions + deletions,
  };
}
