'use client';

import React from 'react';
import {
  Check,
  Copy,
  GitBranch,
  Layers,
  ListTree,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
} from 'lucide-react';
import type { ReviewBundle } from '@specgate/core/browser';
import { getVerdictMeta } from '@/lib/utils';

export type CockpitViewMode = 'sliced' | 'flat';

interface TopBarProps {
  bundle: ReviewBundle;
  viewMode: CockpitViewMode;
  dataSource: 'live-api' | 'static-demo' | 'fallback';
  onToggleViewMode: (mode: CockpitViewMode) => void;
  onOpenReceipt: () => void;
  onOpenPalette: () => void;
  onCopySummary: () => void;
  summaryCopied: boolean;
}

export function TopBar({
  bundle,
  viewMode,
  dataSource,
  onToggleViewMode,
  onOpenReceipt,
  onOpenPalette,
  onCopySummary,
  summaryCopied,
}: TopBarProps) {
  const verdictMeta = getVerdictMeta(bundle.receipt.verdict);
  const slicedMins = Math.max(1, Math.round(bundle.stats.slicedReviewEstimateMin));
  const flatMins = Math.max(slicedMins + 1, Math.round(bundle.stats.flatReviewEstimateMin));

  return (
    <header className="h-[48px] shrink-0 bg-[#0F0F12] border-b border-white/[0.08] px-3.5 flex items-center justify-between gap-3 select-none">
      {/* Left: Brand + PR Identity */}
      <div className="flex items-center gap-2.5 min-w-0 flex-1">
        <div className="flex items-center gap-2 shrink-0">
          {/* Minimal geometric SpecGate brand mark */}
          <svg
            width="18"
            height="18"
            viewBox="0 0 18 18"
            fill="none"
            aria-hidden="true"
            className="shrink-0"
          >
            <rect
              x="1.25"
              y="1.25"
              width="15.5"
              height="15.5"
              rx="3.75"
              stroke="#EDEDEF"
              strokeOpacity="0.9"
              strokeWidth="1.25"
            />
            <path
              d="M5.25 5.25H12.75M5.25 9H9.75M5.25 12.75H12.75"
              stroke="#EDEDEF"
              strokeWidth="1.35"
              strokeLinecap="round"
            />
            <circle cx="12.5" cy="9" r="1.4" fill="#10B981" />
          </svg>
          <span className="text-[13px] font-semibold tracking-[-0.02em] text-[#FAFAFA]">
            SpecGate
          </span>
          <span className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded-[4px] bg-white/[0.04] border border-white/[0.08] font-mono text-[9.5px] uppercase tracking-[0.06em] text-[#A1A1AA]">
            {dataSource === 'live-api' ? 'LOCAL CLI' : 'DEMO'}
          </span>
        </div>

        <span className="h-3.5 w-[1px] bg-white/[0.1] shrink-0" aria-hidden="true" />

        <div className="flex items-center gap-2 min-w-0">
          {bundle.prNumber && (
            <span className="font-mono text-[11.5px] text-[#71717A] tabular-nums shrink-0">
              #{bundle.prNumber}
            </span>
          )}
          <h1
            className="text-[12.5px] font-medium text-[#E4E4E7] truncate min-w-0"
            title={bundle.title}
          >
            {bundle.title}
          </h1>
          <div className="hidden 2xl:inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[5px] bg-[#141418] border border-white/[0.07] font-mono text-[11px] text-[#A1A1AA] shrink-0">
            <GitBranch className="w-3 h-3 text-[#71717A]" />
            <span className="truncate max-w-[160px] text-[#D4D4D8]">{bundle.headBranch}</span>
            <span className="text-[#52525B]">→</span>
            <span className="text-[#71717A]">{bundle.baseBranch}</span>
          </div>
        </div>
      </div>

      {/* Center: Instant Mode Switcher (f) + Review Time Delta */}
      <div className="flex items-center gap-2 shrink-0">
        <div
          role="tablist"
          aria-label="Diff view mode"
          className="inline-flex items-center p-[3px] rounded-[8px] bg-[#09090B] border border-white/[0.08]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'sliced'}
            onClick={() => onToggleViewMode('sliced')}
            className={`sg-press inline-flex items-center gap-1.5 h-[26px] px-2.5 rounded-[5px] text-[11.5px] font-medium cursor-pointer ${
              viewMode === 'sliced'
                ? 'bg-[#1C1C22] text-[#FAFAFA] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.1)]'
                : 'text-[#A1A1AA] hover:text-[#EDEDEF]'
            }`}
          >
            <Layers className="w-3.5 h-3.5 text-[#A1A1AA]" />
            <span>SpecGate Slices</span>
            <span className="font-mono text-[10.5px] tabular-nums px-1 py-0.2 rounded-[3px] bg-white/[0.07] text-[#E4E4E7]">
              {bundle.slices.length}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'flat'}
            onClick={() => onToggleViewMode('flat')}
            className={`sg-press inline-flex items-center gap-1.5 h-[26px] px-2.5 rounded-[5px] text-[11.5px] font-medium cursor-pointer ${
              viewMode === 'flat'
                ? 'bg-[#1C1C22] text-[#FAFAFA] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.1)]'
                : 'text-[#A1A1AA] hover:text-[#EDEDEF]'
            }`}
          >
            <ListTree className="w-3.5 h-3.5 text-[#71717A]" />
            <span>Flat GitHub Chaos</span>
            <span className="font-mono text-[10.5px] tabular-nums px-1 py-0.2 rounded-[3px] bg-white/[0.06] text-[#A1A1AA]">
              {bundle.flatFiles.length}
            </span>
          </button>
        </div>

        <span
          title="Estimated human review time: Spec-Anchored Slices vs Flat Alphabetical Diff"
          className={`hidden xl:inline-flex items-center gap-1 h-[26px] px-2 rounded-[6px] border font-mono text-[11px] tabular-nums ${
            viewMode === 'sliced'
              ? 'bg-emerald-500/[0.07] border-emerald-500/20 text-emerald-400'
              : 'bg-amber-500/[0.07] border-amber-500/20 text-amber-400'
          }`}
        >
          <span>~{slicedMins}m</span>
          <span className="text-[#71717A]">vs</span>
          <span className={viewMode === 'flat' ? 'text-amber-300 font-medium' : 'text-[#71717A] line-through'}>
            ~{flatMins}m
          </span>
        </span>
      </div>

      {/* Right: Cryptographic Verdict Pill, Cmd+K, Copy PR Summary */}
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={onOpenReceipt}
          title="Inspect Ed25519 Verification Receipt (v)"
          className={`sg-press inline-flex items-center gap-1.5 h-[30px] px-2.5 rounded-[7px] border text-[11px] font-mono font-medium tracking-[0.02em] cursor-pointer ${
            verdictMeta.tone === 'crimson'
              ? 'bg-red-500/[0.10] border-red-500/30 text-red-400 hover:bg-red-500/[0.16]'
              : 'bg-emerald-500/[0.10] border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/[0.16]'
          }`}
        >
          {bundle.receipt.verdict === 'REWARD_HACK_BLOCKED' ? (
            <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
          ) : bundle.receipt.verdict === 'VERIFIED' ? (
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <ShieldX className="w-3.5 h-3.5 shrink-0" />
          )}
          <span>{verdictMeta.label}</span>
          <kbd className="sg-kbd ml-0.5 !h-[16px] !text-[10px]">v</kbd>
        </button>

        <button
          type="button"
          onClick={onOpenPalette}
          title="Open Command Palette (⌘K)"
          className="sg-press inline-flex items-center gap-1.5 h-[30px] px-2.5 rounded-[7px] bg-[#141418] border border-white/[0.08] hover:bg-[#1C1C22] hover:border-white/[0.14] text-[12px] text-[#A1A1AA] hover:text-[#EDEDEF] cursor-pointer"
        >
          <Search className="w-3.5 h-3.5 text-[#71717A]" />
          <kbd className="sg-kbd !h-[16px] !text-[10px]">⌘K</kbd>
        </button>

        <button
          type="button"
          onClick={onCopySummary}
          title="Copy GitHub PR Markdown Summary (c)"
          className="sg-press inline-flex items-center gap-1.5 h-[30px] px-2.5 rounded-[7px] bg-[#141418] border border-white/[0.08] hover:bg-[#1C1C22] hover:border-white/[0.14] text-[11.5px] font-medium text-[#E4E4E7] cursor-pointer"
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
