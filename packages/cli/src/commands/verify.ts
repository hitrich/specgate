import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderPrMarkdownSummary, type VerificationReceipt } from '@specgate/core';
import { verifyRepository } from '@specgate/verifier';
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
}

export async function runVerifyCommand(
  options: VerifyCommandOptions = {}
): Promise<VerifyCommandOutcome> {
  const repoDir = resolve(options.cwd ?? process.cwd());
  const preferredSandbox = mapSandboxCliFlag(options.sandbox) ?? 'auto';

  const result = await verifyRepository({
    repoDir,
    baseRef: options.base,
    headRef: options.head,
    specPath: options.spec,
    preferredSandbox,
    adversarial: Boolean(options.adversarial),
    commands: options.check
      ? [{ name: 'check', command: options.check }]
      : undefined,
  });

  const receipt = result.receipt;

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
    output = `${formatVerificationSummary(receipt)}${
      outPath ? `Wrote signed receipt -> ${outPath}\n` : ''
    }`;
  }

  return {
    exitCode: verdictToExitCode(receipt.verdict),
    receipt,
    outPath,
    output,
  };
}
