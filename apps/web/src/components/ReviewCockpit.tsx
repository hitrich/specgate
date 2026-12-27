'use client';

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Code2,
  Layers,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import {
  ReviewBundleSchema,
  renderPrMarkdownSummary,
  verifyReceiptSignatureWebCrypto,
  type ReceiptVerificationResult,
  type ReviewBundle,
} from '@specgate/core/browser';
import { TopBar, type CockpitViewMode } from '@/components/TopBar';
import { LeftRail } from '@/components/LeftRail';
import {
  CenterWorkbench,
  type WorkbenchJumpRequest,
} from '@/components/CenterWorkbench';
import { RightRail } from '@/components/RightRail';
import { ReceiptModal } from '@/components/ReceiptModal';
import { CommandPalette } from '@/components/CommandPalette';
import { StatusBar } from '@/components/StatusBar';
import { FALLBACK_REVIEW_BUNDLE } from '@/lib/fallback-bundle';
import { withBasePath } from '@/lib/base-path';
import { copyToClipboard } from '@/lib/utils';

type DataSource = 'live-api' | 'static-demo' | 'fallback';
type MobileTab = 'slices' | 'diff' | 'evidence';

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
    <div
      data-ui="specgate-cockpit"
      className="h-[100dvh] w-full flex flex-col bg-[#09090B] text-[#F4F4F5] overflow-hidden"
    >
      {/* Exact 48px reserved TopBar */}
      <div className="h-[48px] shrink-0 bg-[#0F0F13] border-b border-white/[0.06] px-4 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-[100px] h-4 rounded bg-white/[0.06]" />
          <div className="hidden sm:block w-[220px] h-4 rounded bg-white/[0.04]" />
        </div>
        <div className="w-[240px] sm:w-[290px] h-[30px] rounded-[7px] bg-white/[0.04]" />
        <div className="hidden sm:flex items-center gap-2">
          <div className="w-[140px] h-[30px] rounded-[6px] bg-white/[0.05]" />
          <div className="w-[110px] h-[30px] rounded-[6px] bg-white/[0.04]" />
        </div>
      </div>

      {/* Exact responsive reserved shell (CLS = 0.0000 on 1440 & 1280) */}
      <div className="flex-1 min-h-0 sg-cockpit-grid">
        <div className="hidden md:block bg-[#0F0F13] border-r border-white/[0.06] p-3 space-y-3">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-[88px] rounded-[8px] bg-[#15151A]" />
          ))}
        </div>
        <div className="bg-[#09090B] p-5 space-y-4">
          <div className="h-[96px] rounded-[10px] bg-[#15151A]" />
          <div className="h-[340px] rounded-[10px] bg-[#15151A]" />
        </div>
        <div className="sg-desktop-rail flex-col bg-[#0F0F13] sg-desktop-rail-border p-3.5 space-y-4">
          <div className="h-[52px] rounded-[8px] bg-[#15151A]" />
          <div className="h-[140px] rounded-[8px] bg-[#15151A]" />
          <div className="h-[220px] rounded-[8px] bg-[#15151A]" />
        </div>
      </div>

      {/* Exact 28px reserved StatusBar on desktop */}
      <div className="hidden md:block h-[28px] shrink-0 bg-[#0F0F13] border-t border-white/[0.06]" />
    </div>
  );
}

export function ReviewCockpit() {
  const [bundle, setBundle] = useState<ReviewBundle | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dataSource, setDataSource] = useState<DataSource>('static-demo');
  const [viewMode, setViewMode] = useState<CockpitViewMode>('sliced');
  const [activeSliceId, setActiveSliceId] = useState<string>('');
  const [activeFlatFilePath, setActiveFlatFilePath] = useState<string>('');
  const [verifiedIds, setVerifiedIds] = useState<Set<string>>(() => new Set());

  const [mobileTab, setMobileTab] = useState<MobileTab>('diff');
  const [evidenceDrawerOpen, setEvidenceDrawerOpen] = useState(false);

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [receiptInitialTamper, setReceiptInitialTamper] = useState(false);

  const [jumpRequest, setJumpRequest] = useState<WorkbenchJumpRequest | null>(null);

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

  const applyLoadedBundle = useCallback((loaded: ReviewBundle, source: DataSource) => {
    setLoadError(null);
    setBundle(loaded);
    setDataSource(source);
    setActiveSliceId(pickInitialSliceId(loaded));
    setActiveFlatFilePath(loaded.flatFiles[0]?.filePath ?? '');
    setVerifiedIds(
      new Set(loaded.slices.filter((s) => s.verifiedByUser).map((s) => s.id))
    );
  }, []);

  const fetchBundle = useCallback(
    async (opts?: { forceDemo?: boolean }) => {
      setLoadError(null);

      const searchParams =
        typeof window !== 'undefined'
          ? new URLSearchParams(window.location.search)
          : null;

      // Optional preview modes for QA verification of error/empty states
      if (!opts?.forceDemo && searchParams?.get('preview') === 'error') {
        setBundle(null);
        setLoadError('Unable to reach local SpecGate API (/api/bundle returned 503).');
        return;
      }

      const isLocalCliMode =
        !opts?.forceDemo &&
        typeof window !== 'undefined' &&
        ((window as unknown as { __SPECGATE_MODE__?: string }).__SPECGATE_MODE__ === 'local' ||
          searchParams?.get('mode') === 'local');

      const candidates: { url: string; source: DataSource }[] = isLocalCliMode
        ? [{ url: withBasePath('/api/bundle'), source: 'live-api' }]
        : [{ url: withBasePath('/demo-bundle.json'), source: 'static-demo' }];

      let lastErr = 'Failed to fetch review bundle.';

      for (const candidate of candidates) {
        try {
          const res = await fetch(candidate.url, { cache: 'no-store' });
          if (!res.ok) {
            lastErr = `${candidate.url} returned HTTP ${res.status}`;
            continue;
          }
          const json: unknown = await res.json();
          const parsed = ReviewBundleSchema.safeParse(json);
          if (parsed.success) {
            const loaded =
              !opts?.forceDemo && searchParams?.get('preview') === 'empty'
                ? {
                    ...parsed.data,
                    slices: [],
                    flatFiles: [],
                    stats: {
                      ...parsed.data.stats,
                      filesChanged: 0,
                      additions: 0,
                      deletions: 0,
                      totalHunks: 0,
                      slicesCount: 0,
                    },
                  }
                : parsed.data;
            applyLoadedBundle(loaded, candidate.source);
            return;
          } else {
            lastErr = `Review bundle failed schema validation (${candidate.url}).`;
          }
        } catch (err) {
          lastErr = err instanceof Error ? err.message : 'Network error loading review bundle.';
        }
      }

      if (opts?.forceDemo) {
        applyLoadedBundle(FALLBACK_REVIEW_BUNDLE, 'fallback');
        return;
      }

      setBundle(null);
      setLoadError(lastErr);
    },
    [applyLoadedBundle]
  );

  useEffect(() => {
    void fetchBundle();
  }, [fetchBundle]);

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

  const evidenceCount = useMemo(() => {
    if (!bundle) return 0;
    const clauses = activeSlice ? activeSlice.specClauseIds.length : bundle.specClauses.length;
    const adv = bundle.receipt.adversarialFindings.length;
    const checks = bundle.receipt.checks.length;
    return clauses + adv + checks;
  }, [bundle, activeSlice]);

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
    setMobileTab('diff');
  }, []);

  const selectFlatFile = useCallback((filePath: string) => {
    switchStartRef.current = performance.now();
    setActiveFlatFilePath(filePath);
    setMobileTab('diff');
  }, []);

  const handleJumpToFile = useCallback(
    (filePath: string) => {
      if (!bundle) return;
      switchStartRef.current = performance.now();
      setEvidenceDrawerOpen(false);
      setMobileTab('diff');

      if (viewMode === 'flat') {
        setActiveFlatFilePath(filePath);
        setJumpRequest({ type: 'file', target: filePath, nonce: Date.now() });
        return;
      }

      const owningSlice = orderedSlices.find((s) => s.files.includes(filePath));
      if (owningSlice) {
        setActiveSliceId(owningSlice.id);
        setJumpRequest({ type: 'file', target: filePath, nonce: Date.now() });
      } else {
        setViewMode('flat');
        setActiveFlatFilePath(filePath);
        setJumpRequest({ type: 'file', target: filePath, nonce: Date.now() });
      }
    },
    [bundle, orderedSlices, viewMode]
  );

  const handleJumpToSymbol = useCallback((sliceId: string, symbol: string) => {
    switchStartRef.current = performance.now();
    setViewMode('sliced');
    setActiveSliceId(sliceId);
    setEvidenceDrawerOpen(false);
    setMobileTab('diff');
    setJumpRequest({ type: 'symbol', target: symbol, nonce: Date.now() });
  }, []);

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
          fetch(withBasePath(`/api/slice/${encodeURIComponent(sliceId)}/verify`), {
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

  // Global keyboard shortcuts (never fires inside inputs or with modifier keys)
  useEffect(() => {
    if (!bundle) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setReceiptOpen(false);
        setEvidenceDrawerOpen(false);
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
        } else if (evidenceDrawerOpen) {
          e.preventDefault();
          setEvidenceDrawerOpen(false);
        }
        return;
      }

      const target = e.target as HTMLElement | null;
      const isEditable =
        target !== null &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable ||
          Boolean(target.closest('[contenteditable="true"], [role="textbox"]')));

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
        void handleCopySummary();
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
    evidenceDrawerOpen,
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

  if (loadError) {
    return (
      <div
        data-ui="specgate-cockpit"
        className="h-[100dvh] w-full flex items-center justify-center bg-[#09090B] text-[#F4F4F5] p-6"
      >
        <div className="max-w-[460px] w-full rounded-[12px] bg-[#15151A] border-l-[3px] border-l-red-500 p-6 space-y-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
            <div className="space-y-1.5 min-w-0">
              <h1 className="text-[16px] font-semibold text-[#F4F4F5]">
                Could not load review bundle
              </h1>
              <p className="text-[13px] leading-[1.5] text-[#D4D4D8] text-pretty">
                {loadError}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => void fetchBundle()}
              className="sg-press inline-flex items-center gap-1.5 h-[36px] px-4 rounded-[7px] bg-[#1C1C23] hover:bg-[#26262F] text-[13px] font-medium text-[#F4F4F5] cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry</span>
            </button>
            <button
              type="button"
              onClick={() => void fetchBundle({ forceDemo: true })}
              className="sg-press inline-flex items-center gap-1.5 h-[36px] px-4 rounded-[7px] bg-emerald-500 hover:bg-emerald-400 text-[#04150F] text-[13px] font-semibold cursor-pointer"
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Load 22-File Demo PR</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!bundle) {
    return <CockpitSkeleton key="skeleton" />;
  }

  return (
    <div
      key="cockpit"
      data-ui="specgate-cockpit"
      className="h-[100dvh] w-full flex flex-col bg-[#09090B] text-[#F4F4F5] overflow-hidden"
    >
      <TopBar
        bundle={bundle}
        viewMode={viewMode}
        dataSource={dataSource}
        evidenceCount={evidenceCount}
        evidenceDrawerOpen={evidenceDrawerOpen}
        onToggleViewMode={(mode) => toggleViewMode(mode)}
        onToggleEvidenceDrawer={() => setEvidenceDrawerOpen((prev) => !prev)}
        onOpenReceipt={() => openReceiptModal(false)}
        onOpenPalette={() => setPaletteOpen(true)}
        onCopySummary={() => void handleCopySummary()}
        summaryCopied={summaryCopied}
      />

      {/* Responsive Review Cockpit Shell:
          >= 1200px: 3-column (280px | minmax(0,1fr) | 348px)
          768–1199px: 2-column (240px | minmax(0,1fr)) + Slide-over Evidence Drawer
          < 768px: Single active full-width panel driven by 3-tab mobile nav */}
      <div className="relative flex-1 min-h-0 sg-cockpit-grid">
        {/* Left Rail */}
        <div
          className={`${
            mobileTab === 'slices' ? 'flex' : 'hidden'
          } md:flex flex-col min-h-0 min-w-0`}
        >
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
        </div>

        {/* Center Workbench */}
        <div
          className={`${
            mobileTab === 'diff' ? 'flex' : 'hidden'
          } md:flex flex-col min-h-0 min-w-0`}
        >
          <CenterWorkbench
            viewMode={viewMode}
            bundleVerdict={bundle.receipt.verdict}
            activeSlice={activeSlice}
            activeSliceIndex={Math.max(0, activeSliceIndex)}
            activeFlatFile={activeFlatFile}
            allFlatFiles={bundle.flatFiles}
            allCheatFindings={bundle.receipt.cheatFindings}
            isVerified={activeSlice ? verifiedIds.has(activeSlice.id) : false}
            onToggleVerified={toggleVerified}
            onSwitchToSliced={() => toggleViewMode('sliced')}
            onLoadDemo={() => void fetchBundle({ forceDemo: true })}
            jumpRequest={jumpRequest}
          />
        </div>

        {/* Right Evidence Rail (Desktop inline >= 1200px) */}
        <div className="sg-desktop-rail flex-col min-h-0 min-w-0">
          <RightRail
            bundle={bundle}
            viewMode={viewMode}
            activeSlice={activeSlice}
            cryptoStatus={cryptoStatus}
            onOpenReceipt={() => openReceiptModal(false)}
            onJumpToFile={handleJumpToFile}
          />
        </div>

        {/* Mobile Evidence Tab (< 768px only) */}
        {mobileTab === 'evidence' && (
          <div className="flex md:hidden flex-col min-h-0 min-w-0">
            <RightRail
              bundle={bundle}
              viewMode={viewMode}
              activeSlice={activeSlice}
              cryptoStatus={cryptoStatus}
              onOpenReceipt={() => openReceiptModal(false)}
              onJumpToFile={handleJumpToFile}
            />
          </div>
        )}

        {/* Tablet Slide-Over Evidence Drawer (768px–1199px only) */}
        {evidenceDrawerOpen && (
          <div
            className="sg-tablet-drawer-overlay fixed inset-0 top-[48px] z-40 justify-end bg-black/55"
            onClick={() => setEvidenceDrawerOpen(false)}
            role="dialog"
            aria-modal="true"
            aria-label="Evidence Drawer"
            data-testid="tablet-evidence-drawer"
          >
            <div
              className="sg-drawer-panel w-[360px] max-w-[90vw] h-full bg-[#0F0F13] border-l border-white/[0.08]"
              onClick={(e) => e.stopPropagation()}
            >
              <RightRail
                bundle={bundle}
                viewMode={viewMode}
                activeSlice={activeSlice}
                cryptoStatus={cryptoStatus}
                onOpenReceipt={() => {
                  setEvidenceDrawerOpen(false);
                  openReceiptModal(false);
                }}
                onJumpToFile={handleJumpToFile}
                onCloseDrawer={() => setEvidenceDrawerOpen(false)}
              />
            </div>
          </div>
        )}
      </div>

      {/* Mobile 3-Tab Bottom Navigation (< 768px) */}
      <nav
        aria-label="Cockpit panels"
        data-testid="mobile-tab-bar"
        className="md:hidden h-[52px] shrink-0 bg-[#0F0F13] border-t border-white/[0.08] grid grid-cols-3 px-2 gap-1.5 items-center select-none"
      >
        <button
          type="button"
          onClick={() => setMobileTab('slices')}
          aria-current={mobileTab === 'slices' ? 'page' : undefined}
          className={`sg-press h-[40px] rounded-[7px] flex items-center justify-center gap-1.5 text-[12.5px] font-medium cursor-pointer ${
            mobileTab === 'slices'
              ? 'bg-[#1C1C23] text-[#F4F4F5]'
              : 'text-[#A1A1AA]'
          }`}
        >
          <Layers className="w-4 h-4 shrink-0" />
          <span className="tabular-nums">
            {viewMode === 'sliced'
              ? `Slices (${orderedSlices.length})`
              : `Files (${bundle.flatFiles.length})`}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setMobileTab('diff')}
          aria-current={mobileTab === 'diff' ? 'page' : undefined}
          className={`sg-press h-[40px] rounded-[7px] flex items-center justify-center gap-1.5 text-[12.5px] font-medium cursor-pointer ${
            mobileTab === 'diff'
              ? 'bg-[#1C1C23] text-[#F4F4F5]'
              : 'text-[#A1A1AA]'
          }`}
        >
          <Code2 className="w-4 h-4 shrink-0" />
          <span>Diff</span>
        </button>

        <button
          type="button"
          onClick={() => setMobileTab('evidence')}
          aria-current={mobileTab === 'evidence' ? 'page' : undefined}
          className={`sg-press h-[40px] rounded-[7px] flex items-center justify-center gap-1.5 text-[12.5px] font-medium cursor-pointer ${
            mobileTab === 'evidence'
              ? 'bg-[#1C1C23] text-[#F4F4F5]'
              : 'text-[#A1A1AA]'
          }`}
        >
          <ShieldCheck className="w-4 h-4 shrink-0" />
          <span className="tabular-nums">Evidence</span>
        </button>
      </nav>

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
        onCopyPrMarkdown={() => void handleCopySummary()}
      />

      <CommandPalette
        open={paletteOpen}
        bundle={bundle}
        viewMode={viewMode}
        activeSliceId={activeSliceId}
        onClose={() => setPaletteOpen(false)}
        onSelectSlice={selectSlice}
        onSelectSymbol={handleJumpToSymbol}
        onSelectFile={handleJumpToFile}
        onToggleViewMode={() => toggleViewMode()}
        onToggleVerified={() => activeSliceId && toggleVerified(activeSliceId)}
        onOpenReceipt={(tamper) => openReceiptModal(Boolean(tamper))}
        onCopySummary={() => void handleCopySummary()}
      />

      {/* Minimal Toast */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="sg-toast fixed bottom-14 md:bottom-10 right-4 sm:right-5 z-50 px-3.5 py-2 rounded-[8px] bg-[#1C1C23] text-[12.5px] font-medium text-[#FAFAFA] flex items-center gap-2"
        >
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
}
