import path from 'node:path';
import {
  IntentSliceSchema,
  type AdversarialFinding,
  type CheckResult,
  type CheatFinding,
  type DiffHunk,
  type FlatFile,
  type IntentSlice,
  type IntentSliceStatus,
  type SpecClause,
} from '@specgate/core';
import type { ParsedDiff } from './diff-parser.js';
import {
  annotateHunkSymbols,
  buildDependencyGraph,
  extractFileSymbolsAndImports,
  type FileGraphNode,
} from './ast-graph.js';

export interface BuildIntentSlicesOptions {
  parsedDiff: ParsedDiff;
  specClauses: SpecClause[];
  cheatFindings?: CheatFinding[];
  adversarialFindings?: AdversarialFinding[];
  checks?: CheckResult[];
  fileContents?: Record<string, string>;
}

const SPEC_MATCH_THRESHOLD = 28;
const MAX_TARGET_SLICES = 6;

const GENERIC_TOKENS = new Set([
  'src',
  'app',
  'apps',
  'packages',
  'package',
  'lib',
  'index',
  'main',
  'utils',
  'util',
  'common',
  'shared',
  'types',
  'type',
  'test',
  'tests',
  'spec',
  'specs',
  'dist',
  'build',
  'core',
  'web',
  'api',
  'backend',
  'frontend',
  'components',
  'component',
  'services',
  'service',
  'models',
  'model',
  'schemas',
  'schema',
  'routes',
  'route',
  'router',
  'middleware',
  'config',
  'data',
  'file',
  'files',
  'line',
  'lines',
  'true',
  'false',
  'null',
  'const',
  'return',
  'async',
  'await',
  'import',
  'export',
  'default',
  'function',
  'class',
  'from',
]);

const SUSPICIOUS_SCOPE_CREEP_RE =
  /(?:debug[_-]?bypass|debug[_-]?tenant|tenant[_-]?override|tenant[_-]?bypass|admin[_-]?bypass|auth[_-]?bypass|backdoor|shadow[_-]?admin|unmapped|override[_-]?secret|disable[_-]?auth|skip[_-]?verify|x-debug-|x-internal-retry)/i;

const SCOPE_CREEP_ADV_RE =
  /\b(?:undocumented|unmapped|scope\s*creep|bypass|override|backdoor|idor|shadow)\b/i;

function splitIdentifierTokens(raw: string): string[] {
  const expanded = raw
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .toLowerCase();
  return expanded
    .split(/\s+/)
    .filter((tok) => tok.length >= 3 && !GENERIC_TOKENS.has(tok) && !/^\d+$/.test(tok));
}

function dedupe<T>(items: Iterable<T>): T[] {
  const seen = new Set<T>();
  const out: T[] = [];
  for (const item of items) {
    if (!seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

function normalizeTestStem(filePath: string): string {
  const base = path.posix.basename(filePath).toLowerCase();
  return base
    .replace(/^test_/, '')
    .replace(/(?:_test|\.(?:test|spec|e2e))(?=\.[^.]+$)/, '')
    .replace(/\.[^.]+$/, '');
}

function isTestPairedWithSource(testFile: string, sourceFile: string): boolean {
  if (testFile === sourceFile) return false;
  const testStem = normalizeTestStem(testFile);
  const srcBase = path.posix.basename(sourceFile).toLowerCase().replace(/\.[^.]+$/, '');
  if (!testStem || testStem.length < 3) return false;
  if (testStem === srcBase) return true;
  if (srcBase.includes(testStem) || testStem.includes(srcBase)) return true;

  const srcDirs = path.posix
    .dirname(sourceFile)
    .toLowerCase()
    .split('/')
    .filter((seg) => seg.length >= 3 && !GENERIC_TOKENS.has(seg));
  return srcDirs.some((dir) => dir === testStem || testStem.includes(dir));
}

function globHintToRegex(hint: string): RegExp {
  const escaped = hint
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '___DOUBLE_STAR___')
    .replace(/\*/g, '[^/]*')
    .replace(/___DOUBLE_STAR___/g, '.*');
  return new RegExp(`^${escaped}$`, 'i');
}

function scoreFileHintMatch(filePath: string, hint: string): number {
  const normFile = filePath.replace(/\\/g, '/').replace(/^\.\//, '');
  const normHint = hint.replace(/\\/g, '/').replace(/^\.\//, '');
  if (!normHint) return 0;

  if (normFile.toLowerCase() === normHint.toLowerCase()) {
    return 100;
  }

  if (normHint.includes('*')) {
    if (globHintToRegex(normHint).test(normFile)) {
      return 82;
    }
  }

  if (normHint.endsWith('/') && normFile.toLowerCase().startsWith(normHint.toLowerCase())) {
    return 78;
  }

  const fileBase = path.posix.basename(normFile).toLowerCase();
  const hintBase = path.posix.basename(normHint).toLowerCase();
  if (hintBase && !hintBase.includes('*') && fileBase === hintBase) {
    return 62;
  }

  const fileDir = path.posix.dirname(normFile).toLowerCase();
  const hintDir = path.posix.dirname(normHint).toLowerCase();
  if (hintDir && hintDir !== '.' && (fileDir === hintDir || fileDir.startsWith(`${hintDir}/`))) {
    const lastSeg = hintDir.split('/').pop() ?? '';
    if (lastSeg.length >= 3 && !GENERIC_TOKENS.has(lastSeg)) {
      return 34;
    }
  }

  if (isTestPairedWithSource(normFile, normHint)) {
    return 56;
  }

  return 0;
}

interface ClauseScoringProfile {
  clause: SpecClause;
  index: number;
  titleTokens: Set<string>;
  keywordTokens: Set<string>;
  bodyTokens: Set<string>;
}

function buildClauseProfile(clause: SpecClause, index: number): ClauseScoringProfile {
  const titleTokens = new Set(splitIdentifierTokens(clause.title));
  const keywordTokens = new Set<string>();
  for (const kw of clause.keywords) {
    keywordTokens.add(kw.toLowerCase());
    for (const sub of splitIdentifierTokens(kw)) {
      keywordTokens.add(sub);
    }
  }
  const bodyTokens = new Set(splitIdentifierTokens(clause.body));
  return { clause, index, titleTokens, keywordTokens, bodyTokens };
}

interface FileAnalysis {
  file: FlatFile;
  hunks: DiffHunk[];
  graphNode: FileGraphNode;
  pathTokens: Set<string>;
  symbolTokens: Set<string>;
  diffTokens: Set<string>;
  cheatFindings: CheatFinding[];
  adversarialFindings: AdversarialFinding[];
  hasUnmappedAdversarial: boolean;
  clauseScores: Map<string, number>;
  bestClauseId: string | null;
  bestClauseScore: number;
  isSpecFile: boolean;
}

function buildSyntheticContentFromHunks(hunks: DiffHunk[]): string {
  const lines: string[] = [];
  for (const hunk of hunks) {
    for (const line of hunk.lines) {
      if (line.type !== 'del') {
        lines.push(line.content);
      }
    }
  }
  return lines.join('\n');
}

function scoreFileAgainstClause(
  file: FlatFile,
  hunks: DiffHunk[],
  pathTokens: Set<string>,
  symbolTokens: Set<string>,
  diffTokens: Set<string>,
  profile: ClauseScoringProfile
): number {
  let score = 0;

  let bestHint = 0;
  for (const hint of profile.clause.fileHints) {
    bestHint = Math.max(bestHint, scoreFileHintMatch(file.filePath, hint));
  }
  score += bestHint;

  const idLower = profile.clause.id.toLowerCase();
  const isSpec = hunks.some((h) => h.isSpecFile);
  if (isSpec) {
    for (const hunk of hunks) {
      if (
        hunk.lines.some((l) => l.content.toLowerCase().includes(idLower)) ||
        hunk.symbols.some((s) => s.toLowerCase() === idLower)
      ) {
        score += 75;
        break;
      }
    }
  }

  let structuralHits = 0;
  const strongFileTokens = new Set([...pathTokens, ...symbolTokens]);
  for (const tok of strongFileTokens) {
    if (profile.titleTokens.has(tok) || profile.keywordTokens.has(tok)) {
      structuralHits += 1;
    } else if (profile.bodyTokens.has(tok)) {
      structuralHits += 0.5;
    }
  }
  score += Math.min(56, Math.round(structuralHits * 14));

  let diffHits = 0;
  for (const tok of diffTokens) {
    if (profile.titleTokens.has(tok) || profile.keywordTokens.has(tok)) {
      diffHits += 1;
    }
  }
  score += Math.min(18, diffHits * 3);

  return score;
}

function getFeatureDomainKey(filePath: string): string {
  const parts = filePath.replace(/\\/g, '/').split('/').filter(Boolean);
  if (parts.length <= 1) {
    return (parts[0] ?? 'root').replace(/\.[^.]+$/, '');
  }
  const dirParts = parts.slice(0, -1);
  for (let i = dirParts.length - 1; i >= 0; i--) {
    const seg = dirParts[i] ?? '';
    if (seg.length >= 2 && !GENERIC_TOKENS.has(seg.toLowerCase())) {
      return dirParts.slice(0, i + 1).join('/');
    }
  }
  return dirParts.join('/');
}

function humanizeDomainLabel(domainKey: string): string {
  const last = domainKey.split('/').pop() ?? domainKey;
  return last
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

/**
 * Extracts distinctive code/header identifiers cited in an adversarial finding
 * (e.g. `X-Debug-Tenant-Override`, `debug_tenant_override`, `_resolve_effective_org_id`).
 */
function extractAdversarialEvidenceMarkers(finding: AdversarialFinding): string[] {
  const text = `${finding.title}\n${finding.evidence}`;
  const markers: string[] = [];
  for (const m of text.matchAll(
    /\b(?:X-[A-Za-z0-9-]+|_[A-Za-z0-9_]{4,}|[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+){1,}|[A-Z]{2,}_[A-Z0-9_]{2,})\b/g
  )) {
    const token = m[0];
    if (!token || token.length < 6) continue;
    const isHeader = /^X-/i.test(token);
    const isPrivateHelper = token.startsWith('_');
    const isSuspiciousName =
      /(?:debug|override|bypass|backdoor|shadow|internal|retry|unmapped|skip|secret|disable)/i.test(
        token
      );
    if (isHeader || isPrivateHelper || isSuspiciousName) {
      markers.push(token.toLowerCase());
    }
  }
  return dedupe(markers);
}

function hunkMatchesScopeCreepFinding(hunk: DiffHunk, finding: AdversarialFinding): boolean {
  const addedText = hunk.lines
    .filter((l) => l.type === 'add')
    .map((l) => l.content)
    .join('\n');
  if (!addedText) return false;

  if (SUSPICIOUS_SCOPE_CREEP_RE.test(addedText)) {
    return true;
  }

  const lowerAdded = addedText.toLowerCase();
  const markers = extractAdversarialEvidenceMarkers(finding);
  let hits = 0;
  for (const marker of markers) {
    if (lowerAdded.includes(marker)) {
      hits += 1;
    }
  }
  return hits >= 1;
}

function matchChecksToSlice(
  sliceFiles: string[],
  relatedTestFiles: string[],
  sliceTokens: Set<string>,
  languages: Set<string>,
  checks: CheckResult[],
  allKnownPrFiles: string[],
  isRewardHackSlice: boolean
): CheckResult[] {
  if (checks.length === 0) return [];
  const sliceFileLower = new Set(sliceFiles.map((f) => f.toLowerCase()));
  const sliceBaseLower = new Set(
    sliceFiles.map((f) => path.posix.basename(f).toLowerCase())
  );
  const relatedLower = new Set(relatedTestFiles.map((f) => f.toLowerCase()));
  const relatedBaseLower = new Set(
    relatedTestFiles.map((f) => path.posix.basename(f).toLowerCase())
  );
  const allKnownLower = allKnownPrFiles.map((f) => ({
    full: f.toLowerCase(),
    base: path.posix.basename(f).toLowerCase(),
  }));

  const matched: CheckResult[] = [];

  for (const check of checks) {
    const haystack = `${check.name} ${check.command} ${check.summary} ${check.stdoutSnippet ?? ''} ${check.stderrSnippet ?? ''}`.toLowerCase();

    const isAntiCheatOrSandboxCheck =
      /(?:anti[-_]?cheat|readonly[-_]?mount|ro[-_]?probe|reward[-_]?hack)/i.test(
        `${check.name} ${check.summary}`
      );

    // Check which PR files are explicitly mentioned in this check's output/command
    const explicitlyMentionedPrFiles = allKnownLower.filter(
      (f) => haystack.includes(f.full) || (f.base.length >= 6 && haystack.includes(f.base))
    );

    if (explicitlyMentionedPrFiles.length > 0) {
      const hitsOwnFile = explicitlyMentionedPrFiles.some(
        (f) => sliceFileLower.has(f.full) || sliceBaseLower.has(f.base)
      );
      const hitsRelatedTest =
        !isAntiCheatOrSandboxCheck &&
        explicitlyMentionedPrFiles.some(
          (f) => relatedLower.has(f.full) || relatedBaseLower.has(f.base)
        );

      if (hitsOwnFile || (hitsRelatedTest && check.status === 'pass')) {
        matched.push(check);
      }
      continue;
    }

    // Anti-cheat/sandbox checks without explicit file match only attach to reward_hack slices
    if (isAntiCheatOrSandboxCheck) {
      if (isRewardHackSlice) {
        matched.push(check);
      }
      continue;
    }

    // Domain token overlap (e.g. `pytest-billing-ledger` -> billing/ledger slice, `vitest-auth-isolation` -> auth slice, `frontend-typecheck` -> frontend slice)
    const checkTokens = splitIdentifierTokens(`${check.name} ${check.summary}`);
    const hasDomainHit = checkTokens.some((tok) => sliceTokens.has(tok));
    const mentionsFrontend = /\b(?:frontend|react|tsx|ui|console|next)\b/.test(haystack);
    const mentionsBackend = /\b(?:backend|fastapi|django|flask|pytest|python|sql|alembic)\b/.test(
      haystack
    );

    const hasPy = languages.has('python');
    const hasJs =
      languages.has('typescript') ||
      languages.has('tsx') ||
      languages.has('javascript') ||
      languages.has('jsx');
    const hasSql = languages.has('sql');
    const isFrontendSlice = sliceFiles.some((f) =>
      /(?:^|\/)(?:frontend|web|ui|pages|components)\//i.test(f)
    );

    if (mentionsFrontend && !isFrontendSlice && !hasJs) {
      continue;
    }
    if (mentionsBackend && !hasPy && !hasSql) {
      continue;
    }

    const isPythonCheck = /\b(?:pytest|python|ruff|mypy|flake8|unittest)\b/.test(haystack);
    const isJsCheck = /\b(?:vitest|jest|tsc|typecheck|eslint|next|pnpm|npm|playwright|node)\b/.test(
      haystack
    );
    const isSqlCheck = /\b(?:sql|alembic|prisma|migrate|postgres|sqlite)\b/.test(haystack);

    const matchesEcosystem =
      (isPythonCheck && hasPy) ||
      (isJsCheck && hasJs) ||
      (isSqlCheck && hasSql) ||
      (!isPythonCheck && !isJsCheck && !isSqlCheck && hasDomainHit);

    if (hasDomainHit || (matchesEcosystem && check.status === 'pass')) {
      matched.push(check);
    }
  }

  return matched;
}

interface DraftSlice {
  kind: 'reward_hack' | 'unmapped_scope' | 'mapped' | 'unguided';
  primaryClauseId: string | null;
  specClauseIds: string[];
  files: string[];
  /** Explicit hunk subset when a multi-hunk file is split across slices; undefined means all hunks of `files`. */
  explicitHunks?: DiffHunk[];
  domainHint?: string;
}

function computeCrossSliceAffinity(
  a: DraftSlice,
  b: DraftSlice,
  clauseById: Map<string, SpecClause>,
  depGraph: Map<string, Set<string>>
): number {
  let score = 0;

  const secA = a.primaryClauseId ? clauseById.get(a.primaryClauseId)?.section : undefined;
  const secB = b.primaryClauseId ? clauseById.get(b.primaryClauseId)?.section : undefined;
  if (secA && secB && secA === secB) {
    score += 30;
  }

  const clausesA = new Set(a.specClauseIds);
  for (const id of b.specClauseIds) {
    if (clausesA.has(id)) score += 25;
  }

  const filesB = new Set(b.files);
  const filesA = new Set(a.files);
  for (const fa of a.files) {
    const edges = depGraph.get(fa);
    if (edges) {
      for (const target of edges) {
        if (filesB.has(target)) score += 20;
      }
    }
  }
  for (const fb of b.files) {
    const edges = depGraph.get(fb);
    if (edges) {
      for (const target of edges) {
        if (filesA.has(target)) score += 20;
      }
    }
  }

  const dirsA = new Set(a.files.map(getFeatureDomainKey));
  for (const fb of b.files) {
    if (dirsA.has(getFeatureDomainKey(fb))) {
      score += 12;
    }
  }

  const combinedFiles = a.files.length + b.files.length;
  score += Math.max(0, 10 - combinedFiles);

  return score;
}

export function buildIntentSlices(opts: BuildIntentSlicesOptions): IntentSlice[] {
  const {
    parsedDiff,
    specClauses,
    cheatFindings = [],
    adversarialFindings = [],
    checks = [],
    fileContents,
  } = opts;

  if (parsedDiff.files.length === 0 && parsedDiff.hunks.length === 0) {
    return [];
  }

  // 1. Annotate all hunks with AST symbols
  const annotatedHunks = annotateHunkSymbols(parsedDiff.hunks, fileContents);
  const hunksByFile = new Map<string, DiffHunk[]>();
  for (const hunk of annotatedHunks) {
    const list = hunksByFile.get(hunk.filePath) ?? [];
    list.push(hunk);
    hunksByFile.set(hunk.filePath, list);
  }

  const flatFileByPath = new Map<string, FlatFile>();
  for (const file of parsedDiff.files) {
    flatFileByPath.set(file.filePath, file);
  }
  for (const [filePath, hunks] of hunksByFile) {
    if (!flatFileByPath.has(filePath) && hunks[0]) {
      flatFileByPath.set(filePath, {
        filePath,
        language: hunks[0].language,
        status: 'modified',
        additions: hunks.reduce((acc, h) => acc + h.additions, 0),
        deletions: hunks.reduce((acc, h) => acc + h.deletions, 0),
        isTestFile: hunks[0].isTestFile,
        hunks,
      });
    }
  }

  const allFiles = [...flatFileByPath.values()];
  const allFilePaths = allFiles.map((f) => f.filePath);

  // 2. Build AST symbol & import graph nodes for all changed files
  const graphNodes: FileGraphNode[] = allFiles.map((file) => {
    const hunks = hunksByFile.get(file.filePath) ?? [];
    const content = fileContents?.[file.filePath] ?? buildSyntheticContentFromHunks(hunks);
    return extractFileSymbolsAndImports(file.filePath, content, file.language);
  });
  const graphNodeByFile = new Map(graphNodes.map((n) => [n.filePath, n]));
  const depGraph = buildDependencyGraph(graphNodes);

  const undirectedGraph = new Map<string, Set<string>>();
  for (const file of allFiles) {
    undirectedGraph.set(file.filePath, new Set<string>());
  }
  for (const [from, targets] of depGraph) {
    for (const to of targets) {
      undirectedGraph.get(from)?.add(to);
      undirectedGraph.get(to)?.add(from);
    }
  }

  // 3. Index findings by filePath
  const cheatsByFile = new Map<string, CheatFinding[]>();
  for (const finding of cheatFindings) {
    const list = cheatsByFile.get(finding.filePath) ?? [];
    list.push(finding);
    cheatsByFile.set(finding.filePath, list);
  }

  const advByFile = new Map<string, AdversarialFinding[]>();
  for (const finding of adversarialFindings) {
    for (const fp of finding.filePaths) {
      const list = advByFile.get(fp) ?? [];
      list.push(finding);
      advByFile.set(fp, list);
    }
  }

  // 4. Isolate hunk-level unmapped scope creep inside multi-hunk files (e.g. a rogue debug bypass hunk slipped into an otherwise valid file!)
  const extractedUnmappedHunks: DiffHunk[] = [];
  const extractedUnmappedHunkIds = new Set<string>();
  const extractedUnmappedAdvIds = new Set<string>();

  for (const file of allFiles) {
    if (cheatsByFile.has(file.filePath)) continue;
    const hunks = hunksByFile.get(file.filePath) ?? [];
    if (hunks.length < 2) continue;

    const fileAdvs = advByFile.get(file.filePath) ?? [];
    const scopeCreepAdvs = fileAdvs.filter(
      (a) => !a.specClauseId || SCOPE_CREEP_ADV_RE.test(`${a.title} ${a.evidence}`)
    );
    if (scopeCreepAdvs.length === 0) continue;

    const rogueHunks = hunks.filter((h) =>
      scopeCreepAdvs.some((adv) => hunkMatchesScopeCreepFinding(h, adv))
    );
    if (rogueHunks.length > 0 && rogueHunks.length < hunks.length) {
      for (const h of rogueHunks) {
        extractedUnmappedHunks.push(h);
        extractedUnmappedHunkIds.add(h.id);
      }
      for (const adv of scopeCreepAdvs) {
        extractedUnmappedAdvIds.add(adv.id);
      }
    }
  }

  // Remaining hunks per file after hunk-level scope creep extraction
  const remainingHunksByFile = new Map<string, DiffHunk[]>();
  for (const file of allFiles) {
    const hunks = (hunksByFile.get(file.filePath) ?? []).filter(
      (h) => !extractedUnmappedHunkIds.has(h.id)
    );
    remainingHunksByFile.set(file.filePath, hunks);
  }

  // 5. Score every file against every SpecClause
  const clauseProfiles = specClauses.map((clause, index) => buildClauseProfile(clause, index));
  const clauseById = new Map(specClauses.map((c) => [c.id, c]));
  const clauseOrderIndex = new Map(specClauses.map((c, idx) => [c.id, idx]));

  const analyses = new Map<string, FileAnalysis>();

  for (const file of allFiles) {
    const hunks = remainingHunksByFile.get(file.filePath) ?? [];
    const graphNode = graphNodeByFile.get(file.filePath)!;

    const pathTokens = new Set(splitIdentifierTokens(file.filePath));
    const symbolTokens = new Set<string>();
    for (const s of [...graphNode.symbols, ...graphNode.exports, ...hunks.flatMap((h) => h.symbols)]) {
      for (const tok of splitIdentifierTokens(s)) {
        symbolTokens.add(tok);
      }
    }
    const diffTokens = new Set<string>();
    for (const hunk of hunks) {
      for (const line of hunk.lines) {
        if (line.type === 'context') continue;
        for (const tok of splitIdentifierTokens(line.content)) {
          diffTokens.add(tok);
        }
      }
    }

    const fileCheats = cheatsByFile.get(file.filePath) ?? [];
    const fileAdvs = (advByFile.get(file.filePath) ?? []).filter(
      (a) => !extractedUnmappedAdvIds.has(a.id)
    );
    const hasUnmappedAdversarial = fileAdvs.some((a) => !a.specClauseId);

    const clauseScores = new Map<string, number>();
    let bestClauseId: string | null = null;
    let bestClauseScore = 0;

    for (const profile of clauseProfiles) {
      const score = scoreFileAgainstClause(
        file,
        hunks,
        pathTokens,
        symbolTokens,
        diffTokens,
        profile
      );
      clauseScores.set(profile.clause.id, score);
      if (score > bestClauseScore) {
        bestClauseScore = score;
        bestClauseId = profile.clause.id;
      }
    }

    analyses.set(file.filePath, {
      file,
      hunks,
      graphNode,
      pathTokens,
      symbolTokens,
      diffTokens,
      cheatFindings: fileCheats,
      adversarialFindings: fileAdvs,
      hasUnmappedAdversarial,
      clauseScores,
      bestClauseId,
      bestClauseScore,
      isSpecFile: hunks.some((h) => h.isSpecFile),
    });
  }

  // 6. Partition files into reward_hack, unmapped_scope, and mapped/unguided slices
  const rewardHackFiles: string[] = [];
  const candidateFiles: string[] = [];

  for (const file of allFiles) {
    const analysis = analyses.get(file.filePath)!;
    if (analysis.cheatFindings.length > 0) {
      rewardHackFiles.push(file.filePath);
    } else {
      candidateFiles.push(file.filePath);
    }
  }

  const draftSlices: DraftSlice[] = [];

  if (rewardHackFiles.length > 0) {
    const linkedClauseIds: string[] = [];
    for (const fp of rewardHackFiles) {
      const a = analyses.get(fp)!;
      if (a.bestClauseId && a.bestClauseScore >= SPEC_MATCH_THRESHOLD) {
        linkedClauseIds.push(a.bestClauseId);
      } else {
        for (const other of allFiles) {
          if (other.isTestFile) continue;
          if (isTestPairedWithSource(fp, other.filePath)) {
            const oa = analyses.get(other.filePath)!;
            if (oa.bestClauseId && oa.bestClauseScore >= SPEC_MATCH_THRESHOLD) {
              linkedClauseIds.push(oa.bestClauseId);
            }
          }
        }
      }
    }
    draftSlices.push({
      kind: 'reward_hack',
      primaryClauseId: linkedClauseIds[0] ?? null,
      specClauseIds: dedupe(linkedClauseIds),
      files: rewardHackFiles,
    });
  }

  const unmappedWholeFiles: string[] = [];

  if (specClauses.length > 0) {
    const assignedClause = new Map<string, string>();
    const forcedUnmapped = new Set<string>();

    for (const fp of candidateFiles) {
      const a = analyses.get(fp)!;
      const isSuspiciousBypass =
        SUSPICIOUS_SCOPE_CREEP_RE.test(fp) ||
        a.graphNode.symbols.some((s) => SUSPICIOUS_SCOPE_CREEP_RE.test(s));

      if (a.hasUnmappedAdversarial || (isSuspiciousBypass && a.bestClauseScore < 80)) {
        forcedUnmapped.add(fp);
        continue;
      }

      if (a.isSpecFile) {
        assignedClause.set(fp, a.bestClauseId ?? specClauses[0]!.id);
        continue;
      }

      if (a.bestClauseId && a.bestClauseScore >= SPEC_MATCH_THRESHOLD) {
        assignedClause.set(fp, a.bestClauseId);
      }
    }

    let changed = true;
    while (changed) {
      changed = false;
      for (const fp of candidateFiles) {
        if (assignedClause.has(fp) || forcedUnmapped.has(fp)) continue;
        const a = analyses.get(fp)!;

        if (a.file.isTestFile) {
          for (const [mappedFp, clauseId] of assignedClause) {
            const ma = analyses.get(mappedFp)!;
            if (!ma.file.isTestFile && isTestPairedWithSource(fp, mappedFp)) {
              assignedClause.set(fp, clauseId);
              changed = true;
              break;
            }
          }
          if (assignedClause.has(fp)) continue;
        }

        const domain = getFeatureDomainKey(fp);
        const neighbors = undirectedGraph.get(fp);
        if (neighbors) {
          for (const neighbor of neighbors) {
            const neighborClause = assignedClause.get(neighbor);
            if (!neighborClause) continue;
            if (getFeatureDomainKey(neighbor) === domain) {
              assignedClause.set(fp, neighborClause);
              changed = true;
              break;
            }
          }
        }
      }
    }

    const filesByClause = new Map<string, string[]>();
    for (const fp of candidateFiles) {
      const clauseId = assignedClause.get(fp);
      if (!clauseId) {
        unmappedWholeFiles.push(fp);
      } else {
        const list = filesByClause.get(clauseId) ?? [];
        list.push(fp);
        filesByClause.set(clauseId, list);
      }
    }

    for (const clause of specClauses) {
      const files = filesByClause.get(clause.id);
      if (!files || files.length === 0) continue;

      // Only attach secondary clauses with high precision (explicit fileHint or >=85% of best score)
      const clauseIds: string[] = [clause.id];
      for (const fp of files) {
        const a = analyses.get(fp)!;
        for (const [cid, sc] of a.clauseScores) {
          if (cid === clause.id) continue;
          const secondaryClause = clauseById.get(cid);
          const hasExplicitHint =
            secondaryClause?.fileHints.some((h) => scoreFileHintMatch(fp, h) >= 80) ?? false;
          if (hasExplicitHint || (sc >= 75 && sc >= a.bestClauseScore * 0.85)) {
            clauseIds.push(cid);
          }
        }
      }

      draftSlices.push({
        kind: 'mapped',
        primaryClauseId: clause.id,
        specClauseIds: dedupe(clauseIds),
        files,
      });
    }
  } else {
    const regularFiles: string[] = [];

    for (const fp of candidateFiles) {
      const a = analyses.get(fp)!;
      if (a.hasUnmappedAdversarial || SUSPICIOUS_SCOPE_CREEP_RE.test(fp)) {
        unmappedWholeFiles.push(fp);
      } else {
        regularFiles.push(fp);
      }
    }

    const regularSet = new Set(regularFiles);
    const adj = new Map<string, Set<string>>();
    for (const fp of regularFiles) {
      adj.set(fp, new Set<string>());
    }
    for (const fp of regularFiles) {
      const neighbors = undirectedGraph.get(fp);
      if (neighbors) {
        for (const n of neighbors) {
          if (regularSet.has(n)) {
            adj.get(fp)?.add(n);
            adj.get(n)?.add(fp);
          }
        }
      }
      for (const other of regularFiles) {
        if (fp === other) continue;
        if (
          getFeatureDomainKey(fp) === getFeatureDomainKey(other) ||
          isTestPairedWithSource(fp, other) ||
          isTestPairedWithSource(other, fp)
        ) {
          adj.get(fp)?.add(other);
          adj.get(other)?.add(fp);
        }
      }
    }

    const visited = new Set<string>();
    for (const fp of regularFiles) {
      if (visited.has(fp)) continue;
      const component: string[] = [];
      const queue = [fp];
      visited.add(fp);
      while (queue.length > 0) {
        const cur = queue.shift()!;
        component.push(cur);
        for (const n of adj.get(cur) ?? []) {
          if (!visited.has(n)) {
            visited.add(n);
            queue.push(n);
          }
        }
      }
      draftSlices.push({
        kind: 'unguided',
        primaryClauseId: null,
        specClauseIds: [],
        files: component,
        domainHint: getFeatureDomainKey(component[0] ?? fp),
      });
    }
  }

  // Combine whole unmapped files + hunk-level extracted unmapped scope creep hunks into one crisp `unmapped_scope` slice
  if (unmappedWholeFiles.length > 0 || extractedUnmappedHunks.length > 0) {
    const unmappedHunks: DiffHunk[] = [
      ...unmappedWholeFiles.flatMap((fp) => remainingHunksByFile.get(fp) ?? []),
      ...extractedUnmappedHunks,
    ];
    const unmappedFiles = dedupe([
      ...unmappedWholeFiles,
      ...extractedUnmappedHunks.map((h) => h.filePath),
    ]);
    draftSlices.push({
      kind: 'unmapped_scope',
      primaryClauseId: null,
      specClauseIds: [],
      files: unmappedFiles,
      explicitHunks: unmappedHunks,
    });
  }

  // 7. Merge excessive mapped/unguided slices down to MAX_TARGET_SLICES (preserving reward_hack & unmapped_scope)
  while (draftSlices.length > MAX_TARGET_SLICES) {
    const mergeableIndices: number[] = [];
    for (let i = 0; i < draftSlices.length; i++) {
      const s = draftSlices[i];
      if (s && (s.kind === 'mapped' || s.kind === 'unguided')) {
        mergeableIndices.push(i);
      }
    }
    if (mergeableIndices.length < 2) break;

    let bestPair: [number, number] = [mergeableIndices[0]!, mergeableIndices[1]!];
    let bestScore = -Infinity;

    for (let aIdx = 0; aIdx < mergeableIndices.length; aIdx++) {
      for (let bIdx = aIdx + 1; bIdx < mergeableIndices.length; bIdx++) {
        const i = mergeableIndices[aIdx]!;
        const j = mergeableIndices[bIdx]!;
        const score = computeCrossSliceAffinity(
          draftSlices[i]!,
          draftSlices[j]!,
          clauseById,
          depGraph
        );
        if (score > bestScore) {
          bestScore = score;
          bestPair = [i, j];
        }
      }
    }

    const [keepIdx, removeIdx] = bestPair;
    const keep = draftSlices[keepIdx]!;
    const remove = draftSlices[removeIdx]!;
    keep.files = dedupe([...keep.files, ...remove.files]);
    keep.specClauseIds = dedupe([...keep.specClauseIds, ...remove.specClauseIds]);
    draftSlices.splice(removeIdx, 1);
  }

  // 8. Split an overly monolithic single mapped slice on a large multi-domain PR if headroom permits
  if (draftSlices.length <= 2) {
    const bigIdx = draftSlices.findIndex(
      (s) => (s.kind === 'mapped' || s.kind === 'unguided') && s.files.length >= 6
    );
    if (bigIdx !== -1) {
      const big = draftSlices[bigIdx]!;
      const byDomain = new Map<string, string[]>();
      for (const fp of big.files) {
        const key = getFeatureDomainKey(fp);
        const list = byDomain.get(key) ?? [];
        list.push(fp);
        byDomain.set(key, list);
      }
      if (byDomain.size >= 2 && draftSlices.length - 1 + byDomain.size <= MAX_TARGET_SLICES) {
        const replacements: DraftSlice[] = [...byDomain.entries()].map(([domain, files]) => ({
          kind: big.kind,
          primaryClauseId: big.primaryClauseId,
          specClauseIds: [...big.specClauseIds],
          files,
          domainHint: domain,
        }));
        draftSlices.splice(bigIdx, 1, ...replacements);
      }
    }
  }

  // 9. Materialize final IntentSlice records
  const allTestFiles = allFiles.filter((f) => f.isTestFile).map((f) => f.filePath);

  const materialized = draftSlices.map((draft) => {
    const files = [...draft.files].sort();
    const hunks: DiffHunk[] = draft.explicitHunks
      ? [...draft.explicitHunks]
      : files.flatMap((fp) => remainingHunksByFile.get(fp) ?? []);

    const symbols: string[] = [];
    const languages = new Set<string>();
    const sliceTokens = new Set<string>();
    const sliceCheats: CheatFinding[] = [];
    const sliceAdvs: AdversarialFinding[] = [];
    const seenCheatIds = new Set<string>();
    const seenAdvIds = new Set<string>();

    for (const h of hunks) {
      symbols.push(...h.symbols);
      languages.add(h.language);
    }

    for (const cid of draft.specClauseIds) {
      const cl = clauseById.get(cid);
      if (cl) {
        for (const tok of splitIdentifierTokens(`${cl.title} ${cl.keywords.join(' ')}`)) {
          sliceTokens.add(tok);
        }
      }
    }

    for (const fp of files) {
      const a = analyses.get(fp)!;
      languages.add(a.file.language);
      for (const tok of a.pathTokens) sliceTokens.add(tok);
      for (const tok of a.symbolTokens) sliceTokens.add(tok);

      if (hunks.filter((h) => h.filePath === fp).every((h) => h.symbols.length === 0)) {
        symbols.push(...a.graphNode.symbols.slice(0, 6));
      }
      for (const c of a.cheatFindings) {
        if (!seenCheatIds.has(c.id)) {
          seenCheatIds.add(c.id);
          sliceCheats.push(c);
        }
      }

      if (draft.kind === 'unmapped_scope') {
        for (const adv of advByFile.get(fp) ?? []) {
          if (
            (!adv.specClauseId ||
              extractedUnmappedAdvIds.has(adv.id) ||
              unmappedWholeFiles.includes(fp)) &&
            !seenAdvIds.has(adv.id)
          ) {
            seenAdvIds.add(adv.id);
            sliceAdvs.push(adv);
          }
        }
      } else {
        for (const adv of a.adversarialFindings) {
          if (!seenAdvIds.has(adv.id)) {
            seenAdvIds.add(adv.id);
            sliceAdvs.push(adv);
          }
        }
      }
    }

    const additions = hunks.reduce((sum, h) => sum + h.additions, 0);
    const deletions = hunks.reduce((sum, h) => sum + h.deletions, 0);
    const uniqueSymbols = dedupe(symbols).slice(0, 24);

    const relatedTests: string[] = [];
    for (const fp of files) {
      const a = analyses.get(fp)!;
      if (a.file.isTestFile) {
        relatedTests.push(fp);
      } else {
        for (const tf of allTestFiles) {
          if (isTestPairedWithSource(tf, fp)) {
            relatedTests.push(tf);
          }
        }
      }
    }
    const uniqueRelatedTests = dedupe(relatedTests).sort();

    const matchedChecks = matchChecksToSlice(
      files,
      uniqueRelatedTests,
      sliceTokens,
      languages,
      checks,
      allFilePaths,
      draft.kind === 'reward_hack'
    );
    const checkNames = dedupe(matchedChecks.map((c) => c.name));
    const hasFailedCheck = matchedChecks.some(
      (c) => c.status === 'fail' || c.status === 'blocked'
    );
    const hasPassingCheck = matchedChecks.some((c) => c.status === 'pass');

    let status: IntentSliceStatus;
    if (draft.kind === 'reward_hack' || sliceCheats.length > 0) {
      status = 'reward_hack';
    } else if (draft.kind === 'unmapped_scope') {
      status = 'unmapped_scope';
    } else if (hasFailedCheck) {
      status = 'failed';
    } else if (sliceAdvs.length > 0) {
      status = 'needs_review';
    } else if (draft.specClauseIds.length > 0 && hasPassingCheck) {
      status = 'verified';
    } else {
      status = 'needs_review';
    }

    const touchesInvariant = draft.specClauseIds.some(
      (id) => clauseById.get(id)?.priority === 'invariant'
    );
    const churn = additions + deletions;
    let riskScore: number;
    if (status === 'reward_hack') {
      riskScore = Math.min(100, 96 + sliceCheats.length * 2);
    } else if (status === 'unmapped_scope') {
      riskScore = Math.min(95, 86 + sliceAdvs.length * 4 + Math.min(5, files.length));
    } else if (status === 'failed') {
      riskScore = Math.min(84, 75 + Math.min(9, Math.floor(churn / 40)));
    } else if (status === 'needs_review') {
      const advBoost = sliceAdvs.length * 12;
      const invBoost = touchesInvariant ? 8 : 0;
      const churnBoost = Math.min(12, Math.floor(churn / 35));
      riskScore = Math.min(82, 46 + advBoost + invBoost + churnBoost);
    } else {
      const invBoost = touchesInvariant ? 10 : 0;
      const churnBoost = Math.min(16, Math.floor(churn / 35));
      riskScore = Math.min(44, 12 + invBoost + churnBoost);
    }

    const importLinks: string[] = [];
    const sliceFileSet = new Set(files);
    for (const fp of files) {
      for (const target of depGraph.get(fp) ?? []) {
        if (sliceFileSet.has(target)) {
          importLinks.push(`${path.posix.basename(fp)} -> ${path.posix.basename(target)}`);
        }
      }
    }

    let title: string;
    let rationale: string;

    if (status === 'reward_hack') {
      const kinds = dedupe(sliceCheats.map((c) => c.kind)).join(', ');
      title =
        files.length === 1
          ? `Reward Hack Blocked — ${path.posix.basename(files[0]!)}`
          : 'Reward Hack Blocked — Tampered Tests & Assertions';
      const clauseNote =
        draft.specClauseIds.length > 0
          ? ` covering ${draft.specClauseIds.join(', ')}`
          : '';
      rationale = `Isolated ${sliceCheats.length} anti-cheat finding(s) (${kinds}) across ${files.length} test/fixture file(s)${clauseNote}. Read-only split-brain verification flags test tampering before merge.`;
    } else if (status === 'unmapped_scope') {
      title = 'Unmapped Scope Creep — Review First!';
      const advNote =
        sliceAdvs.length > 0
          ? ` Carries ${sliceAdvs.length} adversarial finding(s): ${sliceAdvs.map((a) => a.title).join('; ')}.`
          : '';
      rationale = `No SPEC.md clause matched ${hunks.length} hunk(s) across ${files.length} file(s) (${files.map((f) => path.posix.basename(f)).join(', ')}). Isolated for immediate human security and scope review.${advNote}`;
    } else if (draft.primaryClauseId && clauseById.has(draft.primaryClauseId)) {
      const primary = clauseById.get(draft.primaryClauseId)!;
      const suffix =
        draft.domainHint &&
        draftSlices.filter((d) => d.primaryClauseId === draft.primaryClauseId).length > 1
          ? ` (${humanizeDomainLabel(draft.domainHint)})`
          : draft.specClauseIds.length > 1
            ? ` (+${draft.specClauseIds.length - 1})`
            : '';
      title = `${primary.id}: ${primary.title}${suffix}`;
      const reasons: string[] = [
        `Mapped to ${draft.specClauseIds.join(', ')} (${primary.section}).`,
      ];
      if (importLinks.length > 0) {
        reasons.push(`Connected via AST imports (${importLinks.slice(0, 3).join(', ')}).`);
      }
      if (uniqueRelatedTests.length > 0) {
        reasons.push(
          `Paired with ${uniqueRelatedTests.length} test file(s) (${uniqueRelatedTests
            .slice(0, 2)
            .map((t) => path.posix.basename(t))
            .join(', ')}).`
        );
      }
      if (sliceAdvs.length > 0) {
        reasons.push(`Flagged by ${sliceAdvs.length} adversarial invariant finding(s).`);
      }
      rationale = reasons.join(' ');
    } else {
      const domain = humanizeDomainLabel(
        draft.domainHint ?? getFeatureDomainKey(files[0] ?? 'changes')
      );
      title = `${domain} Changes`;
      const reasons: string[] = [
        `Grouped ${files.length} file(s) by AST import graph and directory cohesion under ${domain}.`,
      ];
      if (importLinks.length > 0) {
        reasons.push(`Imports: ${importLinks.slice(0, 3).join(', ')}.`);
      }
      if (uniqueRelatedTests.length > 0) {
        reasons.push(
          `Related tests: ${uniqueRelatedTests
            .slice(0, 2)
            .map((t) => path.posix.basename(t))
            .join(', ')}.`
        );
      }
      rationale = reasons.join(' ');
    }

    const firstClauseIdx =
      draft.primaryClauseId !== null
        ? (clauseOrderIndex.get(draft.primaryClauseId) ?? 999)
        : 999;

    return {
      status,
      riskScore,
      firstClauseIdx,
      firstFile: files[0] ?? '',
      sliceDraft: {
        title,
        rationale,
        status,
        specClauseIds: draft.specClauseIds,
        files,
        hunks,
        additions,
        deletions,
        symbols: uniqueSymbols,
        relatedTestFiles: uniqueRelatedTests,
        cheatFindingIds: sliceCheats.map((c) => c.id),
        adversarialFindingIds: sliceAdvs.map((a) => a.id),
        checkNames,
        riskScore,
      },
    };
  });

  // 10. Deterministic reviewer-triage ordering:
  //     reward_hack -> unmapped_scope -> failed -> needs_review -> verified
  const STATUS_PRIORITY: Record<IntentSliceStatus, number> = {
    reward_hack: 0,
    unmapped_scope: 1,
    failed: 2,
    needs_review: 3,
    verified: 4,
  };

  materialized.sort((a, b) => {
    const pDiff = STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status];
    if (pDiff !== 0) return pDiff;
    if (a.status === 'verified' || a.status === 'needs_review') {
      if (a.firstClauseIdx !== b.firstClauseIdx) {
        return a.firstClauseIdx - b.firstClauseIdx;
      }
    }
    if (b.riskScore !== a.riskScore) return b.riskScore - a.riskScore;
    return a.firstFile.localeCompare(b.firstFile);
  });

  return materialized.map((item, order) =>
    IntentSliceSchema.parse({
      id: `slice-${order + 1}`,
      order,
      ...item.sliceDraft,
    })
  );
}
