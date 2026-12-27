'use client';

import React from 'react';
import type { ReviewBundle } from '@specgate/core/browser';

interface StatusBarProps {
  bundle: ReviewBundle;
  switchLatencyMs: number | null;
  cryptoValid: boolean | null;
}

export function StatusBar({
  bundle,
  switchLatencyMs,
  cryptoValid,
}: StatusBarProps) {
  return (
    <footer className="hidden md:flex h-[28px] shrink-0 bg-[#0F0F13] border-t border-white/[0.06] px-4 items-center justify-between gap-4 text-[11.5px] text-[#8E8E98] select-none">
      {/* Keyboard Legend */}
      <div className="flex items-center gap-3 overflow-hidden">
        <span className="inline-flex items-center gap-1 shrink-0">
          <kbd className="sg-kbd !h-[15px] !min-w-[15px] !text-[10px]">j</kbd>
          <kbd className="sg-kbd !h-[15px] !min-w-[15px] !text-[10px]">k</kbd>
          <span>navigate</span>
        </span>
        <span className="inline-flex items-center gap-1 shrink-0">
          <kbd className="sg-kbd !h-[15px] !min-w-[15px] !text-[10px]">x</kbd>
          <span>mark reviewed</span>
        </span>
        <span className="inline-flex items-center gap-1 shrink-0">
          <kbd className="sg-kbd !h-[15px] !min-w-[15px] !text-[10px]">f</kbd>
          <span>flat/sliced</span>
        </span>
        <span className="inline-flex items-center gap-1 shrink-0">
          <kbd className="sg-kbd !h-[15px] !min-w-[15px] !text-[10px]">v</kbd>
          <span>receipt</span>
        </span>
        <span className="hidden lg:inline-flex items-center gap-1 shrink-0">
          <kbd className="sg-kbd !h-[15px] !min-w-[15px] !text-[10px]">c</kbd>
          <span>copy summary</span>
        </span>
        <span className="hidden xl:inline-flex items-center gap-1 shrink-0">
          <kbd className="sg-kbd !h-[15px] !text-[10px]">⌘K</kbd>
          <span>palette</span>
        </span>
      </div>

      {/* Live Telemetry (fixed-width crypto pill prevents horizontal shift) */}
      <div className="flex items-center gap-3 shrink-0 font-mono text-[11px] tabular-nums">
        {switchLatencyMs !== null && (
          <span
            className="text-[#A1A1AA]"
            title="Measured client slice-switch latency"
            data-testid="switch-latency"
          >
            switch {switchLatencyMs < 0.1 ? '<0.1' : switchLatencyMs.toFixed(1)}ms
          </span>
        )}
        <span className="inline-flex items-center justify-start gap-1.5 w-[98px] shrink-0">
          <span
            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
              cryptoValid === true
                ? 'bg-emerald-500'
                : cryptoValid === false
                ? 'bg-red-500'
                : 'bg-[#5C5C66]'
            }`}
          />
          <span className="whitespace-nowrap text-[#D4D4D8]">
            {cryptoValid === true
              ? 'Ed25519 OK'
              : cryptoValid === false
              ? 'Ed25519 FAIL'
              : 'Ed25519…'}
          </span>
        </span>
        <span className="text-[#A1A1AA]">
          {bundle.stats.filesChanged} files ·{' '}
          <span className="text-emerald-400">+{bundle.stats.additions}</span>{' '}
          <span className="text-red-400">−{bundle.stats.deletions}</span>
        </span>
      </div>
    </footer>
  );
}
