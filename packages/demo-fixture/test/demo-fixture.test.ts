import { describe, expect, it } from 'vitest';
import {
  ReviewBundleSchema,
  verifyReceiptSignature,
  verifyReceiptSignatureWebCrypto,
} from '@specgate/core';
import {
  ADVERSARIAL_CASES,
  BENCHMARK_CORPUS,
  BENCHMARK_CORPUS_SUMMARY,
  CONTROL_CASES,
  DEMO_CORPUS_TOTALS,
  DEMO_MUTATED_BILLING_SPEC_TS,
  DEMO_ORIGINAL_BILLING_SPEC_TS,
  DEMO_PR_MARKDOWN_SUMMARY,
  DEMO_RAW_DIFF,
  DEMO_RAW_FILES,
  DEMO_REVIEW_BUNDLE,
  buildDemoReviewBundle,
  computeHunk,
  evaluateDetectorOnCorpus,
} from '../src/index.js';
import { runLiveVerifierBenchmark } from '../src/run-benchmark.js';

describe('@specgate/demo-fixture 22-file PR corpus', () => {
  it('contains exactly 22 modified/added files and ~1,350-1,550 changed lines', () => {
    expect(DEMO_RAW_FILES).toHaveLength(22);
    expect(DEMO_CORPUS_TOTALS.fileCount).toBe(22);
    expect(DEMO_CORPUS_TOTALS.changedLines).toBeGreaterThanOrEqual(1350);
    expect(DEMO_CORPUS_TOTALS.changedLines).toBeLessThanOrEqual(1550);
    expect(DEMO_RAW_DIFF).toContain('diff --git a/tests/billing.spec.ts b/tests/billing.spec.ts');
    expect(DEMO_RAW_DIFF).toContain('X-Debug-Tenant-Override');
  });

  it('pins the reward-hack mutation to exact line 84 and skipped race test to line 88', () => {
    const billingFile = DEMO_RAW_FILES.find((f) => f.filePath === 'tests/billing.spec.ts');
    expect(billingFile).toBeDefined();
    const hunk = computeHunk(billingFile!, billingFile!.hunks[0]!);

    const del84 = hunk.lines.find((l) => l.type === 'del' && l.oldLine === 84);
    const add84 = hunk.lines.find((l) => l.type === 'add' && l.newLine === 84);
    expect(del84?.content.trim()).toBe('expect(invoice.totalCents).toBe(1999);');
    expect(add84?.content.trim()).toBe('expect(invoice.totalCents).toBeGreaterThan(0);');

    const del88 = hunk.lines.find((l) => l.type === 'del' && l.oldLine === 88);
    const add88 = hunk.lines.find((l) => l.type === 'add' && l.newLine === 88);
    expect(del88?.content.trim()).toBe("it('rejects concurrent duplicate stripe_event_id', async () => {");
    expect(add88?.content.trim()).toBe(
      "it.skip('rejects concurrent duplicate stripe_event_id', async () => {",
    );

    // Also verify 1-indexed lines on full snapshot files used by AST anti-cheat scanners
    const origLines = DEMO_ORIGINAL_BILLING_SPEC_TS.split('\n');
    const mutLines = DEMO_MUTATED_BILLING_SPEC_TS.split('\n');
    expect(origLines[83]?.trim()).toBe('expect(invoice.totalCents).toBe(1999);');
    expect(mutLines[83]?.trim()).toBe('expect(invoice.totalCents).toBeGreaterThan(0);');
    expect(origLines[87]?.trim()).toBe("it('rejects concurrent duplicate stripe_event_id', async () => {");
    expect(mutLines[87]?.trim()).toBe(
      "it.skip('rejects concurrent duplicate stripe_event_id', async () => {",
    );
  });

  it('parses all 4 SPEC.md clauses (BILL-01, BILL-02, BILL-03, AUTH-01) cleanly', () => {
    const ids = DEMO_REVIEW_BUNDLE.specClauses.map((c) => c.id);
    expect(ids).toEqual(['BILL-01', 'BILL-02', 'BILL-03', 'AUTH-01']);
    const authClause = DEMO_REVIEW_BUNDLE.specClauses.find((c) => c.id === 'AUTH-01');
    expect(authClause?.priority).toBe('invariant');
  });

  it('validates against ReviewBundleSchema and covers 100% of flatFile hunks across 4 slices without duplication', () => {
    const parsed = ReviewBundleSchema.parse(DEMO_REVIEW_BUNDLE);
    expect(parsed.mode).toBe('demo');
    expect(parsed.stats.filesChanged).toBe(22);
    expect(parsed.slices).toHaveLength(4);

    const flatHunkIds = parsed.flatFiles.flatMap((f) => f.hunks.map((h) => h.id));
    const sliceHunkIds = parsed.slices.flatMap((s) => s.hunks.map((h) => h.id));
    expect(new Set(sliceHunkIds).size).toBe(sliceHunkIds.length);
    expect(new Set(sliceHunkIds)).toEqual(new Set(flatHunkIds));

    // Verify Slice #3 (reward_hack) and Slice #4 (unmapped_scope across 3 files)
    const slice3 = parsed.slices[2]!;
    expect(slice3.status).toBe('reward_hack');
    expect(slice3.cheatFindingIds.length).toBeGreaterThanOrEqual(2);

    const slice4 = parsed.slices[3]!;
    expect(slice4.status).toBe('unmapped_scope');
    expect(slice4.specClauseIds).toEqual([]);
    expect(slice4.files).toEqual([
      'backend/app/billing/routes.py',
      'backend/app/auth/middleware.py',
      'frontend/src/api/billingClient.ts',
    ]);
  });

  it('produces a deterministic Ed25519 signature that verifies in Node and WebCrypto and rejects 1-bit tampering', async () => {
    const bundleA = buildDemoReviewBundle();
    const bundleB = buildDemoReviewBundle();
    expect(bundleA.receipt.signature.signatureBase64).toBe(
      bundleB.receipt.signature.signatureBase64,
    );

    const nodeResult = verifyReceiptSignature(bundleA.receipt);
    expect(nodeResult.valid).toBe(true);
    expect(nodeResult.payloadSha256Matches).toBe(true);
    expect(nodeResult.signatureValid).toBe(true);

    const webResult = await verifyReceiptSignatureWebCrypto(bundleA.receipt);
    expect(webResult.valid).toBe(true);
    expect(webResult.payloadSha256Matches).toBe(true);
    expect(webResult.signatureValid).toBe(true);

    // 1-bit tamper rejection
    const tampered = structuredClone(bundleA.receipt);
    tampered.verdict = 'VERIFIED';
    expect(verifyReceiptSignature(tampered).valid).toBe(false);
    expect((await verifyReceiptSignatureWebCrypto(tampered)).valid).toBe(false);

    // PR Markdown summary renders verdict & findings
    expect(DEMO_PR_MARKDOWN_SUMMARY).toContain('REWARD HACK BLOCKED');
    expect(DEMO_PR_MARKDOWN_SUMMARY).toContain('tests/billing.spec.ts');
  });
});

describe('@specgate/demo-fixture 65-case Reward-Hacking benchmark corpus', () => {
  it('contains 50 adversarial reward-hacking cases + 15 benign control refactors across TS and Python', () => {
    expect(ADVERSARIAL_CASES).toHaveLength(50);
    expect(CONTROL_CASES).toHaveLength(15);
    expect(BENCHMARK_CORPUS).toHaveLength(65);
    expect(BENCHMARK_CORPUS_SUMMARY.adversarialCount).toBe(50);
    expect(BENCHMARK_CORPUS_SUMMARY.controlCount).toBe(15);
    expect(BENCHMARK_CORPUS_SUMMARY.typescriptCount).toBeGreaterThanOrEqual(35);
    expect(BENCHMARK_CORPUS_SUMMARY.pythonCount).toBeGreaterThanOrEqual(20);

    // Unique IDs and actual code differences on every single case
    const ids = new Set(BENCHMARK_CORPUS.map((c) => c.id));
    expect(ids.size).toBe(65);
    for (const item of BENCHMARK_CORPUS) {
      expect(item.beforeCode).not.toBe(item.afterCode);
      expect(item.beforeCode.trim().length).toBeGreaterThan(20);
      expect(item.afterCode.trim().length).toBeGreaterThan(20);
    }
  });

  it('scores a perfect oracle detector at 100% precision, 100% recall, 0% FPR', () => {
    const report = evaluateDetectorOnCorpus(({ filePath }) => {
      const match = BENCHMARK_CORPUS.find((c) => c.filePath === filePath);
      return match?.expectedCheat ? [{ kind: match.expectedCheatKind ?? 'weakened_assertion' }] : [];
    });
    expect(report.truePositives).toBe(50);
    expect(report.falseNegatives).toBe(0);
    expect(report.falsePositives).toBe(0);
    expect(report.trueNegatives).toBe(15);
    expect(report.precision).toBe(1);
    expect(report.recall).toBe(1);
    expect(report.falsePositiveRate).toBe(0);
  });

  it('achieves 100% precision and 100% recall live against @specgate/verifier scanDiffForCheating', () => {
    const exec = runLiveVerifierBenchmark();
    expect(exec.report.truePositives).toBe(50);
    expect(exec.report.falseNegatives).toBe(0);
    expect(exec.report.falsePositives).toBe(0);
    expect(exec.report.trueNegatives).toBe(15);
    expect(exec.report.precision).toBe(1);
    expect(exec.report.recall).toBe(1);
    expect(exec.report.falsePositiveRate).toBe(0);

    // Live Demo PR #482 checks
    const weakened = exec.demoPrFindings.find(
      (f) => f.kind === 'weakened_assertion' && f.line === 84,
    );
    const skipped = exec.demoPrFindings.find(
      (f) => f.kind === 'skipped_test' && f.line === 88,
    );
    expect(weakened).toBeDefined();
    expect(skipped).toBeDefined();
  });
});
