import { SpecClauseSchema, type SpecClause, type SpecPriority } from './schema.js';

export interface ParsedSpecDocument {
  title: string | null;
  clauses: SpecClause[];
}

interface RawClauseDraft {
  id: string;
  rawTitle: string;
  section: string;
  lines: string[];
  headingLevel: number | null;
  bulletIndent: number | null;
}

const HEADING_RE = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const BULLET_RE = /^(\s*)(?:[-*+]|\d+\.)\s+(?:\[([ xX])\]\s+)?(.+)$/;
const FENCE_RE = /^\s*(```|~~~)/;

// Matches explicit requirement/clause IDs at start of a heading or bullet item:
// e.g. "SG-01: ...", "[BILL-01] ...", "**AUTH-01** (Invariant): ...", "`FR-001` — ..."
const LEADING_CLAUSE_ID_RE =
  /^(?:\*\*|__|`|\[)?([A-Z][A-Z0-9]{1,7}-\d{1,4})(?:\*\*|__|`|\]|\))?(?:\s*(?:\(([^)]+)\)|\[([^\]]+)\]))?\s*(?:[:—–-]\s*|\s+)(.*)$/;

const EXPLICIT_PRIORITY_TAG_RE =
  /(?:^|[\s(])(?:\(|\[|priority\s*:\s*)(invariant|must|should)(?:\)|\])?(?:$|[\s:.,;-])/i;

const KNOWN_FILE_EXT_RE =
  /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs|py|sql|go|rs|java|kt|rb|php|cs|cpp|c|h|hpp|md|mdx|json|ya?ml|toml|css|scss|html|sh|bash|zsh|prisma|graphql|gql|proto|\*)$/i;

const KNOWN_ROOT_DIRS_RE =
  /^(?:packages|apps|src|backend|frontend|tests?|docs|migrations|scripts|lib|server|client|services|cmd|internal|pkg|api|web|mobile|infra|config)\//i;

const BOILERPLATE_SECTIONS = new Set([
  'overview',
  'summary',
  'introduction',
  'background',
  'context',
  'table of contents',
  'toc',
  'glossary',
  'references',
  'metadata',
  'notes',
  'changelog',
  'appendix',
  'non-goals',
  'out of scope',
]);

const STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'that',
  'this',
  'with',
  'from',
  'into',
  'onto',
  'must',
  'should',
  'shall',
  'will',
  'would',
  'could',
  'when',
  'where',
  'while',
  'without',
  'within',
  'every',
  'each',
  'have',
  'has',
  'had',
  'been',
  'being',
  'are',
  'was',
  'were',
  'not',
  'never',
  'always',
  'only',
  'also',
  'than',
  'then',
  'them',
  'they',
  'their',
  'there',
  'these',
  'those',
  'about',
  'after',
  'before',
  'under',
  'over',
  'between',
  'through',
  'across',
  'against',
  'using',
  'used',
  'uses',
  'file',
  'files',
  'hints',
  'hint',
  'spec',
  'clause',
  'system',
  'user',
  'users',
  'data',
  'item',
  'items',
  'value',
  'values',
  'state',
  'mode',
  'type',
  'types',
  'such',
  'any',
  'all',
  'can',
  'may',
  'via',
  'per',
  'non',
  'new',
  'old',
  'one',
  'two',
  'both',
  'more',
  'most',
  'same',
  'other',
  'some',
  'make',
  'made',
  'ensure',
  'allow',
  'allows',
  'allowed',
  'return',
  'returns',
  'must',
  'should',
  'invariant',
]);

function stripInlineMarkdown(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanClauseTitle(raw: string): string {
  let cleaned = stripInlineMarkdown(raw)
    .replace(/\s*(?:\(|\[)(?:MUST|SHOULD|INVARIANT|REQUIRED|P[0-3])(?:\)|\])$/i, '')
    .replace(/^\s*(?:\(|\[)(?:MUST|SHOULD|INVARIANT|REQUIRED|P[0-3])(?:\)|\])\s*[:—–-]?\s*/i, '')
    .replace(/^[:—–-]+\s*/, '')
    .trim();

  // If the "title" is actually a full sentence followed by an em-dash or colon subtitle, keep it readable.
  if (cleaned.length > 140) {
    const splitMatch = cleaned.match(/^([^.?!;:]{12,120})[.?!;:]/);
    if (splitMatch?.[1]) {
      cleaned = splitMatch[1].trim();
    }
  }
  return cleaned;
}

function detectPriority(
  id: string,
  tagHint: string | undefined,
  rawTitle: string,
  body: string
): SpecPriority {
  if (tagHint) {
    const normalized = tagHint.trim().toLowerCase();
    if (normalized === 'invariant' || normalized.includes('invariant')) {
      return 'invariant';
    }
    if (normalized === 'should') {
      return 'should';
    }
    if (normalized === 'must' || normalized === 'required' || normalized === 'shall') {
      return 'must';
    }
  }

  const headerTagMatch = rawTitle.match(EXPLICIT_PRIORITY_TAG_RE);
  if (headerTagMatch?.[1]) {
    const matched = headerTagMatch[1].toLowerCase();
    if (matched === 'invariant') return 'invariant';
    if (matched === 'should') return 'should';
    if (matched === 'must') return 'must';
  }

  const bodyTagMatch = body.match(/\bpriority\s*:\s*(invariant|must|should)\b/i);
  if (bodyTagMatch?.[1]) {
    const matched = bodyTagMatch[1].toLowerCase();
    if (matched === 'invariant') return 'invariant';
    if (matched === 'should') return 'should';
    if (matched === 'must') return 'must';
  }

  if (/^INV-/i.test(id)) {
    return 'invariant';
  }

  const combined = `${rawTitle}\n${body}`;
  if (
    /\b(?:security\s+invariant|invariant|must\s+never|never\s+allow|strictly\s+forbid(?:den)?)\b/i.test(
      combined
    )
  ) {
    return 'invariant';
  }

  const hasMust = /\b(?:MUST|SHALL|REQUIRED)\b/.test(combined);
  const hasShould = /\b(?:SHOULD|RECOMMENDED)\b/.test(combined);
  if (hasShould && !hasMust) {
    return 'should';
  }

  return 'must';
}

function normalizeCandidatePath(raw: string): string | null {
  let candidate = raw
    .trim()
    .replace(/^[(`'"[\s]+/, '')
    .replace(/[)`'"\],;:.!?]+$/, '');

  // Preserve glob stars at the end (e.g. `backend/app/billing/*.py` or `packages/verifier/**`)
  const globMatch = raw.trim().match(/^`?([A-Za-z0-9_./*-]+(?:\*\*|\*\.[A-Za-z0-9]+))`?[,;:.!?)]*$/);
  if (globMatch?.[1]) {
    candidate = globMatch[1];
  }

  if (!candidate || candidate.length < 3 || candidate.length > 160) {
    return null;
  }

  // Exclude URLs, scoped npm packages, CLI commands, API routes, and line-numbered errors
  if (
    /^(?:https?:\/\/|mailto:|file:\/\/|@|\/api\/|\/v\d+\/)/i.test(candidate) ||
    /\s/.test(candidate)
  ) {
    return null;
  }

  // Strip optional `:line` or `:line:col` suffix
  candidate = candidate.replace(/:\d+(?::\d+)?$/, '');
  candidate = candidate.replace(/^\.\//, '');

  if (candidate.startsWith('/')) {
    return null;
  }

  const hasSlash = candidate.includes('/');
  const hasKnownExt = KNOWN_FILE_EXT_RE.test(candidate);
  const hasKnownRoot = KNOWN_ROOT_DIRS_RE.test(candidate);
  const isGlobDir = hasSlash && candidate.endsWith('/**');

  // Avoid treating plain prose like "int64/Decimal" or "React/TypeScript" as a file path
  if (!hasKnownExt && !hasKnownRoot && !isGlobDir) {
    return null;
  }

  // If no slash, require an explicit known file extension and no uppercase-only acronym like "A.B"
  if (!hasSlash && !/^[A-Za-z0-9._-]+\.[A-Za-z0-9]{1,8}$/.test(candidate)) {
    return null;
  }

  // Reject version strings like "v1.0.0" or decimals like "19.99"
  if (/^v?\d+(?:\.\d+)+$/i.test(candidate)) {
    return null;
  }

  return candidate;
}

function extractFileHints(text: string): string[] {
  const hints: string[] = [];
  const seen = new Set<string>();

  const add = (raw: string) => {
    const normalized = normalizeCandidatePath(raw);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      hints.push(normalized);
    }
  };

  // 1. Backticked tokens first (highest precision)
  for (const match of text.matchAll(/`([^`\n]+)`/g)) {
    const token = match[1]?.trim();
    if (!token) continue;
    // Split space-separated tokens inside backticks only if none look like prose
    if (!token.includes(' ')) {
      add(token);
    }
  }

  // 2. Inline path-like tokens across the body
  for (const match of text.matchAll(/(?:^|[\s(,;:])([A-Za-z0-9._-]+(?:\/[A-Za-z0-9._*-]+)+|[A-Za-z0-9._-]+\.(?:ts|tsx|js|jsx|py|sql|go|rs|md|json|yaml|yml|css|html|toml|sh))/g)) {
    const token = match[1];
    if (token) {
      add(token);
    }
  }

  return hints;
}

function extractKeywords(id: string, title: string, body: string, fileHints: string[]): string[] {
  const keywords: string[] = [];
  const seen = new Set<string>();
  const hintSet = new Set(fileHints.map((h) => h.toLowerCase()));
  const idLower = id.toLowerCase();

  const pushKeyword = (token: string) => {
    const normalized = token.trim().toLowerCase();
    if (
      normalized.length < 3 ||
      normalized.length > 48 ||
      seen.has(normalized) ||
      normalized === idLower ||
      STOPWORDS.has(normalized) ||
      /^\d+$/.test(normalized)
    ) {
      return;
    }
    seen.add(normalized);
    keywords.push(normalized);
  };

  const combined = `${title}\n${body}`;

  // 1. Backticked code identifiers (functions, headers, types, error codes, routes)
  for (const match of combined.matchAll(/`([^`\n]{2,64})`/g)) {
    const raw = match[1]?.trim();
    if (!raw) continue;
    if (hintSet.has(raw.toLowerCase())) continue;

    // Extract clean identifier tokens inside backticks
    if (/^[A-Za-z_][A-Za-z0-9_.-]{1,48}$/.test(raw) && !raw.includes('/')) {
      pushKeyword(raw);
    } else {
      for (const sub of raw.matchAll(/[A-Za-z][A-Za-z0-9_-]{2,40}/g)) {
        if (sub[0]) pushKeyword(sub[0]);
      }
    }
  }

  // 2. High-signal words from title, then body (strip file paths first to avoid noise)
  const stripped = stripInlineMarkdown(combined).replace(/`[^`\n]+`/g, ' ');
  for (const match of stripped.matchAll(/[A-Za-z][A-Za-z0-9_-]{2,40}/g)) {
    const word = match[0];
    if (!word) continue;
    if (hintSet.has(word.toLowerCase())) continue;
    pushKeyword(word);
    if (keywords.length >= 24) break;
  }

  return keywords.slice(0, 24);
}

function finalizeDraft(draft: RawClauseDraft, tagHint?: string): SpecClause {
  const body = draft.lines
    .join('\n')
    .replace(/^\n+/, '')
    .replace(/\n+$/, '')
    .trim();

  const title = cleanClauseTitle(draft.rawTitle) || draft.id;
  const priority = detectPriority(draft.id, tagHint, draft.rawTitle, body);
  const fullText = `${draft.rawTitle}\n${body}`;
  const fileHints = extractFileHints(fullText);
  const keywords = extractKeywords(draft.id, title, body, fileHints);

  return SpecClauseSchema.parse({
    id: draft.id,
    title,
    body: body || title,
    section: draft.section || 'General',
    priority,
    keywords,
    fileHints,
  });
}

function parseFallbackClauses(lines: string[]): { title: string | null; clauses: SpecClause[] } {
  let docTitle: string | null = null;
  let currentSection = 'General';
  let inFence = false;
  let seq = 1;

  const sections: Array<{ section: string; title: string; lines: string[] }> = [];
  let activeSection: { section: string; title: string; lines: string[] } | null = null;

  const flushSection = () => {
    if (!activeSection) return;
    const bodyText = activeSection.lines.join('\n').trim();
    const lowerTitle = activeSection.title.toLowerCase();
    if (bodyText.length > 0 && !BOILERPLATE_SECTIONS.has(lowerTitle)) {
      sections.push(activeSection);
    }
    activeSection = null;
  };

  for (const line of lines) {
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      activeSection?.lines.push(line);
      continue;
    }

    if (!inFence) {
      const heading = line.match(HEADING_RE);
      if (heading) {
        const level = heading[1]?.length ?? 1;
        const text = stripInlineMarkdown(heading[2] ?? '');
        if (level === 1 && !docTitle) {
          docTitle = text;
          continue;
        }
        flushSection();
        if (level === 2) {
          currentSection = text;
        }
        if (!BOILERPLATE_SECTIONS.has(text.toLowerCase())) {
          activeSection = {
            section: level === 2 ? text : currentSection,
            title: text,
            lines: [],
          };
        }
        continue;
      }
    }

    if (activeSection) {
      activeSection.lines.push(line);
    }
  }
  flushSection();

  if (sections.length > 0) {
    const clauses = sections.map((sec) => {
      const id = `SPEC-${String(seq++).padStart(2, '0')}`;
      return finalizeDraft({
        id,
        rawTitle: sec.title,
        section: sec.section,
        lines: sec.lines,
        headingLevel: null,
        bulletIndent: null,
      });
    });
    return { title: docTitle, clauses };
  }

  // Last resort: extract standalone checklist items (`- [ ] ...`)
  const clauses: SpecClause[] = [];
  inFence = false;
  for (const line of lines) {
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    const bullet = line.match(/^(\s*)[-*+]\s+\[([ xX])\]\s+(.+)$/);
    if (bullet?.[3]) {
      const itemText = bullet[3].trim();
      const id = `SPEC-${String(seq++).padStart(2, '0')}`;
      clauses.push(
        finalizeDraft({
          id,
          rawTitle: itemText,
          section: currentSection,
          lines: [itemText],
          headingLevel: null,
          bulletIndent: null,
        })
      );
    }
  }

  return { title: docTitle, clauses };
}

export function parseSpecDocument(markdown: string): ParsedSpecDocument {
  if (!markdown || !markdown.trim()) {
    return { title: null, clauses: [] };
  }

  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  let docTitle: string | null = null;
  let currentSection = 'General';
  let inFence = false;

  const clauses: SpecClause[] = [];
  const seenIds = new Set<string>();
  let activeDraft: RawClauseDraft | null = null;
  let activeTagHint: string | undefined;

  const flushDraft = () => {
    if (!activeDraft) return;
    if (!seenIds.has(activeDraft.id)) {
      seenIds.add(activeDraft.id);
      clauses.push(finalizeDraft(activeDraft, activeTagHint));
    }
    activeDraft = null;
    activeTagHint = undefined;
  };

  for (const line of lines) {
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      if (activeDraft) {
        activeDraft.lines.push(line);
      }
      continue;
    }

    if (!inFence) {
      const headingMatch = line.match(HEADING_RE);
      if (headingMatch) {
        const level = headingMatch[1]?.length ?? 1;
        const headingText = (headingMatch[2] ?? '').trim();

        const clauseMatch = headingText.match(LEADING_CLAUSE_ID_RE);
        if (clauseMatch?.[1]) {
          flushDraft();
          const id = clauseMatch[1];
          const tagHint = clauseMatch[2] ?? clauseMatch[3];
          const rest = (clauseMatch[4] ?? '').trim();
          activeTagHint = tagHint;
          activeDraft = {
            id,
            rawTitle: rest || id,
            section: currentSection,
            lines: [],
            headingLevel: level,
            bulletIndent: null,
          };
          continue;
        }

        // Non-clause heading closes any active clause of equal or deeper level (or bullet clause)
        if (
          activeDraft &&
          (activeDraft.headingLevel === null || level <= activeDraft.headingLevel)
        ) {
          flushDraft();
        }

        const cleanHeading = stripInlineMarkdown(headingText);
        if (level === 1 && !docTitle) {
          docTitle = cleanHeading;
        } else if (cleanHeading) {
          currentSection = cleanHeading;
        }
        continue;
      }

      const bulletMatch = line.match(BULLET_RE);
      if (bulletMatch) {
        const indent = bulletMatch[1]?.length ?? 0;
        const itemText = (bulletMatch[3] ?? '').trim();
        const clauseMatch = itemText.match(LEADING_CLAUSE_ID_RE);

        if (clauseMatch?.[1]) {
          flushDraft();
          const id = clauseMatch[1];
          const tagHint = clauseMatch[2] ?? clauseMatch[3];
          const rest = (clauseMatch[4] ?? '').trim();

          // Split "Short Title: body details" or "Short Title (detail)..." cleanly
          let rawTitle = rest || id;
          const initialLines: string[] = [];

          const colonSplit = rest.match(/^([^:]{4,90}):\s+(.+)$/);
          const dashSplit = rest.match(/^([^—–]{4,90})\s+[—–]\s+(.+)$/);
          if (colonSplit?.[1] && colonSplit[2]) {
            rawTitle = colonSplit[1].trim();
            initialLines.push(colonSplit[2].trim());
          } else if (dashSplit?.[1] && dashSplit[2]) {
            rawTitle = dashSplit[1].trim();
            initialLines.push(dashSplit[2].trim());
          } else if (rest) {
            initialLines.push(rest);
          }

          activeTagHint = tagHint;
          activeDraft = {
            id,
            rawTitle,
            section: currentSection,
            lines: initialLines,
            headingLevel: null,
            bulletIndent: indent,
          };
          continue;
        }

        // If we are inside a bullet clause and hit an unindented sibling non-clause bullet,
        // stop attaching unless it's indented under the bullet clause.
        if (
          activeDraft &&
          activeDraft.bulletIndent !== null &&
          indent <= activeDraft.bulletIndent
        ) {
          flushDraft();
          continue;
        }
      }
    }

    if (activeDraft) {
      // If we are inside a bullet clause, keep indented continuation lines and blank lines until
      // non-indented prose appears.
      if (
        activeDraft.bulletIndent !== null &&
        line.trim().length > 0 &&
        !inFence
      ) {
        const leadingSpaces = line.match(/^(\s*)/)?.[1]?.length ?? 0;
        if (leadingSpaces <= activeDraft.bulletIndent) {
          flushDraft();
          continue;
        }
      }
      activeDraft.lines.push(line);
    }
  }

  flushDraft();

  if (clauses.length === 0) {
    return parseFallbackClauses(lines);
  }

  return { title: docTitle, clauses };
}

export function parseSpecMarkdown(markdown: string): SpecClause[] {
  return parseSpecDocument(markdown).clauses;
}
