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

function SpecClauseCard({ clause }: { clause: SpecClause }) {
  const [expanded, setExpanded] = useState(false);
  const { lead, criteria } = useMemo(
    () => parseClauseDisplay(clause.body),
    [clause.body]
  );

  return (
    <div className="p-2.5 rounded-[8px] bg-[#141418] border border-white/[0.07] space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-[11px] font-semibold text-[#FAFAFA]">
          {clause.id}
        </span>
        <span
          className={`px-1.5 py-0.5 rounded-[4px] font-mono text-[9.5px] uppercase tracking-[0.05em] border ${
            clause.priority === 'invariant'
              ? 'bg-red-500/[0.10] border-red-500/25 text-red-400'
              : clause.priority === 'must'
              ? 'bg-white/[0.06] border-white/[0.11] text-[#E4E4E7]'
              : 'bg-white/[0.03] border-white/[0.07] text-[#A1A1AA]'
          }`}
        >
          {clause.priority}
        </span>
      </div>

      <div className="text-[12px] font-medium text-[#E4E4E7] leading-snug">
        {clause.title}
      </div>

      {lead && (
        <p className="text-[11px] leading-[1.48] text-[#A1A1AA] text-pretty line-clamp-3">
          {lead}
        </p>
      )}

      {criteria.length > 0 && (
        <div className="pt-0.5">
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex items-center gap-1 font-mono text-[10px] text-[#71717A] hover:text-[#D4D4D8] cursor-pointer"
          >
            {expanded ? (
              <ChevronDown className="w-3 h-3" />
            ) : (
              <ChevronRight className="w-3 h-3" />
            )}
            <span>
              {expanded
                ? 'Hide criteria'
                : `${criteria.length} acceptance ${criteria.length === 1 ? 'criterion' : 'criteria'}`}
            </span>
          </button>

          {expanded && (
            <ul className="mt-1.5 space-y-1 pl-3 border-l border-white/[0.08]">
              {criteria.map((item, i) => (
                <li
                  key={i}
                  className="text-[11px] leading-[1.45] text-[#A1A1AA] text-pretty"
                >
                  {item}
                </li>
              ))}
            </ul>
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
    <div className="border-t border-white/[0.06] first:border-t-0">
      <button
        type="button"
        disabled={!hasOutput}
        onClick={() => hasOutput && setExpanded((prev) => !prev)}
        className={`w-full text-left px-2.5 py-1.5 flex items-center justify-between gap-2 ${
          hasOutput ? 'hover:bg-[#191920] cursor-pointer' : 'cursor-default'
        }`}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          {hasOutput ? (
            expanded ? (
              <ChevronDown className="w-3 h-3 text-[#71717A] shrink-0" />
            ) : (
              <ChevronRight className="w-3 h-3 text-[#71717A] shrink-0" />
            )
          ) : (
            <span className="w-3 h-3 shrink-0" />
          )}
          <span className="font-mono text-[11px] text-[#E4E4E7] truncate" title={check.command}>
            {check.name}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0 font-mono text-[10px] tabular-nums">
          <span className="text-[#71717A]">{formatDurationMs(check.durationMs)}</span>
          <span className="text-[#52525B]">rc:{check.exitCode}</span>
          <span
            className={`px-1.5 py-0.5 rounded-[4px] font-medium ${
              statusMeta.tone === 'emerald'
                ? 'bg-emerald-500/[0.11] text-emerald-400'
                : statusMeta.tone === 'crimson'
                ? 'bg-red-500/[0.12] text-red-400'
                : 'bg-white/[0.06] text-[#A1A1AA]'
            }`}
          >
            {statusMeta.label}
          </span>
        </div>
      </button>

      {expanded && hasOutput && (
        <div className="px-3 pb-2 pt-0.5 space-y-1.5">
          {check.summary && (
            <p className="text-[11px] text-[#A1A1AA] leading-snug">{check.summary}</p>
          )}
          {check.stderrSnippet && (
            <pre className="p-2 rounded-[5px] bg-[#09090B] border border-red-500/20 font-mono text-[10px] leading-[1.45] text-red-300/90 whitespace-pre-wrap break-all overflow-x-auto">
              {check.stderrSnippet}
            </pre>
          )}
          {check.stdoutSnippet && (
            <pre className="p-2 rounded-[5px] bg-[#09090B] border border-white/[0.07] font-mono text-[10px] leading-[1.45] text-[#A1A1AA] whitespace-pre-wrap break-all overflow-x-auto">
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
}: RightRailProps) {
  const [scopeFilter, setScopeFilter] = useState<'slice' | 'all'>('slice');

  const effectiveScope = viewMode === 'flat' ? 'all' : scopeFilter;

  const matchedClauses = useMemo(() => {
    if (effectiveScope === 'all' || !activeSlice) {
      return bundle.specClauses;
    }
    const idSet = new Set(activeSlice.specClauseIds);
    // Preserve active slice's clause priority order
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
    <aside className="w-[340px] shrink-0 bg-[#0F0F12] border-l border-white/[0.08] flex flex-col min-h-0">
      {/* Pinned Cryptographic Receipt Strip */}
      <div className="px-3.5 py-2.5 border-b border-white/[0.08] bg-[#121216] shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            {cryptoStatus.state === 'valid' ? (
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            ) : cryptoStatus.state === 'invalid' ? (
              <XCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 text-[#71717A] shrink-0" />
            )}
            <span
              className={`text-[11.5px] font-medium truncate ${
                cryptoStatus.state === 'valid'
                  ? 'text-emerald-400'
                  : cryptoStatus.state === 'invalid'
                  ? 'text-red-400'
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

          <button
            type="button"
            onClick={onOpenReceipt}
            className="sg-press px-2 py-0.5 rounded-[5px] bg-[#1C1C22] hover:bg-[#26262F] border border-white/[0.1] font-mono text-[10.5px] text-[#E4E4E7] cursor-pointer shrink-0"
          >
            Inspect <span className="text-[#71717A]">v</span>
          </button>
        </div>

        <div className="mt-1.5 flex items-center justify-between gap-2 font-mono text-[10px] text-[#71717A] tabular-nums">
          <span className="truncate" title={bundle.receipt.signature.keyId}>
            key:{bundle.receipt.signature.keyId}
          </span>
          <span className="shrink-0" title={bundle.receipt.signature.payloadSha256}>
            sha256:{formatShortSha(bundle.receipt.signature.payloadSha256, 10)}
          </span>
        </div>
      </div>

      {/* Scrollable Evidence Rail */}
      <div className="flex-1 overflow-y-auto sg-scroll divide-y divide-white/[0.07]">
        {/* Section 1: SPEC.md Clauses */}
        <section className="p-3.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px] font-medium uppercase tracking-[0.08em] text-[#71717A]">
              SPEC.md Clauses
            </span>
            {viewMode === 'sliced' && (
              <div className="inline-flex items-center p-[2px] rounded-[5px] bg-[#09090B] border border-white/[0.08] font-mono text-[10px]">
                <button
                  type="button"
                  onClick={() => setScopeFilter('slice')}
                  className={`px-1.5 py-0.5 rounded-[3px] cursor-pointer ${
                    scopeFilter === 'slice'
                      ? 'bg-[#1C1C22] text-[#FAFAFA]'
                      : 'text-[#71717A] hover:text-[#D4D4D8]'
                  }`}
                >
                  Slice
                </button>
                <button
                  type="button"
                  onClick={() => setScopeFilter('all')}
                  className={`px-1.5 py-0.5 rounded-[3px] cursor-pointer ${
                    scopeFilter === 'all'
                      ? 'bg-[#1C1C22] text-[#FAFAFA]'
                      : 'text-[#71717A] hover:text-[#D4D4D8]'
                  }`}
                >
                  All ({bundle.specClauses.length})
                </button>
              </div>
            )}
          </div>

          {isUnmappedActiveSlice ? (
            <div className="p-2.5 rounded-[8px] bg-[#16120C] border border-amber-500/30 space-y-1">
              <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-amber-400">
                <FileWarning className="w-3.5 h-3.5 shrink-0" />
                <span>No SPEC.md Clause Matched</span>
              </div>
              <p className="text-[11px] leading-[1.45] text-[#D4D4D8] text-pretty">
                Unmapped Scope Creep detected. These mutations do not trace back to any approved clause in{' '}
                <span className="font-mono text-amber-300/90">
                  {bundle.specPath ?? 'SPEC.md'}
                </span>
                .
              </p>
            </div>
          ) : matchedClauses.length === 0 ? (
            <div className="p-2.5 rounded-[8px] bg-[#141418] border border-white/[0.07] text-[11.5px] text-[#71717A]">
              No clauses linked to this view.
            </div>
          ) : (
            <div className="space-y-2">
              {matchedClauses.map((clause) => (
                <SpecClauseCard key={clause.id} clause={clause} />
              ))}
            </div>
          )}
        </section>

        {/* Section 2: Context-Isolated Adversarial Findings (surfaced immediately when linked!) */}
        {displayedAdversarial.length > 0 && (
          <section className="p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10.5px] font-medium uppercase tracking-[0.08em] text-[#71717A]">
                Adversarial Findings
              </span>
              <span className="font-mono text-[10.5px] tabular-nums text-red-400">
                {displayedAdversarial.length} / {bundle.receipt.adversarialFindings.length}
              </span>
            </div>

            <div className="space-y-2">
              {displayedAdversarial.map((finding) => {
                const sev = getSeverityMeta(finding.severity);
                return (
                  <div
                    key={finding.id}
                    className={`p-2.5 rounded-[8px] border space-y-1.5 ${
                      sev.tone === 'crimson'
                        ? 'bg-[#150E10] border-red-500/25'
                        : 'bg-[#141418] border-amber-500/25'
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
                          className={`font-mono text-[10px] font-semibold uppercase tracking-[0.05em] ${
                            sev.tone === 'crimson' ? 'text-red-400' : 'text-amber-400'
                          }`}
                        >
                          {sev.label}
                        </span>
                      </div>
                      {finding.specClauseId && (
                        <span className="px-1.5 py-0.5 rounded-[4px] bg-white/[0.06] border border-white/[0.1] font-mono text-[10px] text-[#E4E4E7]">
                          {finding.specClauseId}
                        </span>
                      )}
                    </div>

                    <div className="text-[11.5px] font-medium text-[#FAFAFA] leading-snug">
                      {finding.title}
                    </div>

                    <div className="text-[11px] leading-[1.42] text-[#D4D4D8] text-pretty">
                      <span className="text-[#71717A] font-medium">Invariant: </span>
                      {finding.invariantViolated}
                    </div>

                    <div className="flex flex-wrap gap-1">
                      {finding.filePaths.map((fp) => (
                        <span
                          key={fp}
                          className="px-1.5 py-0.5 rounded-[4px] bg-[#09090B] border border-white/[0.08] font-mono text-[9.5px] text-[#A1A1AA] truncate max-w-full"
                          title={fp}
                        >
                          {fp}
                        </span>
                      ))}
                    </div>

                    <div className="pt-1 border-t border-white/[0.06] text-[10.5px] leading-[1.42] text-emerald-300/90 text-pretty">
                      <span className="font-mono text-[9.5px] uppercase tracking-[0.04em] text-emerald-400/80 mr-1">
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
        <section className="p-3.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px] font-medium uppercase tracking-[0.08em] text-[#71717A]">
              OS Split-Brain Verifier
            </span>
            <span className="px-1.5 py-0.5 rounded-[4px] bg-[#141418] border border-white/[0.09] font-mono text-[10px] text-[#D4D4D8]">
              {bundle.receipt.sandbox.mode}
            </span>
          </div>

          <div className="p-2.5 rounded-[8px] bg-[#141418] border border-white/[0.07] space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-[#E4E4E7]">
                <Lock className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>
                  {bundle.receipt.sandbox.isolationVerified
                    ? 'Read-Only Mount Verified'
                    : 'Fallback Isolation'}
                </span>
              </div>
              <span className="font-mono text-[10px] text-[#71717A] tabular-nums">
                {formatDurationMs(bundle.receipt.summary.durationMs)}
              </span>
            </div>

            {bundle.receipt.sandbox.readOnlyPaths.length > 0 && (
              <div className="flex flex-wrap items-center gap-1">
                {bundle.receipt.sandbox.readOnlyPaths.map((roPath) => (
                  <span
                    key={roPath}
                    className="px-1.5 py-0.5 rounded-[4px] bg-[#09090B] border border-white/[0.08] font-mono text-[10px] text-[#A1A1AA]"
                  >
                    ro:{roPath}
                  </span>
                ))}
              </div>
            )}

            <div className="px-2 py-1.5 rounded-[5px] bg-[#09090B] border border-white/[0.06] font-mono text-[10px] leading-[1.45] text-[#A1A1AA] break-all">
              {bundle.receipt.sandbox.osProof}
            </div>
          </div>

          {/* Deterministic Checks Table */}
          {bundle.receipt.checks.length > 0 && (
            <div className="rounded-[8px] bg-[#141418] border border-white/[0.07] overflow-hidden">
              <div className="px-2.5 py-1.5 bg-[#121216] border-b border-white/[0.06] flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.06em] text-[#71717A]">
                  <Terminal className="w-3 h-3" />
                  Checks ({bundle.receipt.checks.length})
                </span>
                <span className="font-mono text-[9.5px] text-[#52525B]">
                  expand for stderr
                </span>
              </div>
              <div>
                {bundle.receipt.checks.map((check, idx) => (
                  <CheckRow
                    key={check.name}
                    check={check}
                    defaultExpanded={idx === 0 && (check.status === 'blocked' || check.status === 'fail')}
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
