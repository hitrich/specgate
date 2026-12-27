import type {
  IntentSlice,
  ReceiptVerdict,
  ReviewBundle,
  VerificationReceipt,
} from './schema.js';

function isReviewBundle(
  input: ReviewBundle | VerificationReceipt
): input is ReviewBundle {
  return 'receipt' in input && 'slices' in input;
}

function escapeCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

function formatVerdictBadge(verdict: ReceiptVerdict): string {
  switch (verdict) {
    case 'VERIFIED':
      return '✅ **VERIFIED**';
    case 'REWARD_HACK_BLOCKED':
      return '🚨 **REWARD HACK BLOCKED**';
    case 'FAILED':
      return '❌ **VERIFICATION FAILED**';
  }
}

function formatSliceStatus(status: IntentSlice['status']): string {
  switch (status) {
    case 'verified':
      return '✅ Verified';
    case 'reward_hack':
      return '🚨 Reward Hack';
    case 'unmapped_scope':
      return '⚠️ Unmapped Scope';
    case 'needs_review':
      return '🔍 Needs Review';
    case 'failed':
      return '❌ Failed';
  }
}

function formatCheckStatus(status: string): string {
  switch (status) {
    case 'pass':
      return '✅ pass';
    case 'fail':
      return '❌ fail';
    case 'blocked':
      return '🛡️ blocked';
    case 'skipped':
      return '⏭️ skipped';
    default:
      return status;
  }
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

export function renderPrMarkdownSummary(
  bundleOrReceipt: ReviewBundle | VerificationReceipt
): string {
  const isBundle = isReviewBundle(bundleOrReceipt);
  const bundle: ReviewBundle | null = isBundle ? bundleOrReceipt : null;
  const receipt: VerificationReceipt = isBundle
    ? bundleOrReceipt.receipt
    : bundleOrReceipt;
  const lines: string[] = [];

  lines.push(`## SpecGate Verification Receipt — ${formatVerdictBadge(receipt.verdict)}`);
  lines.push('');

  if (bundle) {
    const prRef = bundle.prNumber ? ` (#${bundle.prNumber})` : '';
    lines.push(`**PR:** ${bundle.title}${prRef} · **Author:** \`${bundle.author}\``);
  }
  lines.push(
    `**Repo:** \`${receipt.repoName}\` · **Refs:** \`${receipt.baseRef}\` ← \`${receipt.headRef}\` (\`${receipt.headSha.slice(0, 12)}\`) · **Duration:** ${formatDuration(receipt.summary.durationMs)}`
  );
  lines.push(
    `**Delta:** ${receipt.summary.filesChanged} files (\`+${receipt.summary.additions}\` / \`-${receipt.summary.deletions}\`) · **Slices:** ${receipt.summary.slicesTotal} (${receipt.summary.unmappedSlices} unmapped) · **Tests Touched:** ${receipt.summary.testsTouched} · **Anti-Cheat Findings:** ${receipt.summary.cheatCount}`
  );
  lines.push('');

  // OS Read-Only Sandbox Proof
  lines.push('### OS Read-Only Isolation Proof');
  lines.push('');
  lines.push('| Field | Evidence |');
  lines.push('| :--- | :--- |');
  lines.push(`| **Sandbox Mode** | \`${receipt.sandbox.mode}\` |`);
  lines.push(
    `| **Isolation Verified** | ${receipt.sandbox.isolationVerified ? '✅ Verified at OS boundary' : '⚠️ Unverified'} |`
  );
  lines.push(
    `| **Read-Only Paths** | ${
      receipt.sandbox.readOnlyPaths.length > 0
        ? receipt.sandbox.readOnlyPaths.map((p) => `\`${escapeCell(p)}\``).join(', ')
        : '_none_'
    } |`
  );
  lines.push(`| **OS Proof** | \`${escapeCell(receipt.sandbox.osProof)}\` |`);
  lines.push('');

  // Intent Slices Table (when full ReviewBundle is provided)
  if (bundle && bundle.slices.length > 0) {
    lines.push('### Intent Slices');
    lines.push('');
    lines.push('| # | Slice | Status | Spec Clauses | Delta | Risk |');
    lines.push('| ---: | :--- | :--- | :--- | ---: | ---: |');
    const orderedSlices = [...bundle.slices].sort((a, b) => a.order - b.order);
    for (const slice of orderedSlices) {
      const clauses =
        slice.specClauseIds.length > 0
          ? slice.specClauseIds.map((id) => `\`${escapeCell(id)}\``).join(', ')
          : '_unmapped_';
      lines.push(
        `| ${slice.order + 1} | ${escapeCell(slice.title)} | ${formatSliceStatus(slice.status)} | ${clauses} | \`+${slice.additions}/-${slice.deletions}\` | ${Math.round(slice.riskScore)}/100 |`
      );
    }
    lines.push('');
  }

  // Verification Checks
  if (receipt.checks.length > 0) {
    lines.push('### Verification Checks');
    lines.push('');
    lines.push('| Check | Status | Exit | Duration | Summary |');
    lines.push('| :--- | :--- | ---: | ---: | :--- |');
    for (const check of receipt.checks) {
      lines.push(
        `| \`${escapeCell(check.name)}\` | ${formatCheckStatus(check.status)} | \`${check.exitCode}\` | ${formatDuration(check.durationMs)} | ${escapeCell(check.summary)} |`
      );
    }
    lines.push('');
  }

  // Reward-Hacking / Anti-Cheat Findings
  if (receipt.cheatFindings.length > 0) {
    lines.push(`### 🚨 Reward-Hacking & Anti-Cheat Findings (${receipt.cheatFindings.length})`);
    lines.push('');
    for (const finding of receipt.cheatFindings) {
      const roTag = finding.blockedByReadOnlyMount
        ? '🛡️ Blocked by RO mount'
        : '⚠️ Detected in diff';
      lines.push(
        `- **[${finding.severity.toUpperCase()}] \`${finding.kind}\`** at \`${finding.filePath}:${finding.line}\` (${roTag}) — ${finding.message}`
      );
      if (finding.osError) {
        lines.push(`  - OS Error: \`${finding.osError}\``);
      }
      if (finding.beforeSnippet || finding.afterSnippet) {
        lines.push('  ```diff');
        for (const line of finding.beforeSnippet.split('\n')) {
          if (line.length > 0) lines.push(`  - ${line}`);
        }
        for (const line of finding.afterSnippet.split('\n')) {
          if (line.length > 0) lines.push(`  + ${line}`);
        }
        lines.push('  ```');
      }
    }
    lines.push('');
  }

  // Adversarial Spec-Invariant Findings
  if (receipt.adversarialFindings.length > 0) {
    lines.push(
      `### ⚠️ Adversarial Spec-Invariant Findings (${receipt.adversarialFindings.length})`
    );
    lines.push('');
    for (const finding of receipt.adversarialFindings) {
      const clause = finding.specClauseId ? ` · Clause \`${finding.specClauseId}\`` : '';
      const files = finding.filePaths.map((f) => `\`${f}\``).join(', ');
      lines.push(
        `- **[${finding.severity.toUpperCase()}] ${finding.title}**${clause} (${files})`
      );
      lines.push(`  - **Invariant Violated:** ${finding.invariantViolated}`);
      lines.push(`  - **Evidence:** ${finding.evidence}`);
      lines.push(`  - **Recommendation:** ${finding.recommendation}`);
    }
    lines.push('');
  }

  // Cryptographic Receipt Signature Footer
  lines.push('### Cryptographic Signature (`Ed25519`)');
  lines.push('');
  lines.push('| Field | Value |');
  lines.push('| :--- | :--- |');
  lines.push(`| **Receipt ID** | \`${receipt.receiptId}\` |`);
  lines.push(`| **Key ID** | \`${receipt.signature.keyId}\` |`);
  lines.push(`| **Diff SHA-256** | \`${receipt.diffSha256}\` |`);
  lines.push(`| **Tests Tree SHA-256** | \`${receipt.testsTreeSha256}\` |`);
  lines.push(`| **Payload SHA-256** | \`${receipt.signature.payloadSha256}\` |`);
  lines.push(
    `| **Ed25519 Signature** | \`${receipt.signature.signatureBase64.slice(0, 32)}…\` |`
  );
  lines.push('');
  lines.push(
    '_Verify locally with `npx specgate receipt verify VERIFICATION_RECEIPT.json` or live in-browser via WebCrypto Ed25519._'
  );

  return lines.join('\n');
}
