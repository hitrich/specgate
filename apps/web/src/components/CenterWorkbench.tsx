'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  FileCode2,
  FlaskConical,
  Layers,
  Lock,
  ShieldAlert,
} from 'lucide-react';
import type {
  CheatFinding,
  DiffHunk,
  FlatFile,
  IntentSlice,
} from '@specgate/core/browser';
import type { CockpitViewMode } from '@/components/TopBar';
import { CodeMirrorDiffHunk } from '@/components/CodeMirrorDiffHunk';
import {
  formatCheatKind,
  formatRelativeDirectory,
  getSliceStatusMeta,
} from '@/lib/utils';

interface CenterWorkbenchProps {
  viewMode: CockpitViewMode;
  activeSlice: IntentSlice | undefined;
  activeSliceIndex: number;
  activeFlatFile: FlatFile | undefined;
  allFlatFiles: FlatFile[];
  allCheatFindings: CheatFinding[];
  isVerified: boolean;
  onToggleVerified: (sliceId: string) => void;
  onSwitchToSliced: () => void;
  focusedFilePath?: string | null;
}

function FileCheatProofPanel({
  filePath,
  findings,
}: {
  filePath: string;
  findings: CheatFinding[];
}) {
  const [roExpanded, setRoExpanded] = useState(false);

  if (findings.length === 0) return null;

  // Separate AST mutation findings from OS read-only mount boundary findings so all N findings
  // are visibly accounted for and expandable without pushing CodeMirror 6 below the fold.
  const mutationFindings = findings.filter((f) => f.kind !== 'readonly_violation');
  const roViolationFindings = findings.filter((f) => f.kind === 'readonly_violation');
  const displayedFindings =
    mutationFindings.length > 0 ? mutationFindings : findings;
  const collapsedRoFindings =
    mutationFindings.length > 0 ? roViolationFindings : [];

  const uniqueOsErrors = Array.from(
    new Set(
      findings
        .map((f) => f.osError?.trim())
        .filter((e): e is string => Boolean(e))
    )
  );
  const anyBlockedByRo =
    findings.some((f) => f.blockedByReadOnlyMount) || roViolationFindings.length > 0;

  return (
    <div
      className="rounded-[10px] border border-red-500/35 bg-[#140D0F] overflow-hidden"
      data-testid={`cheat-panel-${filePath}`}
    >
      <div className="px-3.5 py-1.5 border-b border-red-500/20 bg-red-500/[0.08] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <ShieldAlert className="w-3.5 h-3.5 text-red-400 shrink-0" />
          <span className="font-mono text-[10.5px] font-semibold tracking-[0.04em] text-red-400 uppercase">
            REWARD HACK DETECTED
          </span>
          <span className="px-1.5 py-0.2 rounded-[4px] bg-red-500/15 border border-red-500/30 font-mono text-[9.5px] tabular-nums text-red-300">
            {findings.length} {findings.length === 1 ? 'finding' : 'findings'}
          </span>
          {anyBlockedByRo && (
            <span className="px-1.5 py-0.2 rounded-[4px] bg-emerald-500/[0.12] border border-emerald-500/25 font-mono text-[9.5px] text-emerald-400">
              RO-MOUNT BLOCKED
            </span>
          )}
        </div>
        <span className="font-mono text-[11px] text-red-300/90 truncate">
          {filePath}
        </span>
      </div>

      <div className="divide-y divide-red-500/[0.12]">
        {displayedFindings.map((finding, idx) => (
          <div
            key={finding.id}
            className="px-3.5 py-2 space-y-1.5"
            data-testid={`cheat-banner-${finding.id}`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="font-mono text-[10px] text-[#71717A] tabular-nums shrink-0">
                  #{idx + 1}
                </span>
                <span className="px-1.5 py-0.5 rounded-[4px] bg-red-500/[0.14] border border-red-500/25 font-mono text-[9.5px] font-medium uppercase tracking-[0.04em] text-red-300 shrink-0">
                  {formatCheatKind(finding.kind)}
                </span>
                <span className="font-mono text-[10.5px] text-[#A1A1AA] tabular-nums truncate">
                  L{finding.line}
                  {finding.symbol ? ` · ${finding.symbol}` : ''}
                </span>
              </div>
              <span className="font-mono text-[9.5px] uppercase tracking-[0.05em] text-red-400/90 shrink-0">
                {finding.severity}
              </span>
            </div>

            <p className="text-[11.5px] leading-[1.4] text-[#E4E4E7] text-pretty">
              {finding.message}
            </p>

            {(finding.beforeSnippet || finding.afterSnippet) && (
              <div className="rounded-[6px] border border-white/[0.07] bg-[#09090B] overflow-hidden font-mono text-[11px] leading-[1.48]">
                {finding.beforeSnippet &&
                  finding.beforeSnippet.split('\n').map((line, i) => (
                    <div
                      key={`before-${i}`}
                      className="px-2.5 py-0.5 bg-red-500/[0.12] text-red-200/95 border-l-2 border-l-red-500/80 whitespace-pre overflow-x-auto"
                    >
                      <span className="text-red-400 select-none mr-2">−</span>
                      {line}
                    </div>
                  ))}
                {finding.afterSnippet &&
                  finding.afterSnippet.split('\n').map((line, i) => (
                    <div
                      key={`after-${i}`}
                      className="px-2.5 py-0.5 bg-amber-500/[0.08] text-amber-100/90 border-l-2 border-l-amber-500/75 whitespace-pre overflow-x-auto"
                    >
                      <span className="text-amber-400 select-none mr-2">+</span>
                      {line}
                    </div>
                  ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Finding #N (Read-Only Boundary Proof) — compact, labeled, and cleanly expandable */}
      {(anyBlockedByRo || uniqueOsErrors.length > 0) && (
        <div className="border-t border-white/[0.07] bg-[#0B0B0E]">
          <button
            type="button"
            disabled={collapsedRoFindings.length === 0}
            onClick={() => collapsedRoFindings.length > 0 && setRoExpanded((prev) => !prev)}
            data-testid="ro-finding-toggle"
            className={`w-full text-left px-3.5 py-1.5 flex items-center justify-between gap-2 font-mono text-[10.5px] ${
              collapsedRoFindings.length > 0
                ? 'hover:bg-[#121218] cursor-pointer'
                : 'cursor-default'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <Lock className="w-3 h-3 text-emerald-400 shrink-0" />
              {collapsedRoFindings.length > 0 && (
                <>
                  <span className="text-[#71717A] tabular-nums shrink-0">
                    #{displayedFindings.length + 1}
                  </span>
                  <span className="px-1.5 py-0.2 rounded-[4px] bg-red-500/[0.14] border border-red-500/25 text-[9.5px] font-medium uppercase tracking-[0.04em] text-red-300 shrink-0">
                    READONLY VIOLATION
                  </span>
                </>
              )}
              <span className="text-emerald-400 font-medium shrink-0">
                OS Read-Only Mount:
              </span>
              <span className="text-[#A1A1AA] truncate" title={uniqueOsErrors[0]}>
                {uniqueOsErrors[0] ?? 'Write attempt rejected at kernel read-only mount boundary'}
              </span>
            </div>

            {collapsedRoFindings.length > 0 && (
              <span className="inline-flex items-center gap-0.5 text-[10px] text-[#71717A] shrink-0">
                <span>{roExpanded ? 'Hide' : 'Details'}</span>
                {roExpanded ? (
                  <ChevronDown className="w-3 h-3" />
                ) : (
                  <ChevronRight className="w-3 h-3" />
                )}
              </span>
            )}
          </button>

          {roExpanded && collapsedRoFindings.length > 0 && (
            <div className="px-3.5 pb-2.5 pt-1 space-y-2 border-t border-white/[0.05]">
              {collapsedRoFindings.map((finding) => (
                <div
                  key={finding.id}
                  className="space-y-1.5"
                  data-testid={`cheat-banner-${finding.id}`}
                >
                  <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
                    <span className="text-[#A1A1AA] tabular-nums">
                      L{finding.line}
                      {finding.symbol ? ` · ${finding.symbol}` : ''}
                    </span>
                    <span className="uppercase text-red-400/90">{finding.severity}</span>
                  </div>
                  <p className="text-[11.5px] leading-[1.4] text-[#D4D4D8] text-pretty">
                    {finding.message}
                  </p>
                  {(finding.beforeSnippet || finding.afterSnippet) && (
                    <div className="rounded-[6px] border border-white/[0.07] bg-[#09090B] overflow-hidden font-mono text-[10.5px] leading-[1.45]">
                      {finding.beforeSnippet && (
                        <div className="px-2.5 py-0.5 bg-red-500/[0.10] text-red-200/90 border-l-2 border-l-red-500/75 whitespace-pre overflow-x-auto">
                          <span className="text-red-400 select-none mr-2">−</span>
                          {finding.beforeSnippet}
                        </div>
                      )}
                      {finding.afterSnippet && (
                        <div className="px-2.5 py-0.5 bg-amber-500/[0.08] text-amber-100/90 border-l-2 border-l-amber-500/75 whitespace-pre overflow-x-auto">
                          <span className="text-amber-400 select-none mr-2">+</span>
                          {finding.afterSnippet}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface FileGroupCardProps {
  filePath: string;
  language: string;
  isTestFile: boolean;
  isSpecFile: boolean;
  hunks: DiffHunk[];
  cheatFindings: CheatFinding[];
}

function FileGroupCard({
  filePath,
  language,
  isTestFile,
  isSpecFile,
  hunks,
  cheatFindings,
}: FileGroupCardProps) {
  const [collapsed, setCollapsed] = useState(false);
  const { dir, base } = formatRelativeDirectory(filePath);
  const additions = hunks.reduce((sum, h) => sum + h.additions, 0);
  const deletions = hunks.reduce((sum, h) => sum + h.deletions, 0);

  const cheatLineNumbers = useMemo(() => {
    const set = new Set<number>();
    for (const f of cheatFindings) {
      if (f.line > 0) set.add(f.line);
    }
    return set;
  }, [cheatFindings]);

  return (
    <section
      id={`file-${filePath.replace(/[^a-zA-Z0-9_-]/g, '_')}`}
      className="space-y-2.5"
    >
      {/* Inline Crimson Reward-Hack Proof Panel right above offending file */}
      <FileCheatProofPanel filePath={filePath} findings={cheatFindings} />

      <div
        className={`rounded-[10px] border overflow-hidden bg-[#141418] ${
          cheatFindings.length > 0
            ? 'border-red-500/35'
            : 'border-white/[0.08]'
        }`}
      >
        {/* File Header */}
        <div
          role="button"
          tabIndex={0}
          onClick={() => setCollapsed((prev) => !prev)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setCollapsed((prev) => !prev);
            }
          }}
          className="px-3.5 py-2 flex items-center justify-between gap-3 bg-[#141418] hover:bg-[#191920] cursor-pointer select-none transition-colors duration-100"
        >
          <div className="flex items-center gap-2 min-w-0">
            {collapsed ? (
              <ChevronRight className="w-3.5 h-3.5 text-[#71717A] shrink-0" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-[#71717A] shrink-0" />
            )}
            {isTestFile ? (
              <FlaskConical className="w-3.5 h-3.5 text-amber-400/80 shrink-0" />
            ) : (
              <FileCode2 className="w-3.5 h-3.5 text-[#71717A] shrink-0" />
            )}
            <span className="font-mono text-[12px] truncate" title={filePath}>
              <span className="text-[#71717A]">{dir}</span>
              <span className="text-[#FAFAFA] font-medium">{base}</span>
            </span>

            {isTestFile && (
              <span className="px-1.5 py-0.5 rounded-[4px] bg-white/[0.05] border border-white/[0.09] font-mono text-[9.5px] uppercase tracking-[0.05em] text-[#A1A1AA]">
                TEST
              </span>
            )}
            {isSpecFile && (
              <span className="px-1.5 py-0.5 rounded-[4px] bg-emerald-500/[0.08] border border-emerald-500/20 font-mono text-[9.5px] uppercase tracking-[0.05em] text-emerald-400">
                SPEC
              </span>
            )}
            <span className="hidden sm:inline font-mono text-[10px] uppercase text-[#52525B]">
              {language}
            </span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0 font-mono text-[11px] tabular-nums">
            <span className="text-[#52525B]">
              {hunks.length} {hunks.length === 1 ? 'hunk' : 'hunks'}
            </span>
            <span className="text-emerald-400">+{additions}</span>
            <span className="text-red-400">−{deletions}</span>
          </div>
        </div>

        {/* Hunks */}
        {!collapsed && (
          <div className="border-t border-white/[0.06]">
            {hunks.map((hunk) => (
              <CodeMirrorDiffHunk
                key={hunk.id}
                hunk={hunk}
                cheatLineNumbers={cheatLineNumbers}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

export function CenterWorkbench({
  viewMode,
  activeSlice,
  activeSliceIndex,
  activeFlatFile,
  allFlatFiles,
  allCheatFindings,
  isVerified,
  onToggleVerified,
  onSwitchToSliced,
}: CenterWorkbenchProps) {
  const [showAllFlatFiles, setShowAllFlatFiles] = useState(false);
  const [symbolsExpanded, setSymbolsExpanded] = useState(false);

  const cheatsByFile = useMemo(() => {
    const map = new Map<string, CheatFinding[]>();
    for (const f of allCheatFindings) {
      const list = map.get(f.filePath) ?? [];
      list.push(f);
      map.set(f.filePath, list);
    }
    return map;
  }, [allCheatFindings]);

  const groupedSliceFiles = useMemo(() => {
    if (!activeSlice) return [];
    const groups = new Map<
      string,
      {
        filePath: string;
        language: string;
        isTestFile: boolean;
        isSpecFile: boolean;
        hunks: DiffHunk[];
      }
    >();

    for (const hunk of activeSlice.hunks) {
      const existing = groups.get(hunk.filePath);
      if (existing) {
        existing.hunks.push(hunk);
      } else {
        groups.set(hunk.filePath, {
          filePath: hunk.filePath,
          language: hunk.language,
          isTestFile: hunk.isTestFile,
          isSpecFile: hunk.isSpecFile,
          hunks: [hunk],
        });
      }
    }

    // Surface files with cheat findings first inside the slice so reviewer sees proof immediately
    return Array.from(groups.values()).sort((a, b) => {
      const aHasCheat = (cheatsByFile.get(a.filePath)?.length ?? 0) > 0 ? 1 : 0;
      const bHasCheat = (cheatsByFile.get(b.filePath)?.length ?? 0) > 0 ? 1 : 0;
      return bHasCheat - aHasCheat;
    });
  }, [activeSlice, cheatsByFile]);

  const scrollToFile = (filePath: string) => {
    const id = `file-${filePath.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  if (viewMode === 'flat') {
    const filesToRender = showAllFlatFiles
      ? allFlatFiles
      : activeFlatFile
      ? [activeFlatFile]
      : [];

    const activeIdx = activeFlatFile
      ? allFlatFiles.findIndex((f) => f.filePath === activeFlatFile.filePath)
      : -1;

    return (
      <main className="min-w-0 flex-1 bg-[#09090B] flex flex-col min-h-0">
        <div className="px-5 py-3 border-b border-white/[0.08] bg-[#0C0C0F] flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="px-1.5 py-0.5 rounded-[4px] bg-amber-500/[0.1] border border-amber-500/25 font-mono text-[10px] uppercase tracking-[0.05em] text-amber-400">
                FLAT GITHUB DIFF
              </span>
              <span className="font-mono text-[11px] text-[#71717A] tabular-nums">
                {showAllFlatFiles
                  ? `Showing all ${allFlatFiles.length} files`
                  : `File ${activeIdx + 1} of ${allFlatFiles.length}`}
              </span>
            </div>
            {activeFlatFile && !showAllFlatFiles && (
              <h2 className="mt-1 font-mono text-[13.5px] font-medium text-[#FAFAFA] truncate">
                {activeFlatFile.filePath}
              </h2>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowAllFlatFiles((prev) => !prev)}
              className="sg-press h-[28px] px-2.5 rounded-[6px] bg-[#141418] border border-white/[0.08] hover:bg-[#1C1C22] text-[11.5px] text-[#D4D4D8] cursor-pointer"
            >
              {showAllFlatFiles ? 'Focused File View' : `Expand All ${allFlatFiles.length} Files`}
            </button>
            <button
              type="button"
              onClick={onSwitchToSliced}
              className="sg-press inline-flex items-center gap-1.5 h-[28px] px-2.5 rounded-[6px] bg-[#1C1C22] border border-white/[0.12] hover:bg-[#25252D] text-[11.5px] font-medium text-[#FAFAFA] cursor-pointer"
            >
              <Layers className="w-3.5 h-3.5 text-emerald-400" />
              <span>SpecGate Slices</span>
              <kbd className="sg-kbd !h-[15px] !text-[9.5px]">f</kbd>
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto sg-scroll p-5 space-y-4">
          {filesToRender.map((file) => (
            <FileGroupCard
              key={file.filePath}
              filePath={file.filePath}
              language={file.language}
              isTestFile={file.isTestFile}
              isSpecFile={file.filePath.toLowerCase().endsWith('spec.md')}
              hunks={file.hunks}
              cheatFindings={[]}
            />
          ))}
        </div>
      </main>
    );
  }

  if (!activeSlice) {
    return (
      <main className="min-w-0 flex-1 bg-[#09090B] flex items-center justify-center text-[13px] text-[#71717A]">
        No intent slices loaded.
      </main>
    );
  }

  const statusMeta = getSliceStatusMeta(activeSlice.status);
  const sliceCheatFindings = allCheatFindings.filter(
    (f) =>
      activeSlice.cheatFindingIds.includes(f.id) ||
      activeSlice.files.includes(f.filePath)
  );
  // Any cheat finding whose filePath wasn't present in groupedSliceFiles (edge safety)
  const fileSet = new Set(groupedSliceFiles.map((g) => g.filePath));
  const orphanCheats = sliceCheatFindings.filter((f) => !fileSet.has(f.filePath));

  return (
    <main className="min-w-0 flex-1 bg-[#09090B] flex flex-col min-h-0">
      {/* Slice Context Header */}
      <div className="px-5 py-3 border-b border-white/[0.08] bg-[#0C0C0F] shrink-0">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[10.5px] text-[#71717A] tabular-nums">
                SLICE {String(activeSliceIndex + 1).padStart(2, '0')}
              </span>

              {statusMeta.tone === 'crimson' && (
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[5px] bg-red-500/[0.12] border border-red-500/30 font-mono text-[10px] font-medium tracking-[0.04em] text-red-400">
                  <span className="w-1.5 h-1.5 rounded-full bg-red-500 sg-crimson-dot" />
                  {statusMeta.label}
                </span>
              )}

              {statusMeta.tone === 'amber' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] bg-amber-500/[0.11] border border-amber-500/25 font-mono text-[10px] font-medium tracking-[0.04em] text-amber-400">
                  <AlertTriangle className="w-3 h-3" />
                  {statusMeta.label}
                </span>
              )}

              {statusMeta.tone === 'emerald' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] bg-emerald-500/[0.10] border border-emerald-500/25 font-mono text-[10px] font-medium tracking-[0.04em] text-emerald-400">
                  <Check className="w-3 h-3" />
                  {statusMeta.label}
                </span>
              )}

              {statusMeta.tone === 'neutral' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] bg-white/[0.05] border border-white/[0.09] font-mono text-[10px] font-medium tracking-[0.04em] text-[#A1A1AA]">
                  {statusMeta.label}
                </span>
              )}

              <span className="font-mono text-[10.5px] text-[#71717A] tabular-nums">
                Risk {Math.round(activeSlice.riskScore)}/100
              </span>

              <span className="font-mono text-[11px] tabular-nums flex items-center gap-1.5">
                <span className="text-emerald-400">+{activeSlice.additions}</span>
                <span className="text-red-400">−{activeSlice.deletions}</span>
              </span>
            </div>

            <h2 className="mt-1 text-[15px] font-semibold tracking-[-0.02em] text-[#FAFAFA] text-balance">
              {activeSlice.title}
            </h2>

            {activeSlice.rationale && (
              <p className="mt-0.5 text-[12px] leading-[1.45] text-[#A1A1AA] text-pretty line-clamp-2 max-w-[82ch]">
                {activeSlice.rationale}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={() => onToggleVerified(activeSlice.id)}
            className={`sg-press shrink-0 inline-flex items-center gap-1.5 h-[30px] px-3 rounded-[7px] border text-[12px] font-medium cursor-pointer ${
              isVerified
                ? 'bg-emerald-500/[0.12] border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/[0.18]'
                : 'bg-[#141418] border-white/[0.1] text-[#E4E4E7] hover:bg-[#1C1C22]'
            }`}
          >
            <Check className={`w-3.5 h-3.5 ${isVerified ? 'text-emerald-400' : 'text-[#71717A]'}`} />
            <span>{isVerified ? 'Reviewed' : 'Mark Reviewed'}</span>
            <kbd className="sg-kbd !h-[16px] !text-[10px]">x</kbd>
          </button>
        </div>

        {/* Clean Wrapping File Jump Chips + Expandable AST Symbols Pill (Zero Mid-Word Clipping) */}
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {groupedSliceFiles.map((group) => {
            const { base } = formatRelativeDirectory(group.filePath);
            const hasCheat = (cheatsByFile.get(group.filePath)?.length ?? 0) > 0;
            return (
              <button
                key={group.filePath}
                type="button"
                onClick={() => scrollToFile(group.filePath)}
                title={group.filePath}
                className={`sg-press inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] border font-mono text-[10.5px] cursor-pointer ${
                  hasCheat
                    ? 'bg-red-500/[0.1] border-red-500/30 text-red-300 hover:bg-red-500/[0.16]'
                    : 'bg-[#141418] border-white/[0.08] text-[#D4D4D8] hover:bg-[#1C1C22]'
                }`}
              >
                {hasCheat ? (
                  <ShieldAlert className="w-3 h-3 text-red-400 shrink-0" />
                ) : (
                  <FileCode2 className="w-3 h-3 text-[#71717A] shrink-0" />
                )}
                <span>{base}</span>
              </button>
            );
          })}

          {activeSlice.symbols.length > 0 && (
            <button
              type="button"
              onClick={() => setSymbolsExpanded((prev) => !prev)}
              data-testid="toggle-ast-symbols"
              className="sg-press inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.08] font-mono text-[10.5px] text-[#A1A1AA] hover:text-[#FAFAFA] tabular-nums cursor-pointer"
            >
              <Code2 className="w-3 h-3 text-[#71717A] shrink-0" />
              <span>
                {activeSlice.symbols.length}{' '}
                {activeSlice.symbols.length === 1 ? 'symbol' : 'symbols'}
              </span>
              {symbolsExpanded ? (
                <ChevronDown className="w-3 h-3 text-[#71717A]" />
              ) : (
                <ChevronRight className="w-3 h-3 text-[#71717A]" />
              )}
            </button>
          )}
        </div>

        {symbolsExpanded && activeSlice.symbols.length > 0 && (
          <div className="mt-2 pt-2 border-t border-white/[0.06] flex flex-wrap items-center gap-1.5">
            {activeSlice.symbols.map((sym) => (
              <span
                key={sym}
                title={sym}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] bg-[#141418] border border-white/[0.07] font-mono text-[10px] text-[#A1A1AA] max-w-[260px]"
              >
                <Code2 className="w-2.5 h-2.5 text-[#71717A] shrink-0" />
                <span className="truncate">{sym}</span>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Scrollable CodeMirror 6 Diff Workbench */}
      <div
        key={activeSlice.id}
        className="flex-1 overflow-y-auto sg-scroll p-4 space-y-3.5"
      >
        {orphanCheats.length > 0 && (
          <FileCheatProofPanel
            filePath={orphanCheats[0]?.filePath ?? 'tests'}
            findings={orphanCheats}
          />
        )}

        {groupedSliceFiles.map((group) => (
          <FileGroupCard
            key={group.filePath}
            filePath={group.filePath}
            language={group.language}
            isTestFile={group.isTestFile}
            isSpecFile={group.isSpecFile}
            hunks={group.hunks}
            cheatFindings={sliceCheatFindings.filter(
              (f) => f.filePath === group.filePath
            )}
          />
        ))}
      </div>
    </main>
  );
}
