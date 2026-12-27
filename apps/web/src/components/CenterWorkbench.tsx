'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  FileCode2,
  FlaskConical,
  FolderGit2,
  Layers,
  Lock,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type {
  CheatFinding,
  DiffHunk,
  FlatFile,
  IntentSlice,
  ReceiptVerdict,
} from '@specgate/core/browser';
import type { CockpitViewMode } from '@/components/TopBar';
import { CodeMirrorDiffHunk } from '@/components/CodeMirrorDiffHunk';
import {
  formatCheatKind,
  formatRelativeDirectory,
  getSliceStatusMeta,
  toFileAnchorId,
  toHunkAnchorId,
} from '@/lib/utils';

export interface WorkbenchJumpRequest {
  type: 'file' | 'symbol';
  target: string;
  nonce: number;
}

interface CenterWorkbenchProps {
  viewMode: CockpitViewMode;
  bundleVerdict: ReceiptVerdict;
  activeSlice: IntentSlice | undefined;
  activeSliceIndex: number;
  activeFlatFile: FlatFile | undefined;
  allFlatFiles: FlatFile[];
  allCheatFindings: CheatFinding[];
  isVerified: boolean;
  onToggleVerified: (sliceId: string) => void;
  onSwitchToSliced: () => void;
  onLoadDemo?: () => void;
  jumpRequest?: WorkbenchJumpRequest | null;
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
      className="rounded-[10px] bg-[#161012] border-l-[3px] border-l-red-500 overflow-hidden"
      data-testid={`cheat-panel-${filePath}`}
    >
      {/* Header Strip */}
      <div className="px-4 py-2.5 bg-red-500/[0.08] flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <ShieldAlert className="w-4 h-4 text-red-400 shrink-0" />
          <span className="font-mono text-[11.5px] font-semibold tracking-[0.03em] text-red-300">
            REWARD HACK DETECTED
          </span>
          <span className="px-2 py-0.5 rounded-[4px] bg-red-500/[0.18] font-mono text-[11px] tabular-nums text-red-200">
            {findings.length} {findings.length === 1 ? 'finding' : 'findings'}
          </span>
          {anyBlockedByRo && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-emerald-500/[0.15] text-[11px] font-medium text-emerald-300">
              <Lock className="w-3 h-3" />
              RO-mount blocked
            </span>
          )}
        </div>
        <span className="font-mono text-[11.5px] text-red-200/90 truncate">
          {filePath}
        </span>
      </div>

      {/* High-Contrast Mutation Proof Spotlights */}
      <div className="divide-y divide-white/[0.05]">
        {displayedFindings.map((finding, idx) => (
          <div
            key={finding.id}
            className="px-4 py-3 space-y-2"
            data-testid={`cheat-banner-${finding.id}`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span className="font-mono text-[11px] text-[#8E8E98] tabular-nums shrink-0">
                  #{idx + 1}
                </span>
                <span className="px-2 py-0.5 rounded-[4px] bg-red-500/[0.16] text-[11.5px] font-medium text-red-200 shrink-0">
                  {formatCheatKind(finding.kind)}
                </span>
                <span className="font-mono text-[11.5px] text-[#D4D4D8] tabular-nums truncate">
                  Line {finding.line}
                  {finding.symbol ? ` · ${finding.symbol}` : ''}
                </span>
              </div>
              <span className="text-[11px] font-semibold capitalize text-red-300 shrink-0">
                {finding.severity}
              </span>
            </div>

            <p className="text-[12.5px] leading-[1.48] text-[#F4F4F5] text-pretty">
              {finding.message}
            </p>

            {(finding.beforeSnippet || finding.afterSnippet) && (
              <div className="rounded-[7px] bg-[#0B0B0E] overflow-hidden font-mono text-[12.5px] leading-[1.55]">
                {finding.beforeSnippet &&
                  finding.beforeSnippet.split('\n').map((line, i) => (
                    <div
                      key={`before-${i}`}
                      className="px-3 py-1 bg-red-500/[0.14] text-red-100 border-l-[3px] border-l-red-500 whitespace-pre overflow-x-auto"
                    >
                      <span className="text-red-400 select-none mr-2.5 font-semibold">−</span>
                      {line}
                    </div>
                  ))}
                {finding.afterSnippet &&
                  finding.afterSnippet.split('\n').map((line, i) => (
                    <div
                      key={`after-${i}`}
                      className="px-3 py-1 bg-amber-500/[0.11] text-amber-100 border-l-[3px] border-l-amber-400 whitespace-pre overflow-x-auto"
                    >
                      <span className="text-amber-300 select-none mr-2.5 font-semibold">+</span>
                      {line}
                    </div>
                  ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Kernel Read-Only Mount Proof Strip */}
      {(anyBlockedByRo || uniqueOsErrors.length > 0) && (
        <div className="border-t border-white/[0.06] bg-[#0D0D11]">
          <button
            type="button"
            disabled={collapsedRoFindings.length === 0}
            onClick={() => collapsedRoFindings.length > 0 && setRoExpanded((prev) => !prev)}
            data-testid="ro-finding-toggle"
            className={`w-full text-left px-4 py-2 flex items-center justify-between gap-2 text-[11.5px] ${
              collapsedRoFindings.length > 0
                ? 'hover:bg-[#14141B] cursor-pointer'
                : 'cursor-default'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <Lock className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span className="text-emerald-300 font-medium shrink-0">
                OS Kernel Proof:
              </span>
              <span
                className="font-mono text-[11.5px] text-[#E4E4E7] truncate"
                title={uniqueOsErrors[0]}
              >
                {uniqueOsErrors[0] ?? 'EROFS: write rejected at kernel read-only mount boundary'}
              </span>
            </div>

            {collapsedRoFindings.length > 0 && (
              <span className="inline-flex items-center gap-1 text-[11px] text-[#A1A1AA] shrink-0">
                <span>{roExpanded ? 'Hide' : 'Details'}</span>
                {roExpanded ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" />
                )}
              </span>
            )}
          </button>

          {roExpanded && collapsedRoFindings.length > 0 && (
            <div className="px-4 pb-3 pt-1.5 space-y-2 border-t border-white/[0.05]">
              {collapsedRoFindings.map((finding) => (
                <div
                  key={finding.id}
                  className="space-y-1.5"
                  data-testid={`cheat-banner-${finding.id}`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-mono text-[#A1A1AA] tabular-nums">
                      Line {finding.line}
                      {finding.symbol ? ` · ${finding.symbol}` : ''}
                    </span>
                    <span className="capitalize font-medium text-red-300">{finding.severity}</span>
                  </div>
                  <p className="text-[12px] leading-[1.48] text-[#E4E4E7] text-pretty">
                    {finding.message}
                  </p>
                  {(finding.beforeSnippet || finding.afterSnippet) && (
                    <div className="rounded-[6px] bg-[#0B0B0E] overflow-hidden font-mono text-[11.5px] leading-[1.5]">
                      {finding.beforeSnippet && (
                        <div className="px-2.5 py-1 bg-red-500/[0.12] text-red-200 border-l-2 border-l-red-500 whitespace-pre overflow-x-auto">
                          <span className="text-red-400 select-none mr-2">−</span>
                          {finding.beforeSnippet}
                        </div>
                      )}
                      {finding.afterSnippet && (
                        <div className="px-2.5 py-1 bg-amber-500/[0.1] text-amber-100 border-l-2 border-l-amber-400 whitespace-pre overflow-x-auto">
                          <span className="text-amber-300 select-none mr-2">+</span>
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
  forceExpandToken: number;
  highlighted: boolean;
  highlightedHunkId: string | null;
  hunkExpandTokens: Record<string, number>;
  onSelectSymbol: (symbol: string) => void;
}

function FileGroupCard({
  filePath,
  language,
  isTestFile,
  isSpecFile,
  hunks,
  cheatFindings,
  forceExpandToken,
  highlighted,
  highlightedHunkId,
  hunkExpandTokens,
  onSelectSymbol,
}: FileGroupCardProps) {
  const [collapsed, setCollapsed] = useState(false);
  const { dir, base } = formatRelativeDirectory(filePath);
  const additions = hunks.reduce((sum, h) => sum + h.additions, 0);
  const deletions = hunks.reduce((sum, h) => sum + h.deletions, 0);

  useEffect(() => {
    if (forceExpandToken > 0) {
      setCollapsed(false);
    }
  }, [forceExpandToken]);

  const cheatLineNumbers = useMemo(() => {
    const set = new Set<number>();
    for (const f of cheatFindings) {
      if (f.line > 0) set.add(f.line);
    }
    return set;
  }, [cheatFindings]);

  const highlightClass = highlighted
    ? cheatFindings.length > 0
      ? 'sg-jump-highlight-crimson'
      : 'sg-jump-highlight'
    : '';

  return (
    <section
      id={toFileAnchorId(filePath)}
      className="space-y-3 scroll-mt-4"
    >
      {/* Inline Crimson Reward-Hack Proof Panel right above offending file */}
      <FileCheatProofPanel filePath={filePath} findings={cheatFindings} />

      <div
        className={`rounded-[10px] overflow-hidden bg-[#15151A] ${highlightClass} ${
          cheatFindings.length > 0 ? 'ring-1 ring-red-500/35' : ''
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
          className="px-3.5 py-2.5 flex items-center justify-between gap-3 bg-[#15151A] hover:bg-[#1A1A21] cursor-pointer select-none transition-colors duration-100"
        >
          <div className="flex items-center gap-2 min-w-0">
            {collapsed ? (
              <ChevronRight className="w-3.5 h-3.5 text-[#8E8E98] shrink-0" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-[#8E8E98] shrink-0" />
            )}
            {isTestFile ? (
              <FlaskConical className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            ) : (
              <FileCode2 className="w-3.5 h-3.5 text-[#8E8E98] shrink-0" />
            )}
            <span className="font-mono text-[12.5px] truncate" title={filePath}>
              <span className="text-[#8E8E98]">{dir}</span>
              <span className="text-[#F4F4F5] font-medium">{base}</span>
            </span>

            {isTestFile && (
              <span className="px-1.5 py-0.5 rounded-[4px] bg-white/[0.07] text-[10.5px] font-medium text-[#D4D4D8]">
                Test
              </span>
            )}
            {isSpecFile && (
              <span className="px-1.5 py-0.5 rounded-[4px] bg-emerald-500/[0.14] text-[10.5px] font-medium text-emerald-300">
                Spec
              </span>
            )}
            <span className="hidden sm:inline font-mono text-[11px] text-[#7C7C86]">
              {language}
            </span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0 font-mono text-[11.5px] tabular-nums">
            <span className="text-[#7C7C86] hidden sm:inline">
              {hunks.length} {hunks.length === 1 ? 'hunk' : 'hunks'}
            </span>
            <span className="text-emerald-400">+{additions}</span>
            <span className="text-red-400">−{deletions}</span>
          </div>
        </div>

        {/* Hunks */}
        {!collapsed && (
          <div>
            {hunks.map((hunk) => (
              <CodeMirrorDiffHunk
                key={hunk.id}
                hunk={hunk}
                cheatLineNumbers={cheatLineNumbers}
                forceExpandToken={hunkExpandTokens[hunk.id] ?? 0}
                highlighted={highlightedHunkId === hunk.id}
                onSelectSymbol={onSelectSymbol}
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
  bundleVerdict,
  activeSlice,
  activeSliceIndex,
  activeFlatFile,
  allFlatFiles,
  allCheatFindings,
  isVerified,
  onToggleVerified,
  onSwitchToSliced,
  onLoadDemo,
  jumpRequest,
}: CenterWorkbenchProps) {
  const [showAllFlatFiles, setShowAllFlatFiles] = useState(false);
  const [symbolsExpanded, setSymbolsExpanded] = useState(false);
  const [fileExpandTokens, setFileExpandTokens] = useState<Record<string, number>>({});
  const [hunkExpandTokens, setHunkExpandTokens] = useState<Record<string, number>>({});
  const [highlightedFile, setHighlightedFile] = useState<string | null>(null);
  const [highlightedHunkId, setHighlightedHunkId] = useState<string | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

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

    return Array.from(groups.values()).sort((a, b) => {
      const aHasCheat = (cheatsByFile.get(a.filePath)?.length ?? 0) > 0 ? 1 : 0;
      const bHasCheat = (cheatsByFile.get(b.filePath)?.length ?? 0) > 0 ? 1 : 0;
      return bHasCheat - aHasCheat;
    });
  }, [activeSlice, cheatsByFile]);

  const clearHighlightLater = useCallback(() => {
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedFile(null);
      setHighlightedHunkId(null);
    }, 1450);
  }, []);

  const scrollElementIntoContainer = useCallback((el: HTMLElement | null, align: 'start' | 'center') => {
    if (!el) return;
    const container = scrollContainerRef.current;
    if (container) {
      const cRect = container.getBoundingClientRect();
      const eRect = el.getBoundingClientRect();
      const offsetWithinContainer = eRect.top - cRect.top + container.scrollTop;
      const targetTop =
        align === 'center'
          ? Math.max(0, offsetWithinContainer - container.clientHeight * 0.28)
          : Math.max(0, offsetWithinContainer - 16);
      container.scrollTo({ top: targetTop, behavior: 'smooth' });
    } else {
      el.scrollIntoView({ behavior: 'smooth', block: align });
    }
  }, []);

  const scrollToFile = useCallback(
    (filePath: string) => {
      setFileExpandTokens((prev) => ({
        ...prev,
        [filePath]: (prev[filePath] ?? 0) + 1,
      }));
      setHighlightedHunkId(null);
      setHighlightedFile(filePath);
      clearHighlightLater();

      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          const el = document.getElementById(toFileAnchorId(filePath));
          scrollElementIntoContainer(el, 'start');
        });
      });
    },
    [clearHighlightLater, scrollElementIntoContainer]
  );

  const scrollToSymbol = useCallback(
    (symbol: string) => {
      if (!activeSlice) return;
      const targetHunk =
        activeSlice.hunks.find((h) => h.symbols.includes(symbol)) ??
        activeSlice.hunks.find((h) =>
          h.lines.some((line) => line.content.includes(symbol))
        );

      if (!targetHunk) return;

      setFileExpandTokens((prev) => ({
        ...prev,
        [targetHunk.filePath]: (prev[targetHunk.filePath] ?? 0) + 1,
      }));
      setHunkExpandTokens((prev) => ({
        ...prev,
        [targetHunk.id]: (prev[targetHunk.id] ?? 0) + 1,
      }));
      setHighlightedFile(null);
      setHighlightedHunkId(targetHunk.id);
      clearHighlightLater();

      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          const el = document.getElementById(toHunkAnchorId(targetHunk.id));
          scrollElementIntoContainer(el, 'center');
        });
      });
    },
    [activeSlice, clearHighlightLater, scrollElementIntoContainer]
  );

  // Respond to external jump requests (CommandPalette or RightRail)
  useEffect(() => {
    if (!jumpRequest) return;
    if (jumpRequest.type === 'file') {
      scrollToFile(jumpRequest.target);
    } else if (jumpRequest.type === 'symbol') {
      scrollToSymbol(jumpRequest.target);
    }
  }, [jumpRequest, scrollToFile, scrollToSymbol]);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  // Empty Diff State (0 files & 0 slices)
  if (allFlatFiles.length === 0 && !activeSlice) {
    return (
      <main className="min-w-0 flex-1 bg-[#09090B] flex items-center justify-center p-6">
        <div className="max-w-[440px] w-full rounded-[12px] bg-[#15151A] p-6 text-center space-y-4">
          <div className="mx-auto w-10 h-10 rounded-[8px] bg-[#1C1C23] flex items-center justify-center text-[#A1A1AA]">
            <FolderGit2 className="w-5 h-5" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-[16px] font-semibold text-[#F4F4F5]">
              Working tree clean — 0 diff hunks to review
            </h2>
            <p className="text-[13px] leading-[1.55] text-[#A1A1AA] text-pretty">
              No changed files found in this comparison. Run{' '}
              <code className="font-mono text-[#E4E4E7] bg-[#0B0B0E] px-1.5 py-0.5 rounded-[4px]">
                npx specgate review --base main
              </code>{' '}
              against a branch diff, or inspect the built-in 22-file demo PR.
            </p>
          </div>
          {onLoadDemo && (
            <button
              type="button"
              onClick={onLoadDemo}
              className="sg-press inline-flex items-center justify-center gap-2 h-[36px] px-4 rounded-[7px] bg-emerald-500 hover:bg-emerald-400 text-[#04150F] text-[13px] font-semibold cursor-pointer"
            >
              <Layers className="w-4 h-4" />
              <span>Load 22-File Demo PR</span>
            </button>
          )}
        </div>
      </main>
    );
  }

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
        <div className="px-4 sm:px-5 py-3.5 border-b border-white/[0.06] bg-[#0D0D11] flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded-[5px] bg-amber-500/[0.14] text-[11px] font-medium text-amber-300">
                Flat GitHub diff
              </span>
              <span className="font-mono text-[11.5px] text-[#A1A1AA] tabular-nums">
                {showAllFlatFiles
                  ? `Showing all ${allFlatFiles.length} files`
                  : `File ${activeIdx + 1} of ${allFlatFiles.length}`}
              </span>
            </div>
            {activeFlatFile && !showAllFlatFiles && (
              <h2 className="mt-1.5 font-mono text-[13.5px] font-medium text-[#F4F4F5] truncate">
                {activeFlatFile.filePath}
              </h2>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowAllFlatFiles((prev) => !prev)}
              className="sg-press h-[30px] px-3 rounded-[6px] bg-[#15151A] hover:bg-[#1C1C23] text-[12px] text-[#E4E4E7] cursor-pointer"
            >
              {showAllFlatFiles ? 'Focused file view' : `Expand all ${allFlatFiles.length} files`}
            </button>
            <button
              type="button"
              onClick={onSwitchToSliced}
              className="sg-press inline-flex items-center gap-1.5 h-[30px] px-3 rounded-[6px] bg-[#1C1C23] hover:bg-[#26262F] text-[12px] font-medium text-[#F4F4F5] cursor-pointer"
            >
              <Layers className="w-3.5 h-3.5 text-emerald-400" />
              <span>SpecGate Slices</span>
              <kbd className="sg-kbd !h-[15px] !text-[9.5px]">f</kbd>
            </button>
          </div>
        </div>

        <div
          ref={scrollContainerRef}
          className="flex-1 overflow-y-auto sg-scroll p-4 sm:p-5 space-y-4"
        >
          {filesToRender.map((file) => (
            <FileGroupCard
              key={file.filePath}
              filePath={file.filePath}
              language={file.language}
              isTestFile={file.isTestFile}
              isSpecFile={file.filePath.toLowerCase().endsWith('spec.md')}
              hunks={file.hunks}
              cheatFindings={[]}
              forceExpandToken={fileExpandTokens[file.filePath] ?? 0}
              highlighted={highlightedFile === file.filePath}
              highlightedHunkId={highlightedHunkId}
              hunkExpandTokens={hunkExpandTokens}
              onSelectSymbol={scrollToSymbol}
            />
          ))}
        </div>
      </main>
    );
  }

  if (!activeSlice) {
    return (
      <main className="min-w-0 flex-1 bg-[#09090B] flex items-center justify-center text-[13px] text-[#A1A1AA]">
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
  const fileSet = new Set(groupedSliceFiles.map((g) => g.filePath));
  const orphanCheats = sliceCheatFindings.filter((f) => !fileSet.has(f.filePath));
  const isCleanVerifiedPr =
    bundleVerdict === 'VERIFIED' && allCheatFindings.length === 0;

  return (
    <main className="min-w-0 flex-1 bg-[#09090B] flex flex-col min-h-0">
      {/* Slice Context Header */}
      <div className="px-4 sm:px-5 py-3.5 border-b border-white/[0.06] bg-[#0D0D11] shrink-0">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[11.5px] text-[#8E8E98] tabular-nums">
                Slice {activeSliceIndex + 1}
              </span>

              {statusMeta.tone === 'crimson' && (
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[5px] bg-red-500/[0.15] font-mono text-[11px] font-medium text-red-300">
                  <span className="w-1.5 h-1.5 rounded-full bg-red-400 sg-crimson-dot" />
                  {statusMeta.label}
                </span>
              )}

              {statusMeta.tone === 'amber' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] bg-amber-500/[0.15] font-mono text-[11px] font-medium text-amber-300">
                  <AlertTriangle className="w-3 h-3" />
                  {statusMeta.label}
                </span>
              )}

              {statusMeta.tone === 'emerald' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] bg-emerald-500/[0.14] font-mono text-[11px] font-medium text-emerald-300">
                  <Check className="w-3 h-3" />
                  {statusMeta.label}
                </span>
              )}

              {statusMeta.tone === 'neutral' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] bg-white/[0.07] font-mono text-[11px] font-medium text-[#D4D4D8]">
                  {statusMeta.label}
                </span>
              )}

              <span className="font-mono text-[11.5px] text-[#8E8E98] tabular-nums">
                Risk {Math.round(activeSlice.riskScore)}/100
              </span>

              <span className="font-mono text-[11.5px] tabular-nums flex items-center gap-1.5">
                <span className="text-emerald-400">+{activeSlice.additions}</span>
                <span className="text-red-400">−{activeSlice.deletions}</span>
              </span>
            </div>

            <h2 className="mt-1.5 text-[15.5px] font-semibold tracking-[-0.02em] text-[#F4F4F5] text-balance">
              {activeSlice.title}
            </h2>

            {activeSlice.rationale && (
              <p className="mt-1 text-[12.5px] leading-[1.5] text-[#D4D4D8] text-pretty line-clamp-2 max-w-[82ch]">
                {activeSlice.rationale}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={() => onToggleVerified(activeSlice.id)}
            className={`sg-press shrink-0 self-start inline-flex items-center gap-1.5 h-[32px] px-3 rounded-[7px] text-[12px] font-medium cursor-pointer ${
              isVerified
                ? 'bg-emerald-500/[0.16] text-emerald-200 hover:bg-emerald-500/[0.22]'
                : 'bg-[#15151A] text-[#F4F4F5] hover:bg-[#1C1C23]'
            }`}
          >
            <Check className={`w-3.5 h-3.5 ${isVerified ? 'text-emerald-400' : 'text-[#8E8E98]'}`} />
            <span>{isVerified ? 'Reviewed' : 'Mark Reviewed'}</span>
            <kbd className="sg-kbd hidden sm:inline-flex !h-[16px] !text-[10px]">x</kbd>
          </button>
        </div>

        {/* Wrapping File Jump Chips + Expandable AST Symbol Jump Tray */}
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {groupedSliceFiles.map((group) => {
            const { base } = formatRelativeDirectory(group.filePath);
            const hasCheat = (cheatsByFile.get(group.filePath)?.length ?? 0) > 0;
            return (
              <button
                key={group.filePath}
                type="button"
                onClick={() => scrollToFile(group.filePath)}
                title={`Jump to ${group.filePath}`}
                className={`sg-press inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[6px] font-mono text-[11.5px] cursor-pointer ${
                  hasCheat
                    ? 'bg-red-500/[0.14] text-red-200 hover:bg-red-500/[0.21]'
                    : 'bg-[#15151A] text-[#E4E4E7] hover:bg-[#1C1C23]'
                }`}
              >
                {hasCheat ? (
                  <ShieldAlert className="w-3.5 h-3.5 text-red-400 shrink-0" />
                ) : (
                  <FileCode2 className="w-3.5 h-3.5 text-[#8E8E98] shrink-0" />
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
              className="sg-press inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] bg-white/[0.05] hover:bg-white/[0.09] font-mono text-[11.5px] text-[#D4D4D8] hover:text-[#F4F4F5] tabular-nums cursor-pointer"
            >
              <Code2 className="w-3.5 h-3.5 text-[#8E8E98] shrink-0" />
              <span>
                {activeSlice.symbols.length}{' '}
                {activeSlice.symbols.length === 1 ? 'symbol' : 'symbols'}
              </span>
              {symbolsExpanded ? (
                <ChevronDown className="w-3.5 h-3.5 text-[#8E8E98]" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-[#8E8E98]" />
              )}
            </button>
          )}
        </div>

        {symbolsExpanded && activeSlice.symbols.length > 0 && (
          <div className="mt-2.5 pt-2.5 border-t border-white/[0.06] flex flex-wrap items-center gap-1.5">
            {activeSlice.symbols.map((sym) => (
              <button
                key={sym}
                type="button"
                onClick={() => scrollToSymbol(sym)}
                title={`Jump to AST symbol ${sym}`}
                className="sg-press inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] bg-[#15151A] hover:bg-[#1C1C23] font-mono text-[11px] text-[#E4E4E7] hover:text-[#FAFAFA] max-w-[260px] cursor-pointer"
              >
                <Code2 className="w-3 h-3 text-emerald-400/80 shrink-0" />
                <span className="truncate">{sym}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Scrollable CodeMirror 6 Diff Workbench */}
      <div
        key={activeSlice.id}
        ref={scrollContainerRef}
        className="flex-1 overflow-y-auto sg-scroll p-4 sm:p-5 space-y-4"
      >
        {/* Clean PR Verified Banner (only shown when PR verdict === VERIFIED & 0 cheats) */}
        {isCleanVerifiedPr && (
          <div
            data-testid="clean-verified-strip"
            className="rounded-[10px] bg-[#0F1814] border-l-[3px] border-l-emerald-500 px-4 py-3 flex flex-wrap items-center justify-between gap-2"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              <div className="text-[12.5px] text-[#F4F4F5]">
                <span className="font-semibold text-emerald-300">Clean PR Verified</span>
                <span className="text-[#D4D4D8] ml-2">
                  All base-branch tests passed inside the read-only mount with zero reward hacks detected.
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Unmapped Scope Creep Spotlight */}
        {activeSlice.status === 'unmapped_scope' && (
          <div
            data-testid="unmapped-scope-alert"
            className="rounded-[10px] bg-[#18140F] border-l-[3px] border-l-amber-500 px-4 py-3 space-y-1.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                <span className="font-mono text-[11.5px] font-semibold tracking-[0.02em] text-amber-300">
                  UNMAPPED SCOPE ALERT
                </span>
              </div>
              <span className="font-mono text-[11px] text-amber-200/80 tabular-nums">
                {activeSlice.files.length} files · 0 matching SPEC.md clauses
              </span>
            </div>
            <p className="text-[12.5px] leading-[1.5] text-[#F4F4F5] text-pretty">
              These cross-file edits do not map to any approved clause in SPEC.md and were isolated at the top of review for explicit security inspection.
            </p>
          </div>
        )}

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
            forceExpandToken={fileExpandTokens[group.filePath] ?? 0}
            highlighted={highlightedFile === group.filePath}
            highlightedHunkId={highlightedHunkId}
            hunkExpandTokens={hunkExpandTokens}
            onSelectSymbol={scrollToSymbol}
          />
        ))}
      </div>
    </main>
  );
}
