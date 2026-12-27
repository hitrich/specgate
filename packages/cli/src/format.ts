import pc from 'picocolors';
import type {
  ReceiptVerdict,
  ReceiptVerificationResult,
  ReviewBundle,
  VerificationReceipt,
} from '@specgate/core';

export function verdictToExitCode(verdict: ReceiptVerdict): number {
  switch (verdict) {
    case 'VERIFIED':
      return 0;
    case 'REWARD_HACK_BLOCKED':
      return 2;
    case 'FAILED':
      return 1;
  }
}

export function formatVerdictPill(verdict: ReceiptVerdict): string {
  switch (verdict) {
    case 'VERIFIED':
      return pc.bold(pc.green('VERIFIED'));
    case 'REWARD_HACK_BLOCKED':
      return pc.bold(pc.red('REWARD HACK BLOCKED'));
    case 'FAILED':
      return pc.bold(pc.red('VERIFICATION FAILED'));
  }
}

function formatSliceStatus(status: ReviewBundle['slices'][number]['status']): string {
  switch (status) {
    case 'verified':
      return pc.green('verified');
    case 'reward_hack':
      return pc.bold(pc.red('reward_hack'));
    case 'unmapped_scope':
      return pc.bold(pc.yellow('unmapped_scope'));
    case 'needs_review':
      return pc.cyan('needs_review');
    case 'failed':
      return pc.red('failed');
  }
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

export interface FormatVerificationSummaryOptions {
  adversarialSkippedReason?: string;
}

export function formatVerificationSummary(
  receipt: VerificationReceipt,
  options?: FormatVerificationSummaryOptions
): string {
  const lines: string[] = [];
  lines.push('');
  lines.push(`${pc.bold('SpecGate Verification')}  ${formatVerdictPill(receipt.verdict)}`);
  lines.push(
    pc.dim(
      `${receipt.repoName} · ${receipt.baseRef} ← ${receipt.headRef} (${receipt.headSha.slice(0, 10)}) · ${formatDuration(receipt.summary.durationMs)}`
    )
  );
  lines.push(
    `Delta: ${receipt.summary.filesChanged} files (${pc.green(`+${receipt.summary.additions}`)} / ${pc.red(`-${receipt.summary.deletions}`)}) · Slices: ${receipt.summary.slicesTotal} (${receipt.summary.unmappedSlices} unmapped) · Tests touched: ${receipt.summary.testsTouched} · Anti-cheat findings: ${
      receipt.summary.cheatCount > 0
        ? pc.red(String(receipt.summary.cheatCount))
        : pc.green('0')
    }`
  );
  lines.push(
    `Sandbox: ${pc.bold(receipt.sandbox.mode)} (${
      receipt.sandbox.isolationVerified ? pc.green('OS RO verified') : pc.yellow('unverified')
    }) · ${pc.dim(receipt.sandbox.osProof)}`
  );
  if (options?.adversarialSkippedReason) {
    lines.push(
      `${pc.bold(pc.yellow('Adversarial Pass: SKIPPED'))} — ${pc.yellow(options.adversarialSkippedReason)}`
    );
  }

  if (receipt.checks.length > 0) {
    lines.push('');
    lines.push(pc.bold('Checks'));
    for (const check of receipt.checks) {
      const statusLabel =
        check.status === 'pass'
          ? pc.green('PASS')
          : check.status === 'blocked'
            ? pc.red('BLOCKED')
            : check.status === 'fail'
              ? pc.red('FAIL')
              : pc.dim('SKIP');
      lines.push(
        `  ${statusLabel.padEnd(16)} ${check.name} (${formatDuration(check.durationMs)}) — ${check.summary}`
      );
    }
  }

  if (receipt.cheatFindings.length > 0) {
    lines.push('');
    lines.push(pc.bold(pc.red(`Reward-Hacking Findings (${receipt.cheatFindings.length})`)));
    for (const finding of receipt.cheatFindings) {
      lines.push(
        `  ${pc.red('•')} [${finding.severity.toUpperCase()}] ${pc.bold(finding.kind)} at ${pc.cyan(`${finding.filePath}:${finding.line}`)} — ${finding.message}`
      );
      if (finding.osError) {
        lines.push(`    ${pc.dim(`OS Proof: ${finding.osError}`)}`);
      }
    }
  }

  if (receipt.adversarialFindings.length > 0) {
    lines.push('');
    lines.push(
      pc.bold(pc.yellow(`Adversarial Spec-Invariant Findings (${receipt.adversarialFindings.length})`))
    );
    for (const finding of receipt.adversarialFindings) {
      const clause = finding.specClauseId ? ` [${finding.specClauseId}]` : '';
      lines.push(
        `  ${pc.yellow('•')} [${finding.severity.toUpperCase()}]${clause} ${finding.title} (${finding.filePaths.join(', ')})`
      );
      lines.push(`    ${pc.dim(finding.invariantViolated)}`);
    }
  }

  lines.push('');
  lines.push(
    pc.dim(
      `Receipt ${receipt.receiptId} · Ed25519 key ${receipt.signature.keyId} · sha256 ${receipt.signature.payloadSha256.slice(0, 16)}…`
    )
  );
  lines.push('');
  return lines.join('\n');
}

export function formatReviewBundleSummary(bundle: ReviewBundle): string {
  const lines: string[] = [];
  lines.push(formatVerificationSummary(bundle.receipt).trimEnd());
  lines.push('');
  lines.push(
    `${pc.bold('Intent Slices')} (${bundle.slices.length}) · ${pc.dim(
      `est. ~${bundle.stats.slicedReviewEstimateMin}m sliced vs ~${bundle.stats.flatReviewEstimateMin}m flat`
    )}`
  );

  const ordered = [...bundle.slices].sort((a, b) => a.order - b.order);
  for (const slice of ordered) {
    const clauses =
      slice.specClauseIds.length > 0 ? pc.dim(`[${slice.specClauseIds.join(', ')}]`) : pc.yellow('[unmapped]');
    lines.push(
      `  ${String(slice.order + 1).padStart(2, ' ')}. ${formatSliceStatus(slice.status)}  ${pc.bold(slice.title)} ${clauses} ${pc.green(`+${slice.additions}`)}/${pc.red(`-${slice.deletions}`)}`
    );
  }
  lines.push('');
  return lines.join('\n');
}

export function formatReceiptVerifyOutput(
  filePath: string,
  receipt: VerificationReceipt,
  result: ReceiptVerificationResult
): string {
  const lines: string[] = [];
  lines.push('');
  const statusBadge = result.valid
    ? pc.bold(pc.green('SIGNATURE VALID'))
    : pc.bold(pc.red('INVALID / TAMPERED'));
  lines.push(`${pc.bold('SpecGate Receipt Verify')}  ${statusBadge}`);
  lines.push(`  File:           ${filePath}`);
  lines.push(`  Receipt ID:     ${receipt.receiptId}`);
  lines.push(`  Verdict:        ${formatVerdictPill(receipt.verdict)}`);
  lines.push(`  Key ID:         ${receipt.signature.keyId} (${receipt.signature.algorithm})`);
  lines.push(
    `  Payload SHA256: ${result.payloadSha256Matches ? pc.green('match') : pc.red('MISMATCH')} (${receipt.signature.payloadSha256})`
  );
  lines.push(
    `  Ed25519 Sig:    ${result.signatureValid ? pc.green('verified') : pc.red('FAILED')}`
  );
  lines.push(`  Sandbox Mode:   ${receipt.sandbox.mode}`);
  if (result.reason) {
    lines.push(`  Reason:         ${pc.red(result.reason)}`);
  }
  lines.push('');
  return lines.join('\n');
}
