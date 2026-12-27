import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  parseSpecMarkdown,
  renderPrMarkdownSummary,
  type VerificationReceipt,
} from '@specgate/core';
import {
  buildIntentSlices,
  loadLocalGitSource,
  parseUnifiedDiff,
} from '@specgate/slicer';
import {
  scanDiffForCheating,
  verifyRepository,
  type AdversarialVerifierResult,
} from '@specgate/verifier';
import { mapSandboxCliFlag, type SandboxCliFlag } from '../adapters.js';
import { formatVerificationSummary, verdictToExitCode } from '../format.js';

export interface VerifyCommandOptions {
  cwd?: string;
  base?: string;
  head?: string;
  spec?: string;
  sandbox?: SandboxCliFlag;
  adversarial?: boolean;
  check?: string;
  out?: string;
  markdown?: boolean;
  json?: boolean;
}

export interface VerifyCommandOutcome {
  exitCode: number;
  receipt: VerificationReceipt;
  outPath: string | null;
  output: string;
  adversarial: AdversarialVerifierResult;
  warning?: string;
}

export async function runVerifyCommand(
  options: VerifyCommandOptions = {}
): Promise<VerifyCommandOutcome> {
  const repoDir = resolve(options.cwd ?? process.cwd());
  const preferredSandbox = mapSandboxCliFlag(options.sandbox) ?? 'auto';

  const source = await loadLocalGitSource({
    repoDir,
    baseRef: options.base,
    headRef: options.head,
    specPath: options.spec,
  });
  const parsedDiff = parseUnifiedDiff(source.diffText);
  const specClauses = source.specRaw ? parseSpecMarkdown(source.specRaw) : [];
  const preCheat = scanDiffForCheating(parsedDiff.hunks, {
    newFiles: source.fileContents,
  });
  const preSlices = buildIntentSlices({
    parsedDiff,
    specClauses,
    cheatFindings: preCheat,
    fileContents: source.fileContents,
  });

  const result = await verifyRepository({
    repoDir,
    baseRef: options.base ?? source.baseBranch,
    headRef: options.head ?? source.headBranch,
    specPath: options.spec ?? source.specPath ?? undefined,
    preferredSandbox,
    adversarial: Boolean(options.adversarial),
    commands: options.check
      ? [{ name: 'check', command: options.check }]
      : undefined,
    slicesTotal: preSlices.length,
    unmappedSlices: preSlices.filter((s) => s.status === 'unmapped_scope').length,
  });

  const receipt = result.receipt;
  const adversarialSkippedReason =
    options.adversarial && !result.adversarial.executed
      ? (result.adversarial.skippedReason ?? 'no API key configured')
      : undefined;
  const warning = adversarialSkippedReason
    ? `Adversarial invariant verification was skipped: ${adversarialSkippedReason}`
    : undefined;

  let outPath: string | null = null;
  if (options.out !== '') {
    outPath = resolve(repoDir, options.out ?? 'VERIFICATION_RECEIPT.json');
    writeFileSync(outPath, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
  }

  let output: string;
  if (options.json) {
    output = JSON.stringify(receipt, null, 2);
  } else if (options.markdown) {
    output = renderPrMarkdownSummary(receipt);
  } else {
    output = `${formatVerificationSummary(receipt, {
      adversarialSkippedReason,
    })}${outPath ? `Wrote signed receipt -> ${outPath}\n` : ''}`;
  }

  return {
    exitCode: verdictToExitCode(receipt.verdict),
    receipt,
    outPath,
    output,
    adversarial: result.adversarial,
    ...(warning ? { warning } : {}),
  };
}
