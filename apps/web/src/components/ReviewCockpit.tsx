'use client';

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ReviewBundleSchema,
  renderPrMarkdownSummary,
  verifyReceiptSignatureWebCrypto,
  type ReceiptVerificationResult,
  type ReviewBundle,
} from '@specgate/core/browser';
import { TopBar, type CockpitViewMode } from '@/components/TopBar';
import { LeftRail } from '@/components/LeftRail';
import { CenterWorkbench } from '@/components/CenterWorkbench';
import { RightRail } from '@/components/RightRail';
import { ReceiptModal } from '@/components/ReceiptModal';
import { CommandPalette } from '@/components/CommandPalette';
import { StatusBar } from '@/components/StatusBar';
import { FALLBACK_REVIEW_BUNDLE } from '@/lib/fallback-bundle';
import { copyToClipboard } from '@/lib/utils';

type DataSource = 'live-api' | 'static-demo' | 'fallback';

function pickInitialSliceId(bundle: ReviewBundle): string {
  const ordered = [...bundle.slices].sort((a, b) => a.order - b.order);
  const rewardHack = ordered.find((s) => s.status === 'reward_hack');
  if (rewardHack) return rewardHack.id;
  const unmapped = ordered.find((s) => s.status === 'unmapped_scope');
  if (unmapped) return unmapped.id;
  return ordered[0]?.id ?? '';
}

function CockpitSkeleton() {
  return (
    <div className="h-screen w-screen flex flex-col bg-[#09090B] text-[#EDEDEF] overflow-hidden">
      {/* Exact 48px reserved TopBar */}
      <div className="h-[48px] shrink-0 bg-[#0F0F12] border-b border-white/[0.08] px-3.5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-[100px] h-4 rounded bg-white/[0.06]" />
          <div className="w-[240px] h-4 rounded bg-white/[0.04]" />
        </div>
        <div className="w-[290px] h-[30px] rounded-[8px] bg-white/[0.04]" />
        <div className="flex items-center gap-2">
          <div className="w-[150px] h-[30px] rounded-[7px] bg-white/[0.05]" />
          <div className="w-[120px] h-[30px] rounded-[7px] bg-white/[0.04]" />
        </div>
      </div>

      {/* Exact 3-column reserved shell (CLS = 0.000) */}
      <div className="flex-1 min-h-0 grid grid-cols-[280px_minmax(0,1fr)_340px]">
        <div className="bg-[#0F0F12] border-r border-white/[0.08] p-3 space-y-3">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-[88px] rounded-[8px] bg-[#141418] border border-white/[0.06]" />
          ))}
        </div>
        <div className="bg-[#09090B] p-5 space-y-4">
          <div className="h-[96px] rounded-[10px] bg-[#141418] border border-white/[0.06]" />
          <div className="h-[340px] rounded-[10px] bg-[#141418] border border-white/[0.06]" />
        </div>
        <div className="bg-[#0F0F12] border-l border-white/[0.08] p-3.5 space-y-4">
          <div className="h-[52px] rounded-[8px] bg-[#141418] border border-white/[0.06]" />
          <div className="h-[140px] rounded-[8px] bg-[#141418] border border-white/[0.06]" />
          <div className="h-[220px] rounded-[8px] bg-[#141418] border border-white/[0.06]" />
        </div>
      </div>

      {/* Exact 28px reserved StatusBar */}
      <div className="h-[28px] shrink-0 bg-[#0F0F12] border-t border-white/[0.08]" />
    </div>
  );
}

export function ReviewCockpit() {
  const [bundle, setBundle] = useState<ReviewBundle | null>(null);
  const [dataSource, setDataSource] = useState<DataSource>('static-demo');
  const [viewMode, setViewMode] = useState<CockpitViewMode>('sliced');
  const [activeSliceId, setActiveSliceId] = useState<string>('');
  const [activeFlatFilePath, setActiveFlatFilePath] = useState<string>('');
  const [verifiedIds, setVerifiedIds] = useState<Set<string>>(() => new Set());

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [receiptInitialTamper, setReceiptInitialTamper] = useState(false);

  const [summaryCopied, setSummaryCopied] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const switchStartRef = useRef<number | null>(null);
  const [switchLatencyMs, setSwitchLatencyMs] = useState<number | null>(null);

  const [cryptoStatus, setCryptoStatus] = useState<{
    state: 'verifying' | 'valid' | 'invalid';
    result: ReceiptVerificationResult | null;
  }>({
    state: 'verifying',
    result: null,
  });

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
    }, 2200);
  }, []);

  // Load bundle: only probe `/api/bundle` when local CLI server injects `__SPECGATE_MODE__ = "local"`
  // (or `?mode=local`), preventing spurious 404 requests in static `demo.specgate.dev` builds.
  useEffect(() => {
    let cancelled = false;

    async function loadBundle() {
      const isLocalCliMode =
        typeof window !== 'undefined' &&
        ((window as unknown as { __SPECGATE_MODE__?: string }).__SPECGATE_MODE__ === 'local' ||
          new URLSearchParams(window.location.search).get('mode') === 'local');

      const candidates: { url: string; source: DataSource }[] = isLocalCliMode
        ? [
            { url: '/api/bundle', source: 'live-api' },
            { url: '/demo-bundle.json', source: 'static-demo' },
          ]
        : [{ url: '/demo-bundle.json', source: 'static-demo' }];

      for (const candidate of candidates) {
        try {
          const res = await fetch(candidate.url, { cache: 'no-store' });
          if (!res.ok) continue;
          const json: unknown = await res.json();
          const parsed = ReviewBundleSchema.safeParse(json);
          if (parsed.success && !cancelled) {
            const loaded = parsed.data;
            setBundle(loaded);
            setDataSource(candidate.source);
            setActiveSliceId(pickInitialSliceId(loaded));
            setActiveFlatFilePath(loaded.flatFiles[0]?.filePath ?? '');
            setVerifiedIds(
              new Set(loaded.slices.filter((s) => s.verifiedByUser).map((s) => s.id))
            );
            return;
          }
        } catch {
          // Try next candidate
        }
      }

      if (!cancelled) {
        setBundle(FALLBACK_REVIEW_BUNDLE);
        setDataSource('fallback');
        setActiveSliceId(pickInitialSliceId(FALLBACK_REVIEW_BUNDLE));
        setActiveFlatFilePath(FALLBACK_REVIEW_BUNDLE.flatFiles[0]?.filePath ?? '');
      }
    }

    loadBundle();
    return () => {
      cancelled = true;
    };
  }, []);

  // Live WebCrypto Ed25519 verification whenever bundle changes
  useEffect(() => {
    if (!bundle) return;
    let cancelled = false;
    setCryptoStatus({ state: 'verifying', result: null });
    verifyReceiptSignatureWebCrypto(bundle.receipt).then((result) => {
      if (!cancelled) {
        setCryptoStatus({
          state: result.valid ? 'valid' : 'invalid',
          result,
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [bundle]);

  const orderedSlices = useMemo(() => {
    if (!bundle) return [];
    return [...bundle.slices].sort((a, b) => a.order - b.order);
  }, [bundle]);

  const activeSliceIndex = useMemo(
    () => orderedSlices.findIndex((s) => s.id === activeSliceId),
    [orderedSlices, activeSliceId]
  );

  const activeSlice = orderedSlices[activeSliceIndex];

  const activeFlatFile = useMemo(() => {
    if (!bundle) return undefined;
    return (
      bundle.flatFiles.find((f) => f.filePath === activeFlatFilePath) ??
      bundle.flatFiles[0]
    );
  }, [bundle, activeFlatFilePath]);

  // Measure actual commit latency on slice transitions
  useLayoutEffect(() => {
    if (switchStartRef.current !== null) {
      const elapsed = performance.now() - switchStartRef.current;
      setSwitchLatencyMs(elapsed);
      switchStartRef.current = null;
    }
  }, [activeSliceId, activeFlatFilePath, viewMode]);

  const selectSlice = useCallback((sliceId: string) => {
    switchStartRef.current = performance.now();
    setViewMode('sliced');
    setActiveSliceId(sliceId);
  }, []);

  const selectFlatFile = useCallback((filePath: string) => {
    switchStartRef.current = performance.now();
    setActiveFlatFilePath(filePath);
  }, []);

  const handleSelectFileFromPalette = useCallback(
    (filePath: string) => {
      if (!bundle) return;
      switchStartRef.current = performance.now();
      if (viewMode === 'flat') {
        setActiveFlatFilePath(filePath);
        return;
      }
      const owningSlice = orderedSlices.find((s) => s.files.includes(filePath));
      if (owningSlice) {
        setActiveSliceId(owningSlice.id);
        window.requestAnimationFrame(() => {
          const el = document.getElementById(
            `file-${filePath.replace(/[^a-zA-Z0-9_-]/g, '_')}`
          );
          if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
      } else {
        setViewMode('flat');
        setActiveFlatFilePath(filePath);
      }
    },
    [bundle, orderedSlices, viewMode]
  );

  const toggleViewMode = useCallback((next?: CockpitViewMode) => {
    switchStartRef.current = performance.now();
    setViewMode((prev) => next ?? (prev === 'sliced' ? 'flat' : 'sliced'));
  }, []);

  const toggleVerified = useCallback(
    (sliceId: string) => {
      if (!sliceId) return;
      setVerifiedIds((prev) => {
        const next = new Set(prev);
        const nowVerified = !next.has(sliceId);
        if (nowVerified) {
          next.add(sliceId);
        } else {
          next.delete(sliceId);
        }

        if (dataSource === 'live-api') {
          fetch(`/api/slice/${encodeURIComponent(sliceId)}/verify`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ verified: nowVerified }),
          }).catch(() => {
            // Keep optimistic local state if CLI endpoint unavailable
          });
        }
        return next;
      });
    },
    [dataSource]
  );

  const handleCopySummary = useCallback(async () => {
    if (!bundle) return;
    const markdown = renderPrMarkdownSummary(bundle);
    const ok = await copyToClipboard(markdown);
    if (ok) {
      setSummaryCopied(true);
      showToast('Copied GitHub PR Markdown verification summary');
      window.setTimeout(() => setSummaryCopied(false), 1800);
    } else {
      showToast('Clipboard write unavailable in this context');
    }
  }, [bundle, showToast]);

  const openReceiptModal = useCallback((tamper = false) => {
    setReceiptInitialTamper(tamper);
    setReceiptOpen(true);
  }, []);

  // Global Linear-style keyboard shortcuts (zero animation, instant response)
  useEffect(() => {
    if (!bundle) return;

    const onKeyDown = (e: KeyboardEvent) => {
      // Cmd+K / Ctrl+K always toggles palette
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setReceiptOpen(false);
        setPaletteOpen((prev) => !prev);
        return;
      }

      if (e.key === 'Escape') {
        if (paletteOpen) {
          e.preventDefault();
          setPaletteOpen(false);
        } else if (receiptOpen) {
          e.preventDefault();
          setReceiptOpen(false);
        }
        return;
      }

      // Ignore single-key shortcuts when typing in inputs or when palette/modal is open
      const target = e.target as HTMLElement | null;
      const isEditable =
        target !== null &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (isEditable || paletteOpen || e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }

      const key = e.key.toLowerCase();

      if (key === 'v') {
        e.preventDefault();
        setReceiptInitialTamper(false);
        setReceiptOpen((prev) => !prev);
        return;
      }

      if (receiptOpen) return;

      if (key === 'f') {
        e.preventDefault();
        toggleViewMode();
        return;
      }

      if (key === 'c') {
        e.preventDefault();
        handleCopySummary();
        return;
      }

      if (key === 'x' && viewMode === 'sliced' && activeSliceId) {
        e.preventDefault();
        toggleVerified(activeSliceId);
        return;
      }

      if (key === 'j' || e.key === 'ArrowDown') {
        e.preventDefault();
        if (viewMode === 'sliced' && orderedSlices.length > 0) {
          const nextIdx = (activeSliceIndex + 1) % orderedSlices.length;
          const nextSlice = orderedSlices[nextIdx];
          if (nextSlice) selectSlice(nextSlice.id);
        } else if (viewMode === 'flat' && bundle.flatFiles.length > 0) {
          const curIdx = bundle.flatFiles.findIndex(
            (f) => f.filePath === activeFlatFilePath
          );
          const nextIdx = (curIdx + 1) % bundle.flatFiles.length;
          const nextFile = bundle.flatFiles[nextIdx];
          if (nextFile) selectFlatFile(nextFile.filePath);
        }
        return;
      }

      if (key === 'k' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (viewMode === 'sliced' && orderedSlices.length > 0) {
          const prevIdx =
            (activeSliceIndex - 1 + orderedSlices.length) % orderedSlices.length;
          const prevSlice = orderedSlices[prevIdx];
          if (prevSlice) selectSlice(prevSlice.id);
        } else if (viewMode === 'flat' && bundle.flatFiles.length > 0) {
          const curIdx = bundle.flatFiles.findIndex(
            (f) => f.filePath === activeFlatFilePath
          );
          const prevIdx =
            (curIdx - 1 + bundle.flatFiles.length) % bundle.flatFiles.length;
          const prevFile = bundle.flatFiles[prevIdx];
          if (prevFile) selectFlatFile(prevFile.filePath);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    bundle,
    paletteOpen,
    receiptOpen,
    viewMode,
    activeSliceId,
    activeSliceIndex,
    activeFlatFilePath,
    orderedSlices,
    toggleViewMode,
    handleCopySummary,
    toggleVerified,
    selectSlice,
    selectFlatFile,
  ]);

  if (!bundle) {
    return <CockpitSkeleton key="skeleton" />;
  }

  return (
    <div
      key="cockpit"
      className="h-screen w-screen flex flex-col bg-[#09090B] text-[#EDEDEF] overflow-hidden"
    >
      <TopBar
        bundle={bundle}
        viewMode={viewMode}
        dataSource={dataSource}
        onToggleViewMode={(mode) => toggleViewMode(mode)}
        onOpenReceipt={() => openReceiptModal(false)}
        onOpenPalette={() => setPaletteOpen(true)}
        onCopySummary={handleCopySummary}
        summaryCopied={summaryCopied}
      />

      {/* Fixed 3-Column Review Cockpit Shell (Zero CLS) */}
      <div className="flex-1 min-h-0 grid grid-cols-[280px_minmax(0,1fr)_340px]">
        <LeftRail
          viewMode={viewMode}
          slices={orderedSlices}
          flatFiles={bundle.flatFiles}
          activeSliceId={activeSliceId}
          activeFlatFilePath={activeFlatFilePath}
          verifiedIds={verifiedIds}
          onSelectSlice={selectSlice}
          onSelectFlatFile={selectFlatFile}
          onToggleVerified={toggleVerified}
          onSwitchToSliced={() => toggleViewMode('sliced')}
        />

        <CenterWorkbench
          viewMode={viewMode}
          activeSlice={activeSlice}
          activeSliceIndex={Math.max(0, activeSliceIndex)}
          activeFlatFile={activeFlatFile}
          allFlatFiles={bundle.flatFiles}
          allCheatFindings={bundle.receipt.cheatFindings}
          isVerified={activeSlice ? verifiedIds.has(activeSlice.id) : false}
          onToggleVerified={toggleVerified}
          onSwitchToSliced={() => toggleViewMode('sliced')}
        />

        <RightRail
          bundle={bundle}
          viewMode={viewMode}
          activeSlice={activeSlice}
          cryptoStatus={cryptoStatus}
          onOpenReceipt={() => openReceiptModal(false)}
        />
      </div>

      <StatusBar
        bundle={bundle}
        switchLatencyMs={switchLatencyMs}
        cryptoValid={
          cryptoStatus.state === 'valid'
            ? true
            : cryptoStatus.state === 'invalid'
            ? false
            : null
        }
      />

      <ReceiptModal
        open={receiptOpen}
        bundle={bundle}
        initialTamper={receiptInitialTamper}
        onClose={() => setReceiptOpen(false)}
        onCopyPrMarkdown={handleCopySummary}
      />

      <CommandPalette
        open={paletteOpen}
        bundle={bundle}
        viewMode={viewMode}
        activeSliceId={activeSliceId}
        onClose={() => setPaletteOpen(false)}
        onSelectSlice={selectSlice}
        onSelectFile={handleSelectFileFromPalette}
        onToggleViewMode={() => toggleViewMode()}
        onToggleVerified={() => activeSliceId && toggleVerified(activeSliceId)}
        onOpenReceipt={(tamper) => openReceiptModal(Boolean(tamper))}
        onCopySummary={handleCopySummary}
      />

      {/* Minimal Toast */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="sg-toast fixed bottom-10 right-5 z-50 px-3.5 py-2 rounded-[8px] bg-[#18181E] text-[12px] font-medium text-[#FAFAFA] flex items-center gap-2"
        >
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
}
