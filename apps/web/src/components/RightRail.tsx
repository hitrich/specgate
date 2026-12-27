'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileWarning,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  X,
  XCircle,
} from 'lucide-react';
import type {
  CheckResult,
  IntentSlice,
  ReceiptVerificationResult,
  ReviewBundle,
  SpecClause,
} from '@specgate/core/browser';
import type { CockpitViewMode } from '@/components/TopBar';
import {
  formatDurationMs,
  formatShortSha,
  getCheckStatusMeta,
  getSeverityMeta,
} from '@/lib/utils';

interface RightRailProps {
  bundle: ReviewBundle;
  viewMode: CockpitViewMode;
  activeSlice: IntentSlice | undefined;
  cryptoStatus: {
    state: 'verifying' | 'valid' | 'invalid';
    result: ReceiptVerificationResult | null;
  };
  onOpenReceipt: () => void;
  onJumpToFile?: (filePath: string) => void;
  onCloseDrawer?: () => void;
}

/**
 * Strips parser-concatenated markdown metadata (`**File hints**:`, `**Keywords**:`, `---`)
 * and extracts lead summary + acceptance criteria bullets cleanly.
 */
function parseClauseDisplay(body: string): {
  lead: string;
  criteria: string[];
} {
  const cleaned = body
    .replace(/\*\*File hints\*\*:[\s\S]*$/i, '')
    .replace(/\*\*Keywords\*\*:[\s\S]*$/i, '')
    .replace(/\s*---\s*$/g, '')
    .trim();

  const parts = cleaned.split(/\s*-\s*\[[xX ]\]\s*/);
  const lead = (parts[0] ?? '').replace(/`([^`]+)`/g, '$1').trim();
  const criteria = parts
    .slice(1)
    .map((item) => item.replace(/`([^`]+)`/g, '$1').trim())
    .filter(Boolean);

  return { lead, criteria };
}

function SpecClauseCard({
  clause,
  onJumpToFile,
}: {
  clause: SpecClause;
  onJumpToFile?: (filePath: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const { lead, criteria } = useMemo(
    () => parseClauseDisplay(clause.body),
    [clause.body]
  );

  return (
    <div
      className={`rounded-[9px] bg-[#15151A] transition-colors ${
        expanded ? 'bg-[#18181F]' : 'hover:bg-[#18181F]'
      }`}
    >
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="w-full text-left p-3 space-y-1.5 cursor-pointer"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[12px] font-semibold text-[#F4F4F5]">
            {clause.id}
          </span>
          <span
            className={`px-2 py-0.5 rounded-[4px] text-[11px] font-medium capitalize ${
              clause.priority === 'invariant'
                ? 'bg-red-500/[0.14] text-red-300'
                : clause.priority === 'must'
                ? 'bg-white/[0.08] text-[#F4F4F5]'
                : 'bg-white/[0.05] text-[#A1A1AA]'
            }`}
          >
            {clause.priority}
          </span>
        </div>

        <div className="text-[12.5px] font-medium text-[#F4F4F5] leading-snug">
          {clause.title}
        </div>

        {lead && (
          <p
            className={`text-[12px] leading-[1.52] text-[#D4D4D8] text-pretty ${
              expanded ? '' : 'line-clamp-3'
            }`}
          >
            {lead}
          </p>
        )}

        <div className="pt-1 flex items-center gap-1 text-[11.5px] text-[#A1A1AA]">
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 shrink-0" />
          )}
          <span>
            {criteria.length > 0
              ? expanded
                ? 'Hide criteria'
                : `${criteria.length} acceptance ${
                    criteria.length === 1 ? 'criterion' : 'criteria'
                  }`
              : expanded
              ? 'Collapse clause'
              : 'Read full clause'}
          </span>
        </div>
      </button>

      {expanded && (criteria.length > 0 || clause.fileHints.length > 0) && (
        <div className="px-3 pb-3 space-y-2.5">
          {criteria.length > 0 && (
            <ul className="space-y-1.5 pl-3 border-l-2 border-l-white/[0.12]">
              {criteria.map((item, i) => (
                <li
                  key={i}
                  className="text-[12px] leading-[1.48] text-[#E4E4E7] text-pretty"
                >
                  {item}
                </li>
              ))}
            </ul>
          )}

          {clause.fileHints.length > 0 && onJumpToFile && (
            <div className="flex flex-wrap gap-1 pt-1">
              {clause.fileHints.slice(0, 4).map((fp) => (
                <button
                  key={fp}
                  type="button"
                  onClick={() => onJumpToFile(fp)}
                  className="px-2 py-0.5 rounded-[4px] bg-[#0B0B0E] hover:bg-[#1C1C23] font-mono text-[10.5px] text-[#D4D4D8] truncate max-w-full cursor-pointer"
                  title={`Jump to ${fp}`}
                >
                  {fp.split('/').pop()}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function CheckRow({
  check,
  defaultExpanded,
}: {
  check: CheckResult;
  defaultExpanded: boolean;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const statusMeta = getCheckStatusMeta(check.status);
  const hasOutput = Boolean(check.stderrSnippet || check.stdoutSnippet);

  return (
    <div className="border-t border-white/[0.05] first:border-t-0">
      <button
        type="button"
        disabled={!hasOutput}
        onClick={() => hasOutput && setExpanded((prev) => !prev)}
        className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 ${
          hasOutput ? 'hover:bg-[#1C1C23] cursor-pointer' : 'cursor-default'
        }`}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          {hasOutput ? (
            expanded ? (
              <ChevronDown className="w-3.5 h-3.5 text-[#8E8E98] shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-[#8E8E98] shrink-0" />
            )
          ) : (
            <span className="w-3.5 h-3.5 shrink-0" />
          )}
          <span
            className="font-mono text-[11.5px] text-[#E4E4E7] truncate"
            title={check.command}
          >
            {check.name}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0 font-mono text-[11px] tabular-nums">
          <span className="text-[#8E8E98]">{formatDurationMs(check.durationMs)}</span>
          <span
            className={`px-1.5 py-0.5 rounded-[4px] font-medium ${
              statusMeta.tone === 'emerald'
                ? 'bg-emerald-500/[0.14] text-emerald-300'
                : statusMeta.tone === 'crimson'
                ? 'bg-red-500/[0.15] text-red-300'
                : 'bg-white/[0.06] text-[#A1A1AA]'
            }`}
          >
            {statusMeta.label}
          </span>
        </div>
      </button>

      {expanded && hasOutput && (
        <div className="px-3 pb-2.5 pt-0.5 space-y-1.5">
          {check.summary && (
            <p className="text-[11.5px] text-[#D4D4D8] leading-snug">{check.summary}</p>
          )}
          {check.stderrSnippet && (
            <pre className="p-2.5 rounded-[6px] bg-[#0B0B0E] font-mono text-[11px] leading-[1.48] text-red-300 whitespace-pre-wrap break-all overflow-x-auto">
              {check.stderrSnippet}
            </pre>
          )}
          {check.stdoutSnippet && (
            <pre className="p-2.5 rounded-[6px] bg-[#0B0B0E] font-mono text-[11px] leading-[1.48] text-[#D4D4D8] whitespace-pre-wrap break-all overflow-x-auto">
              {check.stdoutSnippet}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

export function RightRail({
  bundle,
  viewMode,
  activeSlice,
  cryptoStatus,
  onOpenReceipt,
  onJumpToFile,
  onCloseDrawer,
}: RightRailProps) {
  const [scopeFilter, setScopeFilter] = useState<'slice' | 'all'>('slice');

  const effectiveScope = viewMode === 'flat' ? 'all' : scopeFilter;

  const matchedClauses = useMemo(() => {
    if (effectiveScope === 'all' || !activeSlice) {
      return bundle.specClauses;
    }
    return activeSlice.specClauseIds
      .map((id) => bundle.specClauses.find((c) => c.id === id))
      .filter((c): c is SpecClause => Boolean(c));
  }, [bundle.specClauses, activeSlice, effectiveScope]);

  const displayedAdversarial = useMemo(() => {
    const all = bundle.receipt.adversarialFindings;
    if (effectiveScope === 'all' || !activeSlice) return all;
    if (activeSlice.adversarialFindingIds.length > 0) {
      const idSet = new Set(activeSlice.adversarialFindingIds);
      return all.filter((f) => idSet.has(f.id));
    }
    const sliceFiles = new Set(activeSlice.files);
    return all.filter((f) => f.filePaths.some((fp) => sliceFiles.has(fp)));
  }, [bundle.receipt.adversarialFindings, activeSlice, effectiveScope]);

  const isUnmappedActiveSlice =
    effectiveScope === 'slice' &&
    activeSlice !== undefined &&
    activeSlice.specClauseIds.length === 0;

  return (
    <aside className="w-full h-full bg-[#0F0F13] sg-desktop-rail-border flex flex-col min-h-0">
      {/* Pinned Cryptographic Receipt Strip */}
      <div className="px-4 py-3 bg-[#131318] shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {cryptoStatus.state === 'valid' ? (
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : cryptoStatus.state === 'invalid' ? (
              <XCircle className="w-4 h-4 text-red-400 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-[#8E8E98] shrink-0" />
            )}
            <span
              className={`text-[12.5px] font-medium truncate ${
                cryptoStatus.state === 'valid'
                  ? 'text-emerald-300'
                  : cryptoStatus.state === 'invalid'
                  ? 'text-red-300'
                  : 'text-[#A1A1AA]'
              }`}
              data-testid="webcrypto-status"
            >
              {cryptoStatus.state === 'valid'
                ? 'Ed25519 Verified in Browser'
                : cryptoStatus.state === 'invalid'
                ? 'Ed25519 Signature Invalid'
                : 'Verifying Ed25519…'}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onOpenReceipt}
              className="sg-press px-2.5 py-1 rounded-[5px] bg-[#1C1C23] hover:bg-[#26262F] text-[11.5px] font-medium text-[#F4F4F5] cursor-pointer shrink-0"
            >
              Inspect <span className="font-mono text-[#8E8E98] ml-0.5">v</span>
            </button>

            {onCloseDrawer && (
              <button
                type="button"
                onClick={onCloseDrawer}
                aria-label="Close evidence drawer"
                className="sg-press inline-flex items-center justify-center w-7 h-7 rounded-[5px] bg-[#1C1C23] hover:bg-[#26262F] text-[#A1A1AA] hover:text-[#F4F4F5] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        <div className="mt-1.5 flex items-center justify-between gap-2 font-mono text-[11px] text-[#8E8E98] tabular-nums">
          <span className="truncate" title={bundle.receipt.signature.keyId}>
            key:{bundle.receipt.signature.keyId}
          </span>
          <span className="shrink-0" title={bundle.receipt.signature.payloadSha256}>
            sha256:{formatShortSha(bundle.receipt.signature.payloadSha256, 10)}
          </span>
        </div>
      </div>

      {/* Scrollable Evidence Rail */}
      <div className="flex-1 overflow-y-auto sg-scroll p-3.5 space-y-5">
        {/* Section 1: SPEC.md Clauses */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-2 px-0.5">
            <span className="text-[12px] font-medium text-[#A1A1AA]">
              SPEC.md clauses
            </span>
            {viewMode === 'sliced' && (
              <div className="inline-flex items-center p-[2px] rounded-[6px] bg-[#09090B] text-[11px]">
                <button
                  type="button"
                  onClick={() => setScopeFilter('slice')}
                  className={`px-2 py-0.5 rounded-[4px] font-medium cursor-pointer ${
                    scopeFilter === 'slice'
                      ? 'bg-[#1C1C23] text-[#F4F4F5]'
                      : 'text-[#8E8E98] hover:text-[#E4E4E7]'
                  }`}
                >
                  Slice
                </button>
                <button
                  type="button"
                  onClick={() => setScopeFilter('all')}
                  className={`px-2 py-0.5 rounded-[4px] font-medium cursor-pointer tabular-nums ${
                    scopeFilter === 'all'
                      ? 'bg-[#1C1C23] text-[#F4F4F5]'
                      : 'text-[#8E8E98] hover:text-[#E4E4E7]'
                  }`}
                >
                  All ({bundle.specClauses.length})
                </button>
              </div>
            )}
          </div>

          {isUnmappedActiveSlice ? (
            <div className="p-3 rounded-[9px] bg-[#18140F] border-l-2 border-l-amber-500 space-y-1.5">
              <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-amber-300">
                <FileWarning className="w-4 h-4 shrink-0" />
                <span>No SPEC.md clause matched</span>
              </div>
              <p className="text-[12px] leading-[1.5] text-[#E4E4E7] text-pretty">
                Unmapped scope creep detected. These changes do not trace back to any approved clause in{' '}
                <span className="font-mono text-amber-200">
                  {bundle.specPath ?? 'SPEC.md'}
                </span>
                .
              </p>
            </div>
          ) : matchedClauses.length === 0 ? (
            <div className="p-3 rounded-[9px] bg-[#15151A] text-[12px] text-[#A1A1AA]">
              No clauses linked to this view.
            </div>
          ) : (
            <div className="space-y-2">
              {matchedClauses.map((clause) => (
                <SpecClauseCard
                  key={clause.id}
                  clause={clause}
                  onJumpToFile={onJumpToFile}
                />
              ))}
            </div>
          )}
        </section>

        {/* Section 2: Context-Isolated Adversarial Findings */}
        {displayedAdversarial.length > 0 && (
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2 px-0.5">
              <span className="text-[12px] font-medium text-[#A1A1AA]">
                Adversarial findings
              </span>
              <span className="font-mono text-[11.5px] tabular-nums text-red-300">
                {displayedAdversarial.length} / {bundle.receipt.adversarialFindings.length}
              </span>
            </div>

            <div className="space-y-2.5">
              {displayedAdversarial.map((finding) => {
                const sev = getSeverityMeta(finding.severity);
                return (
                  <div
                    key={finding.id}
                    className={`p-3 rounded-[9px] border-l-2 space-y-2 ${
                      sev.tone === 'crimson'
                        ? 'bg-[#171012] border-l-red-500'
                        : 'bg-[#17140F] border-l-amber-500'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        {sev.tone === 'crimson' ? (
                          <ShieldAlert className="w-3.5 h-3.5 text-red-400 shrink-0" />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        )}
                        <span
                          className={`text-[11.5px] font-semibold ${
                            sev.tone === 'crimson' ? 'text-red-300' : 'text-amber-300'
                          }`}
                        >
                          {sev.label}
                        </span>
                      </div>
                      {finding.specClauseId && (
                        <span className="px-1.5 py-0.5 rounded-[4px] bg-white/[0.08] font-mono text-[10.5px] text-[#F4F4F5]">
                          {finding.specClauseId}
                        </span>
                      )}
                    </div>

                    <div className="text-[12.5px] font-medium text-[#F4F4F5] leading-snug">
                      {finding.title}
                    </div>

                    <div className="text-[12px] leading-[1.48] text-[#E4E4E7] text-pretty">
                      <span className="text-[#A1A1AA] font-medium">Invariant: </span>
                      {finding.invariantViolated}
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {finding.filePaths.map((fp) => (
                        <button
                          key={fp}
                          type="button"
                          onClick={() => onJumpToFile?.(fp)}
                          className="px-2 py-0.5 rounded-[4px] bg-[#0B0B0E] hover:bg-[#1C1C23] font-mono text-[10.5px] text-[#D4D4D8] truncate max-w-full cursor-pointer transition-colors"
                          title={`Jump to ${fp}`}
                        >
                          {fp}
                        </button>
                      ))}
                    </div>

                    <div className="pt-2 border-t border-white/[0.06] text-[11.5px] leading-[1.48] text-emerald-300 text-pretty">
                      <span className="font-semibold text-emerald-400 mr-1">
                        Fix:
                      </span>
                      {finding.recommendation}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Section 3: OS Split-Brain Verifier Proof */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-2 px-0.5">
            <span className="text-[12px] font-medium text-[#A1A1AA]">
              OS split-brain verifier
            </span>
            <span className="px-2 py-0.5 rounded-[4px] bg-[#15151A] font-mono text-[11px] text-[#E4E4E7]">
              {bundle.receipt.sandbox.mode}
            </span>
          </div>

          <div className="p-3 rounded-[9px] bg-[#15151A] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-[#F4F4F5]">
                <Lock className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>
                  {bundle.receipt.sandbox.isolationVerified
                    ? 'Read-only mount verified'
                    : 'Fallback isolation'}
                </span>
              </div>
              <span className="font-mono text-[11px] text-[#A1A1AA] tabular-nums">
                {formatDurationMs(bundle.receipt.summary.durationMs)}
              </span>
            </div>

            {bundle.receipt.sandbox.readOnlyPaths.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {bundle.receipt.sandbox.readOnlyPaths.map((roPath) => (
                  <span
                    key={roPath}
                    className="px-2 py-0.5 rounded-[4px] bg-[#0B0B0E] font-mono text-[11px] text-[#D4D4D8]"
                  >
                    ro:{roPath}
                  </span>
                ))}
              </div>
            )}

            <div className="px-2.5 py-2 rounded-[6px] bg-[#0B0B0E] font-mono text-[11px] leading-[1.5] text-[#D4D4D8] break-all">
              {bundle.receipt.sandbox.osProof}
            </div>
          </div>

          {/* Deterministic Checks Table */}
          {bundle.receipt.checks.length > 0 && (
            <div className="rounded-[9px] bg-[#15151A] overflow-hidden">
              <div className="px-3 py-2 bg-[#131318] flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[#A1A1AA]">
                  <Terminal className="w-3.5 h-3.5" />
                  Checks ({bundle.receipt.checks.length})
                </span>
                <span className="text-[11px] text-[#7C7C86]">
                  Click to inspect output
                </span>
              </div>
              <div>
                {bundle.receipt.checks.map((check, idx) => (
                  <CheckRow
                    key={check.name}
                    check={check}
                    defaultExpanded={
                      idx === 0 && (check.status === 'blocked' || check.status === 'fail')
                    }
                  />
                ))}
              </div>
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}
