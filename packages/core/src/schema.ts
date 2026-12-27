import { z } from 'zod';

export const SPECGATE_SCHEMA_VERSION = '1.0.0' as const;

const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;

export const SpecPrioritySchema = z.enum(['must', 'should', 'invariant']);
export type SpecPriority = z.infer<typeof SpecPrioritySchema>;

export const SpecClauseSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  body: z.string(),
  section: z.string(),
  priority: SpecPrioritySchema,
  keywords: z.array(z.string()),
  fileHints: z.array(z.string()),
});
export type SpecClause = z.infer<typeof SpecClauseSchema>;

export const DiffLineTypeSchema = z.enum(['context', 'add', 'del']);
export type DiffLineType = z.infer<typeof DiffLineTypeSchema>;

export const DiffLineSchema = z.object({
  type: DiffLineTypeSchema,
  content: z.string(),
  oldLine: z.number().int().nonnegative().nullable(),
  newLine: z.number().int().nonnegative().nullable(),
});
export type DiffLine = z.infer<typeof DiffLineSchema>;

export const DiffHunkSchema = z.object({
  id: z.string().min(1),
  filePath: z.string().min(1),
  oldFilePath: z.string().min(1).optional(),
  language: z.string().min(1),
  header: z.string(),
  oldStart: z.number().int().nonnegative(),
  oldLines: z.number().int().nonnegative(),
  newStart: z.number().int().nonnegative(),
  newLines: z.number().int().nonnegative(),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  symbols: z.array(z.string()),
  lines: z.array(DiffLineSchema),
  isTestFile: z.boolean(),
  isSpecFile: z.boolean(),
});
export type DiffHunk = z.infer<typeof DiffHunkSchema>;

export const SeveritySchema = z.enum(['critical', 'high', 'medium']);
export type Severity = z.infer<typeof SeveritySchema>;

export const CheatFindingKindSchema = z.enum([
  'deleted_assertion',
  'weakened_assertion',
  'skipped_test',
  'lowered_threshold',
  'mutated_fixture',
  'hardcoded_bypass',
  'readonly_violation',
]);
export type CheatFindingKind = z.infer<typeof CheatFindingKindSchema>;

export const CheatFindingSchema = z
  .object({
    id: z.string().min(1),
    severity: SeveritySchema,
    kind: CheatFindingKindSchema,
    filePath: z.string().min(1),
    line: z.number().int().nonnegative(),
    symbol: z.string().optional(),
    beforeSnippet: z.string(),
    afterSnippet: z.string(),
    message: z.string().min(1),
    blockedByReadOnlyMount: z.boolean(),
    osError: z.string().optional(),
  })
  .strict();
export type CheatFinding = z.infer<typeof CheatFindingSchema>;

export const AdversarialFindingSchema = z
  .object({
    id: z.string().min(1),
    severity: SeveritySchema,
    specClauseId: z.string().optional(),
    filePaths: z.array(z.string().min(1)),
    title: z.string().min(1),
    invariantViolated: z.string().min(1),
    evidence: z.string().min(1),
    recommendation: z.string().min(1),
  })
  .strict();
export type AdversarialFinding = z.infer<typeof AdversarialFindingSchema>;

export const SandboxModeSchema = z.enum([
  'docker-ro',
  'bwrap-ro',
  'worktree-ro-fallback',
]);
export type SandboxMode = z.infer<typeof SandboxModeSchema>;

export const CheckStatusSchema = z.enum(['pass', 'fail', 'blocked', 'skipped']);
export type CheckStatus = z.infer<typeof CheckStatusSchema>;

export const CheckResultSchema = z
  .object({
    name: z.string().min(1),
    command: z.string().min(1),
    status: CheckStatusSchema,
    exitCode: z.number().int(),
    durationMs: z.number().nonnegative(),
    summary: z.string(),
    stdoutSnippet: z.string().optional(),
    stderrSnippet: z.string().optional(),
  })
  .strict();
export type CheckResult = z.infer<typeof CheckResultSchema>;

export const ReceiptVerdictSchema = z.enum([
  'VERIFIED',
  'REWARD_HACK_BLOCKED',
  'FAILED',
]);
export type ReceiptVerdict = z.infer<typeof ReceiptVerdictSchema>;

export const SandboxInfoSchema = z
  .object({
    mode: SandboxModeSchema,
    readOnlyPaths: z.array(z.string()),
    isolationVerified: z.boolean(),
    osProof: z.string(),
  })
  .strict();
export type SandboxInfo = z.infer<typeof SandboxInfoSchema>;

export const ReceiptSummarySchema = z
  .object({
    filesChanged: z.number().int().nonnegative(),
    additions: z.number().int().nonnegative(),
    deletions: z.number().int().nonnegative(),
    slicesTotal: z.number().int().nonnegative(),
    unmappedSlices: z.number().int().nonnegative(),
    testsTouched: z.number().int().nonnegative(),
    cheatCount: z.number().int().nonnegative(),
    durationMs: z.number().nonnegative(),
  })
  .strict();
export type ReceiptSummary = z.infer<typeof ReceiptSummarySchema>;

export const ReceiptSignatureSchema = z
  .object({
    algorithm: z.literal('Ed25519'),
    keyId: z.string().min(1),
    publicKeyPem: z.string().min(1),
    publicKeyRawBase64: z.string().min(1),
    payloadSha256: z.string().regex(SHA256_HEX_REGEX, 'Expected 64-char lowercase hex SHA-256'),
    signatureBase64: z.string().min(1),
  })
  .strict();
export type ReceiptSignature = z.infer<typeof ReceiptSignatureSchema>;

export const UnsignedVerificationReceiptSchema = z
  .object({
    schemaVersion: z.literal(SPECGATE_SCHEMA_VERSION),
    receiptId: z.string().min(1),
    generatedAt: z.string().min(1),
    repoName: z.string().min(1),
    baseRef: z.string().min(1),
    headRef: z.string().min(1),
    headSha: z.string().min(1),
    diffSha256: z.string().regex(SHA256_HEX_REGEX, 'Expected 64-char lowercase hex SHA-256'),
    specSha256: z
      .string()
      .regex(SHA256_HEX_REGEX, 'Expected 64-char lowercase hex SHA-256')
      .nullable(),
    testsTreeSha256: z.string().regex(SHA256_HEX_REGEX, 'Expected 64-char lowercase hex SHA-256'),
    sandbox: SandboxInfoSchema,
    verdict: ReceiptVerdictSchema,
    checks: z.array(CheckResultSchema),
    cheatFindings: z.array(CheatFindingSchema),
    adversarialFindings: z.array(AdversarialFindingSchema),
    summary: ReceiptSummarySchema,
  })
  .strict();
export type UnsignedVerificationReceipt = z.infer<typeof UnsignedVerificationReceiptSchema>;

export const VerificationReceiptSchema = UnsignedVerificationReceiptSchema.extend({
  signature: ReceiptSignatureSchema,
}).strict();
export type VerificationReceipt = z.infer<typeof VerificationReceiptSchema>;

export const IntentSliceStatusSchema = z.enum([
  'verified',
  'reward_hack',
  'unmapped_scope',
  'needs_review',
  'failed',
]);
export type IntentSliceStatus = z.infer<typeof IntentSliceStatusSchema>;

export const IntentSliceSchema = z.object({
  id: z.string().min(1),
  order: z.number().int().nonnegative(),
  title: z.string().min(1),
  rationale: z.string(),
  status: IntentSliceStatusSchema,
  specClauseIds: z.array(z.string()),
  files: z.array(z.string()),
  hunks: z.array(DiffHunkSchema),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  symbols: z.array(z.string()),
  relatedTestFiles: z.array(z.string()),
  cheatFindingIds: z.array(z.string()),
  adversarialFindingIds: z.array(z.string()),
  checkNames: z.array(z.string()),
  riskScore: z.number().min(0).max(100),
  verifiedByUser: z.boolean().optional(),
});
export type IntentSlice = z.infer<typeof IntentSliceSchema>;

export const FlatFileStatusSchema = z.enum(['added', 'modified', 'deleted', 'renamed']);
export type FlatFileStatus = z.infer<typeof FlatFileStatusSchema>;

export const FlatFileSchema = z.object({
  filePath: z.string().min(1),
  language: z.string().min(1),
  status: FlatFileStatusSchema,
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  isTestFile: z.boolean(),
  hunks: z.array(DiffHunkSchema),
});
export type FlatFile = z.infer<typeof FlatFileSchema>;

export const ReviewBundleModeSchema = z.enum(['local', 'github-pr', 'demo']);
export type ReviewBundleMode = z.infer<typeof ReviewBundleModeSchema>;

export const ReviewBundleStatsSchema = z.object({
  filesChanged: z.number().int().nonnegative(),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  totalHunks: z.number().int().nonnegative(),
  slicesCount: z.number().int().nonnegative(),
  rewardHackCount: z.number().int().nonnegative(),
  unmappedCount: z.number().int().nonnegative(),
  flatReviewEstimateMin: z.number().nonnegative(),
  slicedReviewEstimateMin: z.number().nonnegative(),
});
export type ReviewBundleStats = z.infer<typeof ReviewBundleStatsSchema>;

export const ReviewBundleSchema = z.object({
  schemaVersion: z.literal(SPECGATE_SCHEMA_VERSION),
  mode: ReviewBundleModeSchema,
  title: z.string().min(1),
  prNumber: z.number().int().positive().optional(),
  prUrl: z.string().url().optional(),
  author: z.string().min(1),
  baseBranch: z.string().min(1),
  headBranch: z.string().min(1),
  generatedAt: z.string().min(1),
  specPath: z.string().nullable(),
  specRaw: z.string().nullable(),
  specClauses: z.array(SpecClauseSchema),
  stats: ReviewBundleStatsSchema,
  slices: z.array(IntentSliceSchema),
  flatFiles: z.array(FlatFileSchema),
  receipt: VerificationReceiptSchema,
});
export type ReviewBundle = z.infer<typeof ReviewBundleSchema>;
