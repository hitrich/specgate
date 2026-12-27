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
      <aside className="w-full h-full bg-[#0F0F13] md:border-r md:border-white/[0.06] flex flex-col min-h-0">
        <div className="px-4 py-3 flex items-center justify-between shrink-0">
          <span className="text-[12px] font-medium text-[#A1A1AA]">
            Flat PR files
          </span>
          <span className="font-mono text-[11.5px] tabular-nums text-[#E4E4E7]">
            {flatFiles.length} files
          </span>
        </div>

        <div className="px-3 pb-3 shrink-0">
          <div className="p-3.5 rounded-[8px] bg-[#18140F] border-l-2 border-l-amber-500">
            <div className="flex items-center gap-1.5 text-[12px] font-medium text-amber-300">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>Flat GitHub Chaos mode</span>
            </div>
            <p className="mt-1.5 text-[12px] leading-[1.5] text-[#D4D4D8] text-pretty">
              Alphabetical diffs scatter cross-file auth bypasses and weakened tests across{' '}
              <span className="font-mono text-[#F4F4F5] tabular-nums">{flatFiles.length}</span> ungrouped files.
            </p>
            <button
              type="button"
              onClick={onSwitchToSliced}
              className="sg-press mt-3 w-full h-[30px] px-2.5 rounded-[6px] bg-[#23201B] hover:bg-[#2C2822] text-[12px] font-medium text-[#F4F4F5] flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Layers className="w-3.5 h-3.5 text-emerald-400" />
              <span>Group by SpecGate Slices</span>
              <kbd className="sg-kbd !h-[15px] !text-[9.5px]">f</kbd>
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto sg-scroll px-2 pb-3 space-y-0.5">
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
                className={`w-full text-left px-2.5 py-2 rounded-[7px] flex items-start justify-between gap-2 cursor-pointer transition-colors ${
                  isActive
                    ? 'bg-[#1C1C23] text-[#F4F4F5]'
                    : 'hover:bg-[#15151A] text-[#D4D4D8]'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    {file.isTestFile ? (
                      <FlaskConical className="w-3.5 h-3.5 text-[#8E8E98] shrink-0" />
                    ) : (
                      <FileCode2 className="w-3.5 h-3.5 text-[#8E8E98] shrink-0" />
                    )}
                    <span
                      className={`font-mono text-[12px] truncate ${
                        isActive ? 'text-[#F4F4F5] font-medium' : 'text-[#E4E4E7]'
                      }`}
                      title={file.filePath}
                    >
                      {base}
                    </span>
                  </div>
                  {dir && (
                    <div className="pl-[20px] font-mono text-[10.5px] text-[#7C7C86] truncate">
                      {dir}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0 font-mono text-[11px] tabular-nums pt-0.5">
                  <span className={statusColor}>{statusChar}</span>
                  <span className="text-emerald-400/90">+{file.additions}</span>
                  {file.deletions > 0 && (
                    <span className="text-red-400/90">−{file.deletions}</span>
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
    <aside className="w-full h-full bg-[#0F0F13] md:border-r md:border-white/[0.06] flex flex-col min-h-0">
      <div className="relative px-4 py-3 flex items-center justify-between shrink-0">
        <span className="text-[12px] font-medium text-[#A1A1AA]">
          Intent Slices
        </span>
        <span className="font-mono text-[11.5px] tabular-nums text-[#E4E4E7]">
          {verifiedCount}/{slices.length} reviewed
        </span>
        <div
          className="absolute bottom-0 left-0 right-0 h-[2px] bg-white/[0.04]"
          aria-hidden="true"
        >
          <div
            className="h-full bg-emerald-500/80 transition-[width] duration-200 ease-out"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      <nav aria-label="Intent Slices" className="flex-1 overflow-y-auto sg-scroll p-2 space-y-1.5">
        {slices.length === 0 && (
          <div className="p-4 rounded-[8px] bg-[#15151A] text-[12px] leading-[1.5] text-[#A1A1AA]">
            Working tree clean — 0 intent slices to review.
          </div>
        )}
        {slices.map((slice, idx) => {
          const isActive = slice.id === activeSliceId;
          const isReviewed = verifiedIds.has(slice.id);
          const statusMeta = getSliceStatusMeta(slice.status);

          const activeBar =
            statusMeta.tone === 'crimson'
              ? 'before:bg-red-500'
              : statusMeta.tone === 'amber'
              ? 'before:bg-amber-500'
              : statusMeta.tone === 'emerald'
              ? 'before:bg-emerald-500'
              : 'before:bg-[#F4F4F5]';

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
              className={`group relative rounded-[8px] px-3 py-3 cursor-pointer select-none transition-colors before:content-[''] before:absolute before:left-0 before:top-2.5 before:bottom-2.5 before:w-[2.5px] before:rounded-r ${
                isActive
                  ? `bg-[#1C1C23] ${activeBar}`
                  : 'bg-transparent hover:bg-[#15151A] before:bg-transparent'
              }`}
            >
              {/* Top line: index + semantic status pill + reviewed toggle */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-mono text-[11px] text-[#7C7C86] tabular-nums">
                    {idx + 1}
                  </span>

                  {statusMeta.tone === 'crimson' && (
                    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[5px] bg-red-500/[0.15] text-[11px] font-medium text-red-300">
                      <span className="w-1.5 h-1.5 rounded-full bg-red-400 sg-crimson-dot" />
                      {statusMeta.shortLabel}
                    </span>
                  )}

                  {statusMeta.tone === 'amber' && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] bg-amber-500/[0.15] text-[11px] font-medium text-amber-300">
                      <AlertTriangle className="w-3 h-3" />
                      {statusMeta.shortLabel}
                    </span>
                  )}

                  {statusMeta.tone === 'emerald' && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] bg-emerald-500/[0.13] text-[11px] font-medium text-emerald-300">
                      <Check className="w-3 h-3" />
                      {statusMeta.shortLabel}
                    </span>
                  )}

                  {statusMeta.tone === 'neutral' && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] bg-white/[0.06] text-[11px] font-medium text-[#D4D4D8]">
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
                  className={`sg-press relative inline-flex items-center justify-center w-5 h-5 rounded-full cursor-pointer ${
                    isReviewed
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-white/[0.06] text-transparent hover:bg-white/[0.12] hover:text-[#A1A1AA]'
                  }`}
                >
                  <Check className="w-3 h-3" />
                </button>
              </div>

              {/* Slice Title */}
              <div
                className={`mt-2 text-[13px] font-medium leading-[1.38] line-clamp-2 ${
                  isReviewed
                    ? 'text-[#A1A1AA]'
                    : isActive
                    ? 'text-[#F4F4F5]'
                    : 'text-[#E4E4E7]'
                }`}
              >
                {slice.title}
              </div>

              {/* Spec Clauses + file/line telemetry */}
              <div className="mt-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center flex-wrap gap-1.5 min-w-0">
                  {slice.specClauseIds.length > 0 ? (
                    slice.specClauseIds.slice(0, 2).map((clauseId) => (
                      <span
                        key={clauseId}
                        className="px-1.5 py-0.5 rounded-[4px] bg-white/[0.06] font-mono text-[10.5px] text-[#D4D4D8]"
                      >
                        {clauseId}
                      </span>
                    ))
                  ) : (
                    <span className="px-1.5 py-0.5 rounded-[4px] bg-amber-500/[0.12] font-mono text-[10.5px] text-amber-300">
                      No spec
                    </span>
                  )}
                  {slice.cheatFindingIds.length > 0 && (
                    <span
                      title="Anti-cheat finding attached"
                      className="inline-flex items-center text-red-400"
                    >
                      <ShieldAlert className="w-3.5 h-3.5" />
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0 font-mono text-[11px] tabular-nums text-[#8E8E98]">
                  <span>{slice.files.length}f</span>
                  <span className="text-emerald-400">+{slice.additions}</span>
                  <span className="text-red-400">−{slice.deletions}</span>
                </div>
              </div>
            </div>
          );
        })}
      </nav>
    </aside>
  );
}
