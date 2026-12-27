'use client';

import React, { useMemo } from 'react';
import { Command } from 'cmdk';
import {
  AlertOctagon,
  ArrowUpRight,
  Check,
  Code2,
  Copy,
  FileCode2,
  KeyRound,
  Layers,
  ListTree,
  Search,
} from 'lucide-react';
import type { ReviewBundle } from '@specgate/core/browser';
import type { CockpitViewMode } from '@/components/TopBar';
import { withBasePath } from '@/lib/base-path';
import { getSliceStatusMeta } from '@/lib/utils';

interface CommandPaletteProps {
  open: boolean;
  bundle: ReviewBundle;
  viewMode: CockpitViewMode;
  activeSliceId: string;
  onClose: () => void;
  onSelectSlice: (sliceId: string) => void;
  onSelectSymbol: (sliceId: string, symbol: string) => void;
  onSelectFile: (filePath: string) => void;
  onToggleViewMode: () => void;
  onToggleVerified: () => void;
  onOpenReceipt: (tamper?: boolean) => void;
  onCopySummary: () => void;
}

export function CommandPalette({
  open,
  bundle,
  viewMode,
  activeSliceId,
  onClose,
  onSelectSlice,
  onSelectSymbol,
  onSelectFile,
  onToggleViewMode,
  onToggleVerified,
  onOpenReceipt,
  onCopySummary,
}: CommandPaletteProps) {
  const symbolEntries = useMemo(() => {
    const entries: { symbol: string; sliceId: string; sliceTitle: string }[] = [];
    const seen = new Set<string>();
    for (const slice of bundle.slices) {
      for (const sym of slice.symbols) {
        const key = `${slice.id}:${sym}`;
        if (!seen.has(key)) {
          seen.add(key);
          entries.push({ symbol: sym, sliceId: slice.id, sliceTitle: slice.title });
        }
      }
    }
    return entries;
  }, [bundle.slices]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 flex items-start justify-center pt-[10vh] px-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="SpecGate Command Palette"
    >
      <div
        className="w-full max-w-[580px]"
        onClick={(e) => e.stopPropagation()}
      >
        <Command label="SpecGate Command Palette" loop>
          <div className="flex items-center gap-2.5 px-4 h-[46px] border-b border-white/[0.07]">
            <Search className="w-4 h-4 text-[#8E8E98] shrink-0" />
            <Command.Input
              autoFocus
              placeholder="Jump to intent slice, file, AST symbol, or action…"
              className="w-full bg-transparent text-[13.5px] text-[#FAFAFA] placeholder:text-[#8E8E98] outline-none"
            />
            <kbd className="sg-kbd">Esc</kbd>
          </div>

          <Command.List className="max-h-[380px] overflow-y-auto sg-scroll py-2">
            <Command.Empty>No matching slices, symbols, files, or actions.</Command.Empty>

            <Command.Group heading="Actions">
              <Command.Item
                value="toggle flat github chaos sliced mode"
                onSelect={() => {
                  onToggleViewMode();
                  onClose();
                }}
              >
                <span className="flex items-center gap-2">
                  {viewMode === 'sliced' ? (
                    <ListTree className="w-3.5 h-3.5 text-[#A1A1AA]" />
                  ) : (
                    <Layers className="w-3.5 h-3.5 text-emerald-400" />
                  )}
                  <span>
                    {viewMode === 'sliced'
                      ? `Switch to Flat GitHub Chaos (${bundle.flatFiles.length} files)`
                      : `Switch to SpecGate Slices (${bundle.slices.length} slices)`}
                  </span>
                </span>
                <kbd className="sg-kbd">f</kbd>
              </Command.Item>

              <Command.Item
                value="mark active slice verified reviewed toggle"
                onSelect={() => {
                  onToggleVerified();
                  onClose();
                }}
              >
                <span className="flex items-center gap-2">
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Toggle Reviewed on Active Slice</span>
                </span>
                <kbd className="sg-kbd">x</kbd>
              </Command.Item>

              <Command.Item
                value="open ed25519 receipt inspector cryptographic signature"
                onSelect={() => {
                  onClose();
                  onOpenReceipt(false);
                }}
              >
                <span className="flex items-center gap-2">
                  <KeyRound className="w-3.5 h-3.5 text-[#A1A1AA]" />
                  <span>Open Ed25519 Verification Receipt Inspector</span>
                </span>
                <kbd className="sg-kbd">v</kbd>
              </Command.Item>

              <Command.Item
                value="simulate 1-bit tamper receipt ed25519"
                onSelect={() => {
                  onClose();
                  onOpenReceipt(true);
                }}
              >
                <span className="flex items-center gap-2">
                  <AlertOctagon className="w-3.5 h-3.5 text-red-400" />
                  <span>Simulate 1-Bit Tamper on Receipt (Live WebCrypto Test)</span>
                </span>
                <span className="font-mono text-[10.5px] text-red-300">Tamper</span>
              </Command.Item>

              <Command.Item
                value="copy github pr markdown summary table"
                onSelect={() => {
                  onCopySummary();
                  onClose();
                }}
              >
                <span className="flex items-center gap-2">
                  <Copy className="w-3.5 h-3.5 text-[#A1A1AA]" />
                  <span>Copy GitHub PR Markdown Summary</span>
                </span>
                <kbd className="sg-kbd">c</kbd>
              </Command.Item>

              <Command.Item
                value="open specgate product overview benchmark architecture"
                onSelect={() => {
                  onClose();
                  window.location.href = withBasePath('/overview/');
                }}
              >
                <span className="flex items-center gap-2">
                  <ArrowUpRight className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Open SpecGate Overview & Benchmark</span>
                </span>
                <span className="font-mono text-[10.5px] text-[#8E8E98]">/overview</span>
              </Command.Item>
            </Command.Group>

            <Command.Group heading="Intent Slices">
              {bundle.slices.map((slice, idx) => {
                const statusMeta = getSliceStatusMeta(slice.status);
                const dotColor =
                  statusMeta.tone === 'crimson'
                    ? 'bg-red-500'
                    : statusMeta.tone === 'amber'
                    ? 'bg-amber-500'
                    : statusMeta.tone === 'emerald'
                    ? 'bg-emerald-500'
                    : 'bg-[#8E8E98]';

                return (
                  <Command.Item
                    key={slice.id}
                    value={`slice ${idx + 1} ${slice.title} ${slice.specClauseIds.join(' ')} ${slice.status}`}
                    onSelect={() => {
                      onSelectSlice(slice.id);
                      onClose();
                    }}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotColor}`} />
                      <span className="font-mono text-[11px] text-[#8E8E98] tabular-nums">
                        {idx + 1}
                      </span>
                      <span className="truncate">
                        {slice.title}
                        {slice.id === activeSliceId ? ' (active)' : ''}
                      </span>
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-[#8E8E98] shrink-0">
                      +{slice.additions} −{slice.deletions}
                    </span>
                  </Command.Item>
                );
              })}
            </Command.Group>

            {symbolEntries.length > 0 && (
              <Command.Group heading="AST Symbols">
                {symbolEntries.map((entry) => (
                  <Command.Item
                    key={`${entry.sliceId}:${entry.symbol}`}
                    value={`symbol ${entry.symbol} ${entry.sliceTitle}`}
                    onSelect={() => {
                      onSelectSymbol(entry.sliceId, entry.symbol);
                      onClose();
                    }}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Code2 className="w-3.5 h-3.5 text-[#8E8E98] shrink-0" />
                      <span className="font-mono text-[12px] truncate">{entry.symbol}</span>
                    </span>
                    <span className="text-[11.5px] text-[#8E8E98] truncate max-w-[200px]">
                      {entry.sliceTitle}
                    </span>
                  </Command.Item>
                ))}
              </Command.Group>
            )}

            <Command.Group heading="Files">
              {bundle.flatFiles.map((file) => (
                <Command.Item
                  key={file.filePath}
                  value={`file ${file.filePath}`}
                  onSelect={() => {
                    onSelectFile(file.filePath);
                    onClose();
                  }}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <FileCode2 className="w-3.5 h-3.5 text-[#8E8E98] shrink-0" />
                    <span className="font-mono text-[12px] truncate">{file.filePath}</span>
                  </span>
                  <span className="font-mono text-[11px] tabular-nums text-[#8E8E98] shrink-0">
                    +{file.additions} −{file.deletions}
                  </span>
                </Command.Item>
              ))}
            </Command.Group>
          </Command.List>
        </Command>
      </div>
    </div>
  );
}
