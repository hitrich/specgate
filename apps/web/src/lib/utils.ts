import type {
  CheckStatus,
  IntentSliceStatus,
  ReceiptVerdict,
  Severity,
} from '@specgate/core/browser';

export function formatDurationMs(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

export function formatShortSha(sha: string, len = 10): string {
  return sha.slice(0, len);
}

export function formatRelativeDirectory(filePath: string): {
  dir: string;
  base: string;
} {
  const idx = filePath.lastIndexOf('/');
  if (idx === -1) return { dir: '', base: filePath };
  return {
    dir: filePath.slice(0, idx + 1),
    base: filePath.slice(idx + 1),
  };
}

export function getSliceStatusMeta(status: IntentSliceStatus): {
  label: string;
  shortLabel: string;
  tone: 'emerald' | 'crimson' | 'amber' | 'neutral';
} {
  switch (status) {
    case 'reward_hack':
      return { label: 'REWARD HACK DETECTED', shortLabel: 'REWARD HACK', tone: 'crimson' };
    case 'unmapped_scope':
      return { label: 'UNMAPPED SCOPE', shortLabel: 'UNMAPPED', tone: 'amber' };
    case 'verified':
      return { label: 'VERIFIED', shortLabel: 'VERIFIED', tone: 'emerald' };
    case 'failed':
      return { label: 'VERIFICATION FAILED', shortLabel: 'FAILED', tone: 'crimson' };
    case 'needs_review':
      return { label: 'NEEDS REVIEW', shortLabel: 'REVIEW', tone: 'neutral' };
  }
}

export function getVerdictMeta(verdict: ReceiptVerdict): {
  label: string;
  tone: 'emerald' | 'crimson';
} {
  switch (verdict) {
    case 'VERIFIED':
      return { label: 'VERIFIED', tone: 'emerald' };
    case 'REWARD_HACK_BLOCKED':
      return { label: 'REWARD HACK BLOCKED', tone: 'crimson' };
    case 'FAILED':
      return { label: 'VERIFICATION FAILED', tone: 'crimson' };
  }
}

export function getCheckStatusMeta(status: CheckStatus): {
  label: string;
  tone: 'emerald' | 'crimson' | 'amber' | 'neutral';
} {
  switch (status) {
    case 'pass':
      return { label: 'PASS', tone: 'emerald' };
    case 'fail':
      return { label: 'FAIL', tone: 'crimson' };
    case 'blocked':
      return { label: 'BLOCKED', tone: 'crimson' };
    case 'skipped':
      return { label: 'SKIP', tone: 'neutral' };
  }
}

export function getSeverityMeta(severity: Severity): {
  label: string;
  tone: 'crimson' | 'amber' | 'neutral';
} {
  switch (severity) {
    case 'critical':
      return { label: 'CRITICAL', tone: 'crimson' };
    case 'high':
      return { label: 'HIGH', tone: 'amber' };
    case 'medium':
      return { label: 'MEDIUM', tone: 'neutral' };
  }
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function formatCheatKind(kind: string): string {
  return kind.replace(/_/g, ' ').toUpperCase();
}
