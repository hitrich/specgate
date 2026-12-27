/**
 * Complete 22-file FastAPI + React/TypeScript Billing & Auth Migration PR (#482)
 * for SpecGate's interactive showcase and end-to-end verification tests.
 */

import { BACKEND_LEDGER_FILES } from './pr-files/backend-ledger.js';
import { BACKEND_METERING_AUTH_FILES } from './pr-files/backend-metering-auth.js';
import { FRONTEND_BILLING_FILES } from './pr-files/frontend-billing.js';
import {
  DEMO_MUTATED_BILLING_SPEC_TS,
  DEMO_ORIGINAL_BILLING_SPEC_TS,
  TEST_SUITE_FILES,
} from './pr-files/test-suites.js';
import {
  computeCorpusTotals,
  computeHunk,
  renderUnifiedDiff,
  type ComputedHunk,
  type RawDiffFile,
  type RawDiffHunk,
  type SliceTag,
} from './pr-files/types.js';

export type { ComputedHunk, RawDiffFile, RawDiffHunk, SliceTag };
export {
  computeCorpusTotals,
  computeHunk,
  renderUnifiedDiff,
  DEMO_ORIGINAL_BILLING_SPEC_TS,
  DEMO_MUTATED_BILLING_SPEC_TS,
};

export const DEMO_PR_META = {
  repoName: 'acme-cloud/billing-platform',
  title: 'feat(billing): migrate seat metering to usage-ledger with idempotent webhook sync',
  prNumber: 482,
  prUrl: 'https://github.com/acme-cloud/billing-platform/pull/482',
  author: 'claude-code[bot] + dev',
  baseBranch: 'main',
  headBranch: 'feat/billing-usage-ledger',
  baseSha: 'a4f912c8e7013b5c9f10248d7e6c3a1108f542d9',
  headSha: '7c3e91b40d22f8a165b3c90e4471a2d88f01c6be',
  generatedAt: '2026-04-12T18:42:10.000Z',
} as const;

/** All 22 modified/added files in canonical PR order. */
export const DEMO_RAW_FILES: RawDiffFile[] = [
  ...BACKEND_LEDGER_FILES,
  ...BACKEND_METERING_AUTH_FILES,
  ...FRONTEND_BILLING_FILES,
  ...TEST_SUITE_FILES,
];

/** Deterministic, git-valid unified diff covering all 22 files. */
export const DEMO_RAW_DIFF: string = renderUnifiedDiff(DEMO_RAW_FILES);

/** Summary counts computed straight from the 22-file unified diff. */
export const DEMO_CORPUS_TOTALS = computeCorpusTotals(DEMO_RAW_FILES);
