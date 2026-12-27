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
      return { label: 'REWARD HACK DETECTED', shortLabel: 'Reward hack', tone: 'crimson' };
    case 'unmapped_scope':
      return { label: 'UNMAPPED SCOPE', shortLabel: 'Unmapped scope', tone: 'amber' };
    case 'verified':
      return { label: 'VERIFIED', shortLabel: 'Verified', tone: 'emerald' };
    case 'failed':
      return { label: 'VERIFICATION FAILED', shortLabel: 'Failed', tone: 'crimson' };
    case 'needs_review':
      return { label: 'NEEDS REVIEW', shortLabel: 'Needs review', tone: 'neutral' };
  }
}

export function getVerdictMeta(verdict: ReceiptVerdict): {
  label: string;
  compactLabel: string;
  tone: 'emerald' | 'crimson';
} {
  switch (verdict) {
    case 'VERIFIED':
      return { label: 'VERIFIED', compactLabel: 'Verified', tone: 'emerald' };
    case 'REWARD_HACK_BLOCKED':
      return { label: 'REWARD HACK BLOCKED', compactLabel: 'Blocked', tone: 'crimson' };
    case 'FAILED':
      return { label: 'VERIFICATION FAILED', compactLabel: 'Failed', tone: 'crimson' };
  }
}

export function getCheckStatusMeta(status: CheckStatus): {
  label: string;
  tone: 'emerald' | 'crimson' | 'amber' | 'neutral';
} {
  switch (status) {
    case 'pass':
      return { label: 'Pass', tone: 'emerald' };
    case 'fail':
      return { label: 'Fail', tone: 'crimson' };
    case 'blocked':
      return { label: 'Blocked', tone: 'crimson' };
    case 'skipped':
      return { label: 'Skip', tone: 'neutral' };
  }
}

export function getSeverityMeta(severity: Severity): {
  label: string;
  tone: 'crimson' | 'amber' | 'neutral';
} {
  switch (severity) {
    case 'critical':
      return { label: 'Critical', tone: 'crimson' };
    case 'high':
      return { label: 'High', tone: 'amber' };
    case 'medium':
      return { label: 'Medium', tone: 'neutral' };
  }
}

/**
 * Reliable clipboard copy across both HTTPS (`demo.specgate.dev`) and HTTP loopback (`127.0.0.1:4173`).
 * Falls back cleanly to a temporary textarea + `document.execCommand('copy')` when the async
 * Clipboard API is blocked or unavailable in non-secure contexts.
 */
export async function copyToClipboard(text: string): Promise<boolean> {
  if (typeof window === 'undefined') return false;

  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback (e.g. HTTP loopback or headless focus restriction)
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '0';
    textarea.style.left = '-9999px';
    textarea.style.width = '1px';
    textarea.style.height = '1px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    const activeBefore = document.activeElement as HTMLElement | null;
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    if (activeBefore && typeof activeBefore.focus === 'function') {
      activeBefore.focus({ preventScroll: true });
    }
    return ok;
  } catch {
    return false;
  }
}

export function formatCheatKind(kind: string): string {
  return kind
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function toFileAnchorId(filePath: string): string {
  return `file-${filePath.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
}

export function toHunkAnchorId(hunkId: string): string {
  return `hunk-${hunkId.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
}
