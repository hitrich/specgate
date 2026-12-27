'use client';

import React from 'react';
import {
  AlertTriangle,
  Check,
  FileCode2,
  FlaskConical,
  Layers,
  ShieldAlert,
} from 'lucide-react';
import type { FlatFile, IntentSlice } from '@specgate/core/browser';
import type { CockpitViewMode } from '@/components/TopBar';
import { formatRelativeDirectory, getSliceStatusMeta } from '@/lib/utils';

interface LeftRailProps {
  viewMode: CockpitViewMode;
  slices: IntentSlice[];
  flatFiles: FlatFile[];
  activeSliceId: string;
  activeFlatFilePath: string;
  verifiedIds: Set<string>;
  onSelectSlice: (sliceId: string) => void;
  onSelectFlatFile: (filePath: string) => void;
  onToggleVerified: (sliceId: string) => void;
  onSwitchToSliced: () => void;
}

export function LeftRail({
  viewMode,
  slices,
  flatFiles,
  activeSliceId,
  activeFlatFilePath,
  verifiedIds,
  onSelectSlice,
  onSelectFlatFile,
  onToggleVerified,
  onSwitchToSliced,
}: LeftRailProps) {
  if (viewMode === 'flat') {
    return (
      <aside className="w-[280px] shrink-0 bg-[#0F0F12] border-r border-white/[0.08] flex flex-col min-h-0">
        <div className="px-3.5 py-2.5 border-b border-white/[0.06] flex items-center justify-between">
          <span className="text-[10.5px] font-medium uppercase tracking-[0.08em] text-[#71717A]">
            Flat PR Files
          </span>
          <span className="font-mono text-[11px] tabular-nums text-[#A1A1AA]">
            {flatFiles.length} files
          </span>
        </div>

        <div className="p-2.5 border-b border-white/[0.06]">
          <div className="p-3 rounded-[8px] bg-[#141418] border border-amber-500/20">
            <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-amber-400">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>Flat GitHub Chaos Mode</span>
            </div>
            <p className="mt-1.5 text-[11.5px] leading-[1.5] text-[#A1A1AA] text-pretty">
              Alphabetical file diffs scatter cross-file auth bypasses and silently weakened tests across{' '}
              <span className="font-mono text-[#E4E4E7] tabular-nums">{flatFiles.length}</span> ungrouped files.
            </p>
            <button
              type="button"
              onClick={onSwitchToSliced}
              className="sg-press mt-2.5 w-full h-[28px] px-2.5 rounded-[5px] bg-[#1C1C22] hover:bg-[#24242C] border border-white/[0.1] text-[11.5px] font-medium text-[#FAFAFA] flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Layers className="w-3 h-3 text-emerald-400" />
              <span>Group by SpecGate Slices</span>
              <kbd className="sg-kbd !h-[15px] !text-[9.5px]">f</kbd>
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto sg-scroll py-1">
          {flatFiles.map((file) => {
            const isActive = file.filePath === activeFlatFilePath;
            const { dir, base } = formatRelativeDirectory(file.filePath);
            const statusChar =
              file.status === 'added'
                ? 'A'
                : file.status === 'deleted'
                ? 'D'
                : file.status === 'renamed'
                ? 'R'
                : 'M';
            const statusColor =
              file.status === 'added'
                ? 'text-emerald-400'
                : file.status === 'deleted'
                ? 'text-red-400'
                : 'text-[#A1A1AA]';

            return (
              <button
                key={file.filePath}
                type="button"
                onClick={() => onSelectFlatFile(file.filePath)}
                className={`w-full text-left px-3 py-2 flex items-start justify-between gap-2 border-l-2 cursor-pointer ${
                  isActive
                    ? 'bg-[#18181E] border-l-[#EDEDEF]'
                    : 'border-l-transparent hover:bg-[#141418]'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    {file.isTestFile ? (
                      <FlaskConical className="w-3 h-3 text-[#71717A] shrink-0" />
                    ) : (
                      <FileCode2 className="w-3 h-3 text-[#71717A] shrink-0" />
                    )}
                    <span
                      className={`font-mono text-[11.5px] truncate ${
                        isActive ? 'text-[#FAFAFA] font-medium' : 'text-[#D4D4D8]'
                      }`}
                      title={file.filePath}
                    >
                      {base}
                    </span>
                  </div>
                  {dir && (
                    <div className="pl-[18px] font-mono text-[10px] text-[#52525B] truncate">
                      {dir}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0 font-mono text-[10.5px] tabular-nums pt-0.5">
                  <span className={statusColor}>{statusChar}</span>
                  <span className="text-emerald-400/80">+{file.additions}</span>
                  {file.deletions > 0 && (
                    <span className="text-red-400/80">−{file.deletions}</span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </aside>
    );
  }

  const verifiedCount = slices.filter((s) => verifiedIds.has(s.id)).length;
  const progressPct = slices.length > 0 ? Math.round((verifiedCount / slices.length) * 100) : 0;

  return (
    <aside className="w-[280px] shrink-0 bg-[#0F0F12] border-r border-white/[0.08] flex flex-col min-h-0">
      <div className="relative px-3.5 py-2.5 border-b border-white/[0.06] flex items-center justify-between">
        <span className="text-[10.5px] font-medium uppercase tracking-[0.08em] text-[#71717A]">
          Intent Slices
        </span>
        <span className="font-mono text-[11px] tabular-nums text-[#A1A1AA]">
          {verifiedCount}/{slices.length} reviewed
        </span>
        <div
          className="absolute bottom-0 left-0 h-[1.5px] bg-emerald-500/70 transition-[width] duration-200 ease-out"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      <nav aria-label="Intent Slices" className="flex-1 overflow-y-auto sg-scroll divide-y divide-white/[0.05]">
        {slices.map((slice, idx) => {
          const isActive = slice.id === activeSliceId;
          const isReviewed = verifiedIds.has(slice.id);
          const statusMeta = getSliceStatusMeta(slice.status);

          const activeAccent =
            statusMeta.tone === 'crimson'
              ? 'border-l-red-500'
              : statusMeta.tone === 'amber'
              ? 'border-l-amber-500'
              : statusMeta.tone === 'emerald'
              ? 'border-l-emerald-500'
              : 'border-l-[#EDEDEF]';

          return (
            <div
              key={slice.id}
              role="button"
              tabIndex={0}
              onClick={() => onSelectSlice(slice.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectSlice(slice.id);
                }
              }}
              className={`group relative px-3 py-3 border-l-2 cursor-pointer select-none ${
                isActive
                  ? `bg-[#18181E] ${activeAccent}`
                  : 'border-l-transparent hover:bg-[#141418]'
              }`}
            >
              {/* Top line: index + status pill + verified check */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="font-mono text-[10.5px] text-[#52525B] tabular-nums">
                    {String(idx + 1).padStart(2, '0')}
                  </span>

                  {statusMeta.tone === 'crimson' && (
                    <span className="inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded-[4px] bg-red-500/[0.12] border border-red-500/25 font-mono text-[9.5px] font-medium tracking-[0.04em] text-red-400">
                      <span className="w-1.5 h-1.5 rounded-full bg-red-500 sg-crimson-dot" />
                      {statusMeta.shortLabel}
                    </span>
                  )}

                  {statusMeta.tone === 'amber' && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] bg-amber-500/[0.11] border border-amber-500/25 font-mono text-[9.5px] font-medium tracking-[0.04em] text-amber-400">
                      <AlertTriangle className="w-2.5 h-2.5" />
                      {statusMeta.shortLabel}
                    </span>
                  )}

                  {statusMeta.tone === 'emerald' && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] bg-emerald-500/[0.10] border border-emerald-500/25 font-mono text-[9.5px] font-medium tracking-[0.04em] text-emerald-400">
                      <Check className="w-2.5 h-2.5" />
                      {statusMeta.shortLabel}
                    </span>
                  )}

                  {statusMeta.tone === 'neutral' && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] bg-white/[0.05] border border-white/[0.08] font-mono text-[9.5px] font-medium tracking-[0.04em] text-[#A1A1AA]">
                      {statusMeta.shortLabel}
                    </span>
                  )}
                </div>

                {/* Tactile reviewed checkbox */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleVerified(slice.id);
                  }}
                  title={isReviewed ? 'Unmark reviewed (x)' : 'Mark slice reviewed (x)'}
                  aria-label={isReviewed ? 'Unmark slice reviewed' : 'Mark slice reviewed'}
                  className={`sg-press relative inline-flex items-center justify-center w-5 h-5 rounded-full border cursor-pointer ${
                    isReviewed
                      ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-400'
                      : 'border-white/[0.14] text-transparent hover:border-white/[0.3] hover:text-[#71717A]'
                  }`}
                >
                  <Check className="w-3 h-3" />
                </button>
              </div>

              {/* Slice Title */}
              <div
                className={`mt-1.5 text-[12.5px] font-medium leading-[1.35] line-clamp-2 ${
                  isReviewed
                    ? 'text-[#A1A1AA]'
                    : isActive
                    ? 'text-[#FAFAFA]'
                    : 'text-[#E4E4E7]'
                }`}
              >
                {slice.title}
              </div>

              {/* Spec Clause pills + file/line telemetry */}
              <div className="mt-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center flex-wrap gap-1 min-w-0">
                  {slice.specClauseIds.length > 0 ? (
                    slice.specClauseIds.slice(0, 2).map((clauseId) => (
                      <span
                        key={clauseId}
                        className="px-1.5 py-0.5 rounded-[4px] bg-white/[0.04] border border-white/[0.08] font-mono text-[10px] text-[#A1A1AA]"
                      >
                        {clauseId}
                      </span>
                    ))
                  ) : (
                    <span className="px-1.5 py-0.5 rounded-[4px] bg-amber-500/[0.08] border border-amber-500/20 font-mono text-[10px] text-amber-400/90">
                      NO SPEC
                    </span>
                  )}
                  {slice.cheatFindingIds.length > 0 && (
                    <span
                      title="Anti-cheat finding attached"
                      className="inline-flex items-center text-red-400"
                    >
                      <ShieldAlert className="w-3 h-3" />
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0 font-mono text-[10.5px] tabular-nums text-[#71717A]">
                  <span>{slice.files.length}f</span>
                  <span className="text-emerald-400/85">+{slice.additions}</span>
                  <span className="text-red-400/85">−{slice.deletions}</span>
                </div>
              </div>
            </div>
          );
        })}
      </nav>
    </aside>
  );
}
