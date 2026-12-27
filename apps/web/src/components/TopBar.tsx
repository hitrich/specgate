'use client';

import React from 'react';
import {
  ArrowUpRight,
  Check,
  Copy,
  GitBranch,
  Layers,
  ListTree,
  PanelRightOpen,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
} from 'lucide-react';
import type { ReviewBundle } from '@specgate/core/browser';
import { withBasePath } from '@/lib/base-path';
import { getVerdictMeta } from '@/lib/utils';

export type CockpitViewMode = 'sliced' | 'flat';

interface TopBarProps {
  bundle: ReviewBundle;
  viewMode: CockpitViewMode;
  dataSource: 'live-api' | 'static-demo' | 'fallback';
  evidenceCount: number;
  evidenceDrawerOpen: boolean;
  onToggleViewMode: (mode: CockpitViewMode) => void;
  onToggleEvidenceDrawer: () => void;
  onOpenReceipt: () => void;
  onOpenPalette: () => void;
  onCopySummary: () => void;
  summaryCopied: boolean;
}

export function TopBar({
  bundle,
  viewMode,
  dataSource,
  evidenceCount,
  evidenceDrawerOpen,
  onToggleViewMode,
  onToggleEvidenceDrawer,
  onOpenReceipt,
  onOpenPalette,
  onCopySummary,
  summaryCopied,
}: TopBarProps) {
  const verdictMeta = getVerdictMeta(bundle.receipt.verdict);
  const hasDiffFiles = bundle.stats.filesChanged > 0;
  const slicedMins = Math.max(1, Math.round(bundle.stats.slicedReviewEstimateMin));
  const flatMins = Math.max(slicedMins + 1, Math.round(bundle.stats.flatReviewEstimateMin));

  return (
    <header className="h-[48px] shrink-0 bg-[#0F0F13] border-b border-white/[0.06] px-2.5 sm:px-4 flex items-center justify-between gap-2 sm:gap-3 select-none min-w-0">
      {/* Left: Brand + PR Identity */}
      <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 flex-1">
        <div className="flex items-center gap-2 shrink-0">
          <svg
            width="18"
            height="18"
            viewBox="0 0 18 18"
            fill="none"
            aria-hidden="true"
            className="shrink-0"
          >
            <path
              d="M2 2H13L16 5V16H2V2Z"
              stroke="#F4F4F5"
              strokeOpacity="0.92"
              strokeWidth="1.35"
            />
            <path
              d="M5.25 6H12.5M5.25 9.25H9.5M5.25 12.5H12.5"
              stroke="#F4F4F5"
              strokeWidth="1.35"
              strokeLinecap="square"
            />
            <rect x="11.25" y="8" width="2.5" height="2.5" fill="#10B981" />
          </svg>
          <span className="hidden sm:inline text-[13.5px] font-semibold tracking-[-0.02em] text-[#F4F4F5]">
            SpecGate
          </span>
          <span className="hidden md:inline-flex items-center px-1.5 py-0.5 rounded-[4px] bg-white/[0.06] text-[11px] font-medium text-[#A1A1AA]">
            {dataSource === 'live-api' ? 'Local CLI' : 'Demo'}
          </span>
        </div>

        <a
          href={withBasePath('/overview/')}
          title="Explore SpecGate architecture & benchmark overview"
          className="hidden lg:inline-flex items-center gap-1 px-2 py-1 rounded-[5px] text-[12px] font-medium text-[#A1A1AA] hover:text-[#F4F4F5] hover:bg-white/[0.06] transition-colors shrink-0"
        >
          <span>Overview</span>
          <ArrowUpRight className="w-3 h-3 text-[#7C7C86]" />
        </a>

        <span
          className="hidden lg:block h-3.5 w-[1px] bg-white/[0.09] shrink-0"
          aria-hidden="true"
        />

        <div className="hidden lg:flex items-center gap-2 min-w-0">
          {bundle.prNumber && (
            <span className="font-mono text-[12px] text-[#8E8E98] tabular-nums shrink-0">
              #{bundle.prNumber}
            </span>
          )}
          <h1
            className="text-[13px] font-medium text-[#E4E4E7] truncate min-w-0"
            title={bundle.title}
          >
            {bundle.title}
          </h1>
          <div className="hidden 2xl:inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[5px] bg-[#15151A] font-mono text-[11px] text-[#A1A1AA] shrink-0">
            <GitBranch className="w-3 h-3 text-[#7C7C86]" />
            <span className="truncate max-w-[160px] text-[#E4E4E7]">{bundle.headBranch}</span>
            <span className="text-[#62626D]">→</span>
            <span className="text-[#8E8E98]">{bundle.baseBranch}</span>
          </div>
        </div>
      </div>

      {/* Center: Instant Mode Switcher (f) + Review Time Delta */}
      <div className="flex items-center gap-2 shrink-0">
        <div
          role="tablist"
          aria-label="Diff view mode"
          className="inline-flex items-center p-[3px] rounded-[7px] bg-[#09090B]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'sliced'}
            onClick={() => onToggleViewMode('sliced')}
            className={`sg-press inline-flex items-center gap-1.5 h-[26px] px-2 sm:px-2.5 rounded-[5px] text-[12px] font-medium cursor-pointer ${
              viewMode === 'sliced'
                ? 'bg-[#1C1C23] text-[#F4F4F5]'
                : 'text-[#A1A1AA] hover:text-[#F4F4F5]'
            }`}
          >
            <Layers className="w-3.5 h-3.5 text-[#A1A1AA] hidden lg:block" />
            <span className="hidden lg:inline">SpecGate Slices</span>
            <span className="lg:hidden">Slices</span>
            <span className="font-mono text-[11px] tabular-nums px-1.5 py-0.2 rounded-[4px] bg-white/[0.08] text-[#F4F4F5]">
              {bundle.slices.length}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'flat'}
            onClick={() => onToggleViewMode('flat')}
            className={`sg-press inline-flex items-center gap-1.5 h-[26px] px-2 sm:px-2.5 rounded-[5px] text-[12px] font-medium cursor-pointer ${
              viewMode === 'flat'
                ? 'bg-[#1C1C23] text-[#F4F4F5]'
                : 'text-[#A1A1AA] hover:text-[#F4F4F5]'
            }`}
          >
            <ListTree className="w-3.5 h-3.5 text-[#8E8E98] hidden lg:block" />
            <span className="hidden lg:inline">Flat GitHub Chaos</span>
            <span className="lg:hidden">Flat</span>
            <span className="font-mono text-[11px] tabular-nums px-1.5 py-0.2 rounded-[4px] bg-white/[0.06] text-[#A1A1AA]">
              {bundle.flatFiles.length}
            </span>
          </button>
        </div>

        {hasDiffFiles && (
          <span
            title="Estimated human review time: Spec-Anchored Slices vs Flat Alphabetical Diff"
            className={`hidden xl:inline-flex items-center gap-1 h-[28px] px-2.5 rounded-[6px] font-mono text-[11.5px] tabular-nums ${
              viewMode === 'sliced'
                ? 'bg-emerald-500/[0.10] text-emerald-300'
                : 'bg-amber-500/[0.11] text-amber-300'
            }`}
          >
            <span>~{slicedMins}m</span>
            <span className="text-[#7C7C86]">vs</span>
            <span className={viewMode === 'flat' ? 'text-amber-200 font-medium' : 'text-[#7C7C86] line-through'}>
              ~{flatMins}m
            </span>
          </span>
        )}
      </div>

      {/* Right: Evidence Drawer (tablet 768–1199px), Verdict Pill, Cmd+K, Copy Summary */}
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={onToggleEvidenceDrawer}
          aria-expanded={evidenceDrawerOpen}
          data-testid="tablet-evidence-btn"
          className={`sg-press sg-tablet-evidence-trigger items-center gap-1.5 h-[30px] px-2.5 rounded-[6px] text-[12px] font-medium cursor-pointer ${
            evidenceDrawerOpen
              ? 'bg-[#1C1C23] text-[#F4F4F5]'
              : 'bg-[#15151A] hover:bg-[#1C1C23] text-[#E4E4E7]'
          }`}
        >
          <PanelRightOpen className="w-3.5 h-3.5 text-[#A1A1AA]" />
          <span>Evidence</span>
          <span className="font-mono text-[11px] tabular-nums px-1.5 rounded-[4px] bg-white/[0.08] text-[#F4F4F5]">
            {evidenceCount}
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenReceipt}
          title="Inspect Ed25519 Verification Receipt (v)"
          className={`sg-press inline-flex items-center gap-1.5 h-[30px] px-2 sm:px-2.5 rounded-[6px] text-[11.5px] font-medium cursor-pointer ${
            verdictMeta.tone === 'crimson'
              ? 'bg-red-500/[0.14] text-red-300 hover:bg-red-500/[0.21]'
              : 'bg-emerald-500/[0.14] text-emerald-300 hover:bg-emerald-500/[0.21]'
          }`}
        >
          {bundle.receipt.verdict === 'REWARD_HACK_BLOCKED' ? (
            <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
          ) : bundle.receipt.verdict === 'VERIFIED' ? (
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <ShieldX className="w-3.5 h-3.5 shrink-0" />
          )}
          <span className="hidden xl:inline font-mono text-[11px] tracking-[0.02em]">
            {verdictMeta.label}
          </span>
          <span className="xl:hidden text-[11.5px]">
            {verdictMeta.compactLabel}
          </span>
          <kbd className="sg-kbd hidden sm:inline-flex ml-0.5 !h-[16px] !text-[10px]">v</kbd>
        </button>

        <button
          type="button"
          onClick={onOpenPalette}
          title="Open Command Palette (⌘K)"
          aria-label="Open Command Palette"
          className="sg-press inline-flex items-center gap-1.5 h-[30px] px-2 sm:px-2.5 rounded-[6px] bg-[#15151A] hover:bg-[#1C1C23] text-[12px] text-[#A1A1AA] hover:text-[#F4F4F5] cursor-pointer"
        >
          <Search className="w-3.5 h-3.5 text-[#8E8E98]" />
          <kbd className="sg-kbd hidden sm:inline-flex !h-[16px] !text-[10px]">⌘K</kbd>
        </button>

        <button
          type="button"
          onClick={onCopySummary}
          title="Copy GitHub PR Markdown Summary (c)"
          aria-label="Copy GitHub PR Markdown Summary"
          className="sg-press hidden sm:inline-flex items-center gap-1.5 h-[30px] px-2.5 rounded-[6px] bg-[#15151A] hover:bg-[#1C1C23] text-[12px] font-medium text-[#E4E4E7] cursor-pointer"
        >
          <span className="sg-icon-swap w-3.5 h-3.5">
            <Copy
              className="sg-icon-layer absolute w-3.5 h-3.5 text-[#A1A1AA]"
              data-visible={!summaryCopied}
            />
            <Check
              className="sg-icon-layer absolute w-3.5 h-3.5 text-emerald-400"
              data-visible={summaryCopied}
            />
          </span>
          <span className="hidden xl:inline">{summaryCopied ? 'Copied' : 'Copy Summary'}</span>
          <kbd className="sg-kbd !h-[16px] !text-[10px]">c</kbd>
        </button>
      </div>
    </header>
  );
}
