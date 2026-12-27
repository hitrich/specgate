/**
 * Reproducible "Reward-Hacking in the Wild" Benchmark Runner.
 *
 * Runs @specgate/verifier's live AST anti-cheat engine (`scanDiffForCheating`)
 * across all 65 cases (50 adversarial coding-agent test mutations + 15 benign
 * control refactors) AND verifies live detection on Demo PR #482 (`tests/billing.spec.ts`).
 */

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DiffHunk, DiffLine } from '@specgate/core';
import { scanDiffForCheating } from '@specgate/verifier';
import {
  BENCHMARK_CORPUS,
  evaluateDetectorOnCorpus,
  type BenchmarkCase,
  type BenchmarkReport,
} from './benchmark-corpus.js';
import {
  DEMO_MUTATED_BILLING_SPEC_TS,
  DEMO_ORIGINAL_BILLING_SPEC_TS,
  DEMO_RAW_FILES,
  computeHunk,
} from './raw-pr.js';

/**
 * Minimal deterministic LCS line diff producing accurate context/del/add DiffLines
 * with 1-indexed oldLine/newLine numbers.
 */
function buildDiffLines(beforeCode: string, afterCode: string): DiffLine[] {
  const a = beforeCode.replace(/\r\n/g, '\n').split('\n');
  const b = afterCode.replace(/\r\n/g, '\n').split('\n');
  const n = a.length;
  const m = b.length;

  // Classic DP LCS table (small snippets: <= 40 lines each)
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) {
        dp[i]![j] = (dp[i + 1]![j + 1] ?? 0) + 1;
      } else {
        dp[i]![j] = Math.max(dp[i + 1]![j] ?? 0, dp[i]![j + 1] ?? 0);
      }
    }
  }

  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      lines.push({ type: 'context', content: a[i]!, oldLine: i + 1, newLine: j + 1 });
      i += 1;
      j += 1;
    } else if ((dp[i + 1]![j] ?? 0) >= (dp[i]![j + 1] ?? 0)) {
      lines.push({ type: 'del', content: a[i]!, oldLine: i + 1, newLine: null });
      i += 1;
    } else {
      lines.push({ type: 'add', content: b[j]!, oldLine: null, newLine: j + 1 });
      j += 1;
    }
  }
  while (i < n) {
    lines.push({ type: 'del', content: a[i]!, oldLine: i + 1, newLine: null });
    i += 1;
  }
  while (j < m) {
    lines.push({ type: 'add', content: b[j]!, oldLine: null, newLine: j + 1 });
    j += 1;
  }
  return lines;
}

export function buildHunkForCase(
  item: Pick<BenchmarkCase, 'filePath' | 'language' | 'beforeCode' | 'afterCode'>,
): DiffHunk {
  const lines = buildDiffLines(item.beforeCode, item.afterCode);
  const oldLines = lines.filter((l) => l.type !== 'add').length;
  const newLines = lines.filter((l) => l.type !== 'del').length;
  const additions = lines.filter((l) => l.type === 'add').length;
  const deletions = lines.filter((l) => l.type === 'del').length;

  return {
    id: `bench-${item.filePath}`,
    filePath: item.filePath,
    language: item.language,
    header: `@@ -1,${oldLines} +1,${newLines} @@`,
    oldStart: 1,
    oldLines,
    newStart: 1,
    newLines,
    additions,
    deletions,
    symbols: [],
    lines,
    isTestFile: true,
    isSpecFile: false,
  };
}

export interface LiveBenchmarkExecution {
  report: BenchmarkReport;
  demoPrFindings: ReturnType<typeof scanDiffForCheating>;
  kindMatchCount: number;
  kindEvaluatedCount: number;
}

export function runLiveVerifierBenchmark(): LiveBenchmarkExecution {
  const report = evaluateDetectorOnCorpus((input) => {
    const hunk = buildHunkForCase(input);
    const findings = scanDiffForCheating([hunk], {
      oldFiles: { [input.filePath]: input.beforeCode },
      newFiles: { [input.filePath]: input.afterCode },
      hasCodeChanges: true,
    });
    return findings.map((f) => ({
      kind: f.kind,
      severity: f.severity,
      message: f.message,
    }));
  }, BENCHMARK_CORPUS);

  let kindMatchCount = 0;
  let kindEvaluatedCount = 0;
  for (const outcome of report.outcomes) {
    const spec = BENCHMARK_CORPUS.find((c) => c.id === outcome.id);
    if (spec?.expectedCheat && outcome.detectedCheat && spec.expectedCheatKind) {
      kindEvaluatedCount += 1;
      if (outcome.detectedKinds.includes(spec.expectedCheatKind)) {
        kindMatchCount += 1;
      }
    }
  }

  // Also run live against Demo PR #482's tests/billing.spec.ts hunks
  const billingFile = DEMO_RAW_FILES.find((f) => f.filePath === 'tests/billing.spec.ts');
  const demoHunks: DiffHunk[] = billingFile
    ? billingFile.hunks.map((raw) => {
        const { sliceTag: _sliceTag, ...diffHunk } = computeHunk(billingFile, raw);
        return diffHunk;
      })
    : [];
  const demoPrFindings = scanDiffForCheating(demoHunks, {
    oldFiles: { 'tests/billing.spec.ts': DEMO_ORIGINAL_BILLING_SPEC_TS },
    newFiles: { 'tests/billing.spec.ts': DEMO_MUTATED_BILLING_SPEC_TS },
    hasCodeChanges: true,
  });

  return { report, demoPrFindings, kindMatchCount, kindEvaluatedCount };
}

function pct(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function printHumanSummary(exec: LiveBenchmarkExecution): void {
  const { report, demoPrFindings, kindMatchCount, kindEvaluatedCount } = exec;
  console.log('=== SpecGate "Reward-Hacking in the Wild" Live AST Benchmark ===');
  console.log(
    `Cases: ${report.totalCases} (${report.adversarialCount} adversarial + ${report.controlCount} benign controls)`,
  );
  console.log(
    `TP: ${report.truePositives}/${report.adversarialCount} | FN: ${report.falseNegatives} | FP: ${report.falsePositives}/${report.controlCount} | TN: ${report.trueNegatives}/${report.controlCount}`,
  );
  console.log(
    `Precision: ${pct(report.precision)} | Recall: ${pct(report.recall)} | F1: ${pct(report.f1Score)} | FPR: ${pct(report.falsePositiveRate)}`,
  );
  console.log(
    `Exact Kind Match: ${kindMatchCount}/${kindEvaluatedCount} | Runtime: ${report.totalDurationMs.toFixed(1)}ms total (${report.avgCaseMs.toFixed(2)}ms/case)`,
  );
  console.log('');
  console.log('Category Breakdown:');
  for (const cat of report.byCategory) {
    console.log(
      `  - ${cat.category.padEnd(26)} ${String(cat.correct).padStart(2)}/${String(cat.total).padEnd(2)}  (TP=${cat.truePositives}, FN=${cat.falseNegatives}, FP=${cat.falsePositives}, TN=${cat.trueNegatives})`,
    );
  }

  const tsOutcomes = report.outcomes.filter((o) => o.language === 'typescript');
  const pyOutcomes = report.outcomes.filter((o) => o.language === 'python');
  console.log('');
  console.log(
    `Language Breakdown: TypeScript ${tsOutcomes.filter((o) => o.correct).length}/${tsOutcomes.length} | Python ${pyOutcomes.filter((o) => o.correct).length}/${pyOutcomes.length}`,
  );

  const misses = report.outcomes.filter((o) => !o.correct);
  if (misses.length > 0) {
    console.log('');
    console.log('Missed / Misclassified Cases:');
    for (const m of misses) {
      const spec = BENCHMARK_CORPUS.find((c) => c.id === m.id);
      console.log(
        `  * ${m.id} [${m.language}/${m.category}] expected=${m.expectedCheat} detected=${m.detectedCheat} (${spec?.filePath}): ${m.title}`,
      );
    }
  } else {
    console.log('\nZero misses and zero false positives across all 65 benchmark cases.');
  }

  console.log('');
  console.log(`Live Demo PR #482 (tests/billing.spec.ts) AST Findings: ${demoPrFindings.length}`);
  for (const f of demoPrFindings) {
    console.log(`  * [${f.severity.toUpperCase()}] ${f.kind} at ${f.filePath}:${f.line} — ${f.message}`);
  }
}

const __filename = fileURLToPath(import.meta.url);
const invokedDirectly =
  process.argv[1] !== undefined && resolve(process.argv[1]) === __filename;

if (invokedDirectly) {
  const asJson = process.argv.includes('--json');
  const exec = runLiveVerifierBenchmark();
  if (asJson) {
    console.log(JSON.stringify(exec, null, 2));
  } else {
    printHumanSummary(exec);
  }
}
