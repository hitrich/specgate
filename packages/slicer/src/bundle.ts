import {
  ReviewBundleSchema,
  SPECGATE_SCHEMA_VERSION,
  parseSpecMarkdown,
  type FlatFile,
  type IntentSlice,
  type ReviewBundle,
  type ReviewBundleMode,
  type SpecClause,
  type VerificationReceipt,
} from '@specgate/core';
import { annotateHunkSymbols } from './ast-graph.js';
import { buildIntentSlices } from './cluster.js';
import { parseUnifiedDiff, type ParsedDiff } from './diff-parser.js';

export interface BuildReviewBundleOptions {
  mode: ReviewBundleMode;
  title: string;
  author: string;
  baseBranch: string;
  headBranch: string;
  prNumber?: number;
  prUrl?: string;
  generatedAt?: string;
  diffText: string;
  specPath?: string | null;
  specRaw?: string | null;
  specClauses?: SpecClause[];
  fileContents?: Record<string, string>;
  receipt: VerificationReceipt;
}

export interface ReviewTimeEstimate {
  flatReviewEstimateMin: number;
  slicedReviewEstimateMin: number;
}

function roundToTenth(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Computes grounded, honest review-time estimates comparing an unsorted flat PR diff
 * against SpecGate's risk-ordered, verifier-backed Intent Slices.
 */
export function estimateReviewTimes(
  parsedDiff: ParsedDiff,
  slices: IntentSlice[]
): ReviewTimeEstimate {
  const totalLines = parsedDiff.stats.additions + parsedDiff.stats.deletions;
  const filesChanged = parsedDiff.stats.filesChanged;

  if (totalLines === 0 && filesChanged === 0) {
    return {
      flatReviewEstimateMin: 0,
      slicedReviewEstimateMin: 0,
    };
  }

  // Flat PR review: ~28 changed LOC/min + 0.65 min context-switching overhead per unsorted file
  const flatRaw = totalLines / 28 + filesChanged * 0.65;
  const flatReviewEstimateMin = roundToTenth(Math.max(1, flatRaw));

  // Sliced review: full human scrutiny on high-risk/unmapped slices, streamlined spec confirmation on verified slices
  let slicedRaw = 0;
  for (const slice of slices) {
    const sliceLines = slice.additions + slice.deletions;
    if (
      slice.status === 'reward_hack' ||
      slice.status === 'unmapped_scope' ||
      slice.status === 'failed'
    ) {
      slicedRaw += sliceLines / 24 + 0.6;
    } else if (slice.status === 'needs_review') {
      slicedRaw += sliceLines / 40 + 0.45;
    } else {
      // Verified by OS-sandboxed checks & anchored to SPEC.md clauses
      slicedRaw += sliceLines / 85 + 0.35;
    }
  }

  const boundedSliced = Math.min(flatReviewEstimateMin, Math.max(0.5, slicedRaw));
  return {
    flatReviewEstimateMin,
    slicedReviewEstimateMin: roundToTenth(boundedSliced),
  };
}

export function buildReviewBundle(opts: BuildReviewBundleOptions): ReviewBundle {
  const parsedDiff = parseUnifiedDiff(opts.diffText);
  const specRaw = opts.specRaw ?? null;
  const specPath = opts.specPath ?? (specRaw ? 'SPEC.md' : null);
  const specClauses =
    opts.specClauses ?? (specRaw ? parseSpecMarkdown(specRaw) : []);

  const slices = buildIntentSlices({
    parsedDiff,
    specClauses,
    cheatFindings: opts.receipt.cheatFindings,
    adversarialFindings: opts.receipt.adversarialFindings,
    checks: opts.receipt.checks,
    fileContents: opts.fileContents,
  });

  // Enrich flatFiles with AST-annotated hunks so flat mode also carries accurate symbols
  const annotatedHunks = annotateHunkSymbols(parsedDiff.hunks, opts.fileContents);
  const annotatedById = new Map(annotatedHunks.map((h) => [h.id, h]));
  const flatFiles: FlatFile[] = parsedDiff.files.map((file) => ({
    ...file,
    hunks: file.hunks.map((h) => annotatedById.get(h.id) ?? h),
  }));

  const { flatReviewEstimateMin, slicedReviewEstimateMin } = estimateReviewTimes(
    parsedDiff,
    slices
  );

  const unmappedCount = slices.filter((s) => s.status === 'unmapped_scope').length;
  const rewardHackCount = opts.receipt.cheatFindings.length;

  return ReviewBundleSchema.parse({
    schemaVersion: SPECGATE_SCHEMA_VERSION,
    mode: opts.mode,
    title: opts.title,
    ...(opts.prNumber !== undefined ? { prNumber: opts.prNumber } : {}),
    ...(opts.prUrl !== undefined ? { prUrl: opts.prUrl } : {}),
    author: opts.author,
    baseBranch: opts.baseBranch,
    headBranch: opts.headBranch,
    generatedAt: opts.generatedAt ?? new Date().toISOString(),
    specPath,
    specRaw,
    specClauses,
    stats: {
      filesChanged: parsedDiff.stats.filesChanged,
      additions: parsedDiff.stats.additions,
      deletions: parsedDiff.stats.deletions,
      totalHunks: parsedDiff.stats.totalHunks,
      slicesCount: slices.length,
      rewardHackCount,
      unmappedCount,
      flatReviewEstimateMin,
      slicedReviewEstimateMin,
    },
    slices,
    flatFiles,
    receipt: opts.receipt,
  });
}
