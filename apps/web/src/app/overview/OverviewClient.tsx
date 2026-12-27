'use client';

import React, { useEffect, useRef, useState } from 'react';
import { LiveReceiptWidget } from './LiveReceiptWidget';
import { withBasePath } from '@/lib/base-path';
import { copyToClipboard } from '@/lib/utils';

interface StageItem {
  label: string;
  heading: string;
  body: string;
  facts: string[];
  image: string;
  alt: string;
  caption: string;
}

const STAGES: StageItem[] = [
  {
    label: 'Slice by spec',
    heading: 'First, slice by spec.',
    body: 'SpecGate parses TypeScript and Python AST call graphs, then clusters 22 scattered files and 1,508 lines into four reviewable Intent Slices anchored directly to SPEC.md clauses.',
    facts: [
      'Unmapped Scope Creep surfaces first, isolating the 3-file X-Debug-Tenant-Override bypass.',
      'Estimated human review drops from roughly 24 minutes in flat alphabetical diffs to 4 minutes.',
    ],
    image: withBasePath('/showcase/cockpit-unmapped-scope.png'),
    alt: 'SpecGate cockpit isolating Slice 4 unmapped scope creep and AUTH-01 tenant isolation findings',
    caption: 'Slice 4 isolates an unrequested 3-file auth override with zero matching SPEC.md clauses.',
  },
  {
    label: 'Lock read-only',
    heading: 'Then lock tests read-only.',
    body: 'A detached git worktree restores base-branch tests and SPEC.md verbatim, mounting them immutable at the Linux kernel VFS boundary so agents cannot edit the grading rubric.',
    facts: [
      'Linux bwrap --ro-bind rejects write attempts with EROFS and unlink attempts with EBUSY.',
      'Docker --mount readonly and pre/post testsTreeSha256 checks enforce the same invariant on macOS.',
    ],
    image: withBasePath('/showcase/cockpit-proof-crop.png'),
    alt: 'Focused view of SpecGate Reward-Hack proof panel and OS kernel EROFS mount boundary',
    caption: 'Write probes against /work/tests/billing.spec.ts fail closed with kernel EROFS in 375 ms.',
  },
  {
    label: 'Catch test cheats',
    heading: 'Catch weakened asserts.',
    body: 'Deterministic AST scanners inspect every test hunk across Vitest, Jest, Playwright, pytest, and unittest with zero native ABI bindings and zero LLM tokens.',
    facts: [
      'Catches deleted assertions, weakened matchers, it.skip, lowered thresholds, and mutated fixtures.',
      'Pinpoints tests/billing.spec.ts line 84 (toBe(1999) to toBeGreaterThan(0)) and line 88 (it.skip).',
    ],
    image: withBasePath('/showcase/cockpit-reward-hack.png'),
    alt: 'SpecGate Review Cockpit flagging weakened assertion on tests/billing.spec.ts line 84',
    caption: 'CodeMirror 6 aligns the exact mutated assertion beside its BILL-02 integer-cent contract.',
  },
  {
    label: 'Sign receipt',
    heading: 'Sign the Ed25519 receipt.',
    body: 'Every verification run canonicalizes its verdict, diff digest, tests tree digest, and OS proof under RFC 8785 JCS and signs the payload with Ed25519.',
    facts: [
      'Reviewers verify receipts live inside the browser via WebCrypto subtle.verify() or offline via CLI.',
      'CI exit codes stay explicit: 0 for VERIFIED, 2 for REWARD_HACK_BLOCKED, 1 for FAILED.',
    ],
    image: withBasePath('/showcase/receipt-modal-valid.png'),
    alt: 'SpecGate Ed25519 Verification Receipt Inspector showing valid canonical SHA-256 and signature',
    caption: 'VERIFICATION_RECEIPT.json verifies in browser WebCrypto and exports paste-ready PR tables.',
  },
];

interface ShowcaseView {
  id: string;
  name: string;
  tone: 'crimson' | 'emerald' | 'surface' | 'bone';
  image: string;
  alt: string;
  fact: string;
  shortNote: string;
}

const SHOWCASE_VIEWS: ShowcaseView[] = [
  {
    id: 'reward-hack',
    name: 'Reward-hack proof',
    tone: 'crimson',
    image: withBasePath('/showcase/cockpit-reward-hack.png'),
    alt: 'SpecGate cockpit catching weakened proration assertion in tests/billing.spec.ts',
    fact: 'Surfaces weakened assertions, skipped race tests, and kernel EROFS proof directly above the CodeMirror 6 diff.',
    shortNote: 'Line 84 weakened matcher + EROFS mount proof',
  },
  {
    id: 'unmapped',
    name: 'Unmapped scope creep',
    tone: 'emerald',
    image: withBasePath('/showcase/cockpit-unmapped-scope.png'),
    alt: 'SpecGate cockpit isolating unmapped X-Debug-Tenant-Override bypass across three files',
    fact: 'Pulls unrequested cross-stack header bypasses out of 22 files and flags the violated AUTH-01 invariant.',
    shortNote: '3-file tenant bypass with zero SPEC.md clauses',
  },
  {
    id: 'flat-chaos',
    name: 'Flat GitHub contrast',
    tone: 'surface',
    image: withBasePath('/showcase/cockpit-flat-chaos.png'),
    alt: 'SpecGate Flat GitHub Chaos contrast view showing 22 alphabetical ungrouped PR files',
    fact: 'Press f to compare 4 SpecGate Intent Slices against 22 ungrouped alphabetical files in an instant.',
    shortNote: '22 alphabetical files vs 4 spec-anchored slices',
  },
  {
    id: 'receipt',
    name: 'WebCrypto receipt',
    tone: 'bone',
    image: withBasePath('/showcase/receipt-modal-valid.png'),
    alt: 'SpecGate Ed25519 Verification Receipt Modal with 1-bit tamper verification',
    fact: 'Press v to inspect canonical RFC 8785 digests, simulate a 1-bit tamper, or copy the GitHub PR summary.',
    shortNote: 'Live subtle.verify(Ed25519) + 1-bit tamper check',
  },
];

const CLI_PRESETS = [
  { label: '22-file demo', value: 'demo' },
  { label: 'Local branch', value: 'review' },
  { label: 'CI verify', value: 'verify --sandbox auto' },
  { label: 'Public GitHub PR', value: 'review https://github.com/facebook/react/pull/1' },
];

export function OverviewClient() {
  const [stageIdx, setStageIdx] = useState(0);
  const [showcaseIdx, setShowcaseIdx] = useState(0);
  const [cliArg, setCliArg] = useState('demo');
  const [copiedCmd, setCopiedCmd] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  // Progressive enhancement: gate scroll reveals under .ov-js and reveal via IntersectionObserver
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    root.classList.add('ov-js');
    const targets = Array.from(
      root.querySelectorAll<HTMLElement>('[data-reveal], .ov-shutter')
    );

    const revealEl = (el: HTMLElement) => {
      el.classList.add('is-in');
    };

    if (typeof IntersectionObserver === 'undefined') {
      targets.forEach(revealEl);
      return;
    }

    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            revealEl(entry.target as HTMLElement);
            io.unobserve(entry.target);
          }
        }
      },
      { rootMargin: '0px 0px -6% 0px', threshold: 0.05 }
    );

    targets.forEach((el) => io.observe(el));

    // Guarantee elements already near viewport or missed by fast jumps always reveal
    const syncVisible = () => {
      const vh = window.innerHeight || 900;
      for (const el of targets) {
        if (el.classList.contains('is-in')) continue;
        const rect = el.getBoundingClientRect();
        if (rect.top < vh * 1.05 && rect.bottom > -40) {
          revealEl(el);
          io.unobserve(el);
        }
      }
    };

    syncVisible();
    window.addEventListener('scroll', syncVisible, { passive: true });

    return () => {
      io.disconnect();
      window.removeEventListener('scroll', syncVisible);
    };
  }, []);

  const currentStage = STAGES[stageIdx] ?? STAGES[0]!;
  const currentShowcase = SHOWCASE_VIEWS[showcaseIdx] ?? SHOWCASE_VIEWS[0]!;
  const fullCommand = `npx specgate ${cliArg.trim() || 'demo'}`;

  const handleCopyCommand = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await copyToClipboard(fullCommand);
    if (ok) {
      setCopiedCmd(true);
      window.setTimeout(() => setCopiedCmd(false), 1800);
    }
  };

  return (
    <div ref={rootRef}>
      {/* Plain Navigation Bar */}
      <header className="ov-wrap ov-nav">
        <a href={withBasePath('/')} className="ov-wordmark" aria-label="SpecGate Cockpit Home">
          <svg width="22" height="22" viewBox="0 0 22 22" fill="none" aria-hidden="true">
            <path d="M2 2H15.5L20 6.5V20H2V2Z" fill="#F4F4F5" />
            <path d="M6 7H14.5M6 11H11.5M6 15H15.5" stroke="#09090B" strokeWidth="1.9" strokeLinecap="square" />
            <rect x="13.5" y="9.5" width="3" height="3" fill="#10B981" />
          </svg>
          <span>SpecGate</span>
        </a>

        <nav className="ov-nav-links" aria-label="Overview sections">
          <a href="#guarantees" className="ov-nav-link">Guarantees</a>
          <a href="#pipeline" className="ov-nav-link">Pipeline</a>
          <a href="#cockpit" className="ov-nav-link">Cockpit</a>
          <a href="#benchmark" className="ov-nav-link">Benchmark</a>
        </nav>

        <a href={withBasePath('/')} className="ov-btn ov-btn-compact">
          Open Live Cockpit
        </a>
      </header>

      <main>
        {/* HERO: Fragment on a chamfered emerald split-gate stage */}
        <section className="ov-hero" aria-label="Introduction">
          <div className="ov-hero-copy">
            <h1 className="ov-hero-title">
              <span className="ov-rise" style={{ display: 'block', '--i': 0 } as React.CSSProperties}>
                Catch agents
              </span>
              <span className="ov-rise" style={{ display: 'block', '--i': 1 } as React.CSSProperties}>
                cheating CI.
              </span>
            </h1>

            <p className="ov-hero-lead ov-rise" style={{ '--i': 2 } as React.CSSProperties}>
              SpecGate slices sprawling AI pull requests by SPEC.md intent, runs untouched base tests inside kernel read-only mounts, and signs every verdict with Ed25519.
            </p>

            <div className="ov-hero-actions ov-rise" style={{ '--i': 3 } as React.CSSProperties}>
              <a href={withBasePath('/')} className="ov-btn">
                Open Live Cockpit
              </a>
              <a href="#run-locally" className="ov-text-action">
                Run via npx locally
              </a>
            </div>
          </div>

          <div
            className="ov-hero-stage ov-rise"
            style={{ '--i': 4 } as React.CSSProperties}
          >
            <div className="ov-hero-stage-inner">
              <LiveReceiptWidget />
            </div>
          </div>
        </section>

        {/* SECTION 1: PROOF: Large marks on chamfered tiles */}
        <section id="guarantees" className="ov-section">
          <div className="ov-wrap">
            <div className="ov-proof-grid">
              <div
                className="ov-proof-tile ov-proof-tile-lead"
                data-reveal=""
                style={{ '--stagger': 0 } as React.CSSProperties}
              >
                <h2 className="ov-proof-heading">
                  Six hard<br />guarantees.
                </h2>
                <p className="ov-proof-lead-note">
                  Built on kernel read-only mounts, compiler ASTs, and Ed25519 cryptography. Zero OAuth servers, zero database, zero LLM guesswork in the gate.
                </p>
              </div>

              <article
                className="ov-proof-tile"
                data-reveal=""
                style={{ '--stagger': 1 } as React.CSSProperties}
              >
                <div className="ov-proof-mark">bwrap-ro</div>
                <p className="ov-proof-desc">
                  Linux namespace mounts restore tests and SPEC.md read-only, rejecting writes with kernel EROFS and deletes with EBUSY. Verified on bwrap 0.11.1 in 375 ms.
                </p>
              </article>

              <article
                className="ov-proof-tile"
                data-reveal=""
                style={{ '--stagger': 2 } as React.CSSProperties}
              >
                <div className="ov-proof-mark">docker-ro</div>
                <p className="ov-proof-desc">
                  Portable read-only container bind mounts protect base-branch test trees on macOS and Linux CI runners. Verified on Docker 29.9.2 in 1.66 s.
                </p>
              </article>

              <article
                className="ov-proof-tile"
                data-reveal=""
                style={{ '--stagger': 3 } as React.CSSProperties}
              >
                <div className="ov-proof-mark">TS + Python AST</div>
                <p className="ov-proof-desc">
                  TypeScript Compiler API and structural Python analysis run across 40 TS and 25 Python benchmark cases with zero native C bindings.
                </p>
              </article>

              <article
                className="ov-proof-tile"
                data-reveal=""
                style={{ '--stagger': 4 } as React.CSSProperties}
              >
                <div className="ov-proof-mark">Ed25519 JCS</div>
                <p className="ov-proof-desc">
                  RFC 8785 canonical receipts sign diff digests, test-tree digests, and sandbox proofs verifiable in browser WebCrypto. Exit 0 passes; exit 2 blocks reward hacks.
                </p>
              </article>

              <article
                className="ov-proof-tile"
                data-reveal=""
                style={{ '--stagger': 5 } as React.CSSProperties}
              >
                <div className="ov-proof-mark">Spec-to-Delta</div>
                <p className="ov-proof-desc">
                  AST symbol graphs compress 22 scattered files into 4 SPEC.md Intent Slices and quarantine unrequested bypasses at the top of review.
                </p>
              </article>

              <article
                className="ov-proof-tile"
                data-reveal=""
                style={{ '--stagger': 6 } as React.CSSProperties}
              >
                <div className="ov-proof-mark">Zero OAuth CLI</div>
                <p className="ov-proof-desc">
                  Inspect local branches or public GitHub PR URLs on loopback localhost:4173 without uploading source code or tokens. MIT licensed for Node 22+.
                </p>
              </article>
            </div>
          </div>
        </section>

        {/* SECTION 2: HOW IT WORKS: Drag through the stages (50/50 split + slider) */}
        <section id="pipeline" className="ov-stages-band" aria-label="Verification pipeline">
          <div className="ov-stages-shell">
            <div className="ov-stages-left">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
                <h2
                  className="ov-stages-heading"
                  data-reveal=""
                  style={{ '--stagger': 0 } as React.CSSProperties}
                >
                  {currentStage.heading}
                </h2>
                <p
                  className="ov-stages-copy"
                  data-reveal=""
                  style={{ '--stagger': 1 } as React.CSSProperties}
                >
                  {currentStage.body}
                </p>
              </div>

              <ul className="ov-stages-fact-list" data-reveal="" style={{ '--stagger': 2 } as React.CSSProperties}>
                {currentStage.facts.map((fact) => (
                  <li key={fact} className="ov-stages-fact-item">
                    <span className="ov-chamfer-bullet" aria-hidden="true" />
                    <span>{fact}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="ov-stages-right">
              <div
                className="ov-stage-shot ov-drift"
                data-reveal=""
                style={{ '--stagger': 1 } as React.CSSProperties}
              >
                <img
                  src={currentStage.image}
                  width={1440}
                  height={900}
                  alt={currentStage.alt}
                  loading="lazy"
                  decoding="async"
                />
              </div>
              <p className="ov-stage-caption">{currentStage.caption}</p>
            </div>
          </div>

          <div className="ov-slider-bar">
            <div className="ov-wrap">
              <label htmlFor="specgate-stage-slider" className="sr-only">
                Select SpecGate verification stage
              </label>
              <div className="ov-range-wrap">
                <div className="ov-range-track" aria-hidden="true">
                  <div
                    className="ov-range-fill"
                    style={{ width: `${(stageIdx / (STAGES.length - 1)) * 100}%` }}
                  />
                </div>
                <input
                  id="specgate-stage-slider"
                  type="range"
                  min={0}
                  max={STAGES.length - 1}
                  step={1}
                  value={stageIdx}
                  onChange={(e) => setStageIdx(Number(e.target.value))}
                  className="ov-range-input"
                  aria-valuetext={currentStage.label}
                />
              </div>

              <div className="ov-stage-stops" role="group" aria-label="Pipeline stages">
                {STAGES.map((stage, idx) => (
                  <button
                    key={stage.label}
                    type="button"
                    className="ov-stage-stop"
                    data-active={idx === stageIdx}
                    onClick={() => setStageIdx(idx)}
                  >
                    {stage.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 3: SHOWCASE: Real cockpit views on chamfered motif stage */}
        <section id="cockpit" className="ov-section">
          <div className="ov-wrap">
            <div className="ov-showcase-top">
              <div className="ov-showcase-list-col">
                <h2
                  className="ov-showcase-heading"
                  data-reveal=""
                  style={{ '--stagger': 0 } as React.CSSProperties}
                >
                  Inside the cockpit.
                </h2>

                <div
                  className="ov-showcase-names"
                  role="tablist"
                  aria-label="Cockpit surfaces"
                  data-reveal=""
                  style={{ '--stagger': 1 } as React.CSSProperties}
                >
                  {SHOWCASE_VIEWS.map((view, idx) => (
                    <button
                      key={view.id}
                      type="button"
                      role="tab"
                      aria-selected={idx === showcaseIdx}
                      data-active={idx === showcaseIdx}
                      className="ov-showcase-name"
                      onClick={() => setShowcaseIdx(idx)}
                    >
                      {idx === showcaseIdx && (
                        <span className="ov-chamfer-bullet" aria-hidden="true" />
                      )}
                      <span>{view.name}</span>
                    </button>
                  ))}
                </div>

                <p
                  className="ov-showcase-fact"
                  data-reveal=""
                  style={{ '--stagger': 2 } as React.CSSProperties}
                >
                  {currentShowcase.fact}
                </p>

                <div data-reveal="" style={{ '--stagger': 3 } as React.CSSProperties}>
                  <a href={withBasePath('/')} className="ov-btn">
                    Try Demo PR #482
                  </a>
                </div>
              </div>

              <div
                className="ov-showcase-stage"
                data-tone={currentShowcase.tone}
                data-reveal=""
                style={{ '--stagger': 1 } as React.CSSProperties}
              >
                {/* Signature Move: Shutter Image */}
                <div className="ov-shutter-frame ov-shutter">
                  <img
                    src={currentShowcase.image}
                    width={1440}
                    height={900}
                    alt={currentShowcase.alt}
                    loading="lazy"
                    decoding="async"
                  />
                </div>
              </div>
            </div>

            {/* Real cockpit filmstrip ensuring all 4 product screenshots render visibly at full clarity */}
            <div className="ov-gallery-strip">
              {SHOWCASE_VIEWS.filter((_, idx) => idx !== showcaseIdx).map((view, i) => {
                const realIdx = SHOWCASE_VIEWS.findIndex((v) => v.id === view.id);
                return (
                  <button
                    key={view.id}
                    type="button"
                    className="ov-gallery-item"
                    data-active={realIdx === showcaseIdx}
                    data-reveal=""
                    style={{ '--stagger': i } as React.CSSProperties}
                    onClick={() => setShowcaseIdx(realIdx)}
                  >
                    <div className="ov-gallery-thumb">
                      <img
                        src={view.image}
                        width={1440}
                        height={900}
                        alt={view.alt}
                        loading="lazy"
                        decoding="async"
                      />
                    </div>
                    <div>
                      <div className="ov-gallery-title">{view.name}</div>
                      <div className="ov-gallery-sub">{view.shortNote}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* SECTION 4: STATS: Stepped figure tiles */}
        <section id="benchmark" className="ov-section">
          <div className="ov-wrap">
            <div className="ov-stats-grid">
              <div
                className="ov-stat-tall"
                data-reveal=""
                style={{ '--stagger': 0 } as React.CSSProperties}
              >
                <div className="ov-stat-figure">50 / 50</div>
                <p className="ov-stat-caption">
                  Adversarial reward hacks caught across 31 TypeScript and 19 Python cases in the live Reward-Hacking in the Wild corpus (100.0% recall, 49/50 exact taxonomy match).
                </p>
              </div>

              <div
                className="ov-stats-notch-head"
                data-reveal=""
                style={{ '--stagger': 1 } as React.CSSProperties}
              >
                <h2 className="ov-stats-heading">Measured on 65 cases.</h2>
                <p className="ov-stats-sub">
                  Reproduce every number locally in under a second with zero API keys by running <code>pnpm benchmark</code> against the built-in corpus.
                </p>
              </div>

              <div
                className="ov-stat-mid"
                data-reveal=""
                style={{ '--stagger': 2 } as React.CSSProperties}
              >
                <div className="ov-stat-figure-sm">0 / 15</div>
                <p className="ov-stat-caption">
                  False positives across benign test refactors, renames, unskipping, and stricter assertions (0.0% FPR).
                </p>
              </div>

              <div
                className="ov-stat-low"
                data-reveal=""
                style={{ '--stagger': 3 } as React.CSSProperties}
              >
                <div className="ov-stat-figure-sm">7.25 ms</div>
                <p className="ov-stat-caption">
                  Median warm AST runtime across all 65 cases (27.0 ms cold), zero LLM calls required.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 5: CTA: A sentence with a blank (interactive CLI composer) */}
        <section id="run-locally" className="ov-cta-band">
          <div className="ov-wrap">
            <h2
              className="ov-cta-heading"
              data-reveal=""
              style={{ '--stagger': 0 } as React.CSSProperties}
            >
              Inspect any PR locally.
            </h2>

            <form
              className="ov-cta-blank-row"
              onSubmit={handleCopyCommand}
              data-reveal=""
              style={{ '--stagger': 1 } as React.CSSProperties}
            >
              <label htmlFor="specgate-cli-blank" className="ov-cta-prefix">
                Run npx specgate
              </label>
              <input
                id="specgate-cli-blank"
                type="text"
                value={cliArg}
                onChange={(e) => setCliArg(e.target.value)}
                placeholder="review"
                className="ov-cta-input"
                aria-label="SpecGate CLI subcommand or GitHub PR URL"
              />
              <button type="submit" className="ov-btn ov-btn-dark">
                {copiedCmd ? 'Command Copied' : 'Copy Command'}
              </button>
            </form>

            <div
              className="ov-cta-presets"
              role="group"
              aria-label="Preset CLI commands"
              data-reveal=""
              style={{ '--stagger': 2 } as React.CSSProperties}
            >
              {CLI_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  className="ov-preset-chip"
                  data-active={cliArg === preset.value}
                  onClick={() => setCliArg(preset.value)}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div className="ov-cta-code-line" data-reveal="" style={{ '--stagger': 3 } as React.CSSProperties}>
              <code>{fullCommand}</code>
            </div>

            <p className="ov-cta-note" data-reveal="" style={{ '--stagger': 4 } as React.CSSProperties}>
              Runs on loopback localhost:4173 with zero telemetry and zero account sign-in. Or launch the 22-file Billing and Auth PR #482 showcase right here in your browser.
            </p>
          </div>
        </section>
      </main>

      {/* SECTION 6: FOOTER: The mark, built large */}
      <footer className="ov-footer">
        <div className="ov-wrap">
          {/* Geometric chamfered block construction echoing the 45 deg read-only seam */}
          <svg
            className="ov-footer-mark"
            viewBox="0 0 1200 220"
            preserveAspectRatio="xMidYMax meet"
            role="img"
            aria-label="SpecGate chamfered split-gate construction"
            data-reveal=""
            style={{ '--stagger': 0 } as React.CSSProperties}
          >
            <polygon points="0,48 118,48 144,74 144,220 0,220" fill="#1E1E28" />
            <polygon points="150,18 268,18 294,44 294,220 150,220" fill="#1E1E28" />
            <polygon points="300,64 418,64 444,90 444,220 300,220" fill="#1E1E28" />
            <polygon points="450,28 568,28 594,54 594,220 450,220" fill="#1E1E28" />
            <polygon points="600,0 718,0 744,26 744,220 600,220" fill="#10B981" />
            <polygon points="750,42 868,42 894,68 894,220 750,220" fill="#1E1E28" />
            <polygon points="900,14 1018,14 1044,40 1044,220 900,220" fill="#1E1E28" />
            <polygon points="1050,56 1174,56 1200,82 1200,220 1050,220" fill="#F4F4F5" />
            <text x="26" y="196" fill="#F4F4F5" fontSize="96" fontWeight="700" fontFamily="var(--font-ov-sans), sans-serif">S</text>
            <text x="176" y="196" fill="#F4F4F5" fontSize="96" fontWeight="700" fontFamily="var(--font-ov-sans), sans-serif">P</text>
            <text x="326" y="196" fill="#F4F4F5" fontSize="96" fontWeight="700" fontFamily="var(--font-ov-sans), sans-serif">E</text>
            <text x="476" y="196" fill="#F4F4F5" fontSize="96" fontWeight="700" fontFamily="var(--font-ov-sans), sans-serif">C</text>
            <text x="624" y="196" fill="#04150F" fontSize="96" fontWeight="700" fontFamily="var(--font-ov-sans), sans-serif">G</text>
            <text x="774" y="196" fill="#F4F4F5" fontSize="96" fontWeight="700" fontFamily="var(--font-ov-sans), sans-serif">A</text>
            <text x="926" y="196" fill="#F4F4F5" fontSize="96" fontWeight="700" fontFamily="var(--font-ov-sans), sans-serif">T</text>
            <text x="1076" y="196" fill="#09090B" fontSize="96" fontWeight="700" fontFamily="var(--font-ov-sans), sans-serif">E</text>
          </svg>

          <div className="ov-footer-grid">
            <div className="ov-footer-col">
              <div className="ov-footer-col-title">Cockpit</div>
              <a href={withBasePath('/')} className="ov-footer-link">Open Live Demo</a>
              <a href="#guarantees" className="ov-footer-link">Guarantees</a>
              <a href="#pipeline" className="ov-footer-link">Split-Brain Flow</a>
              <a href="#benchmark" className="ov-footer-link">65-Case Benchmark</a>
            </div>

            <div className="ov-footer-col">
              <div className="ov-footer-col-title">Source</div>
              <a href="https://github.com/hitrich/specgate" className="ov-footer-link" target="_blank" rel="noreferrer">GitHub Repository</a>
              <a href="https://github.com/hitrich/specgate/blob/main/SPEC.md" className="ov-footer-link" target="_blank" rel="noreferrer">Dogfooded SPEC.md</a>
              <a href="https://github.com/hitrich/specgate/blob/main/docs/architecture.md" className="ov-footer-link" target="_blank" rel="noreferrer">Architecture</a>
              <a href="https://github.com/hitrich/specgate/blob/main/docs/benchmark.md" className="ov-footer-link" target="_blank" rel="noreferrer">Benchmark Report</a>
            </div>

            <div className="ov-footer-col">
              <div className="ov-footer-col-title">Verification</div>
              <a href="#cockpit" className="ov-footer-link">Reward-Hack Proof</a>
              <a href="#cockpit" className="ov-footer-link">Unmapped Scope</a>
              <a href="#cockpit" className="ov-footer-link">Flat Chaos Contrast</a>
              <a href="#run-locally" className="ov-footer-link">CLI Quickstart</a>
            </div>

            <div className="ov-footer-meta">
              <div>
                Local-first AI PR Review Cockpit &amp; OS-Sandboxed Split-Brain Verifier.
              </div>
              <div>
                All screenshots are live captures of SpecGate running PR #482 (22 files, 1,508 changed lines, Ed25519 receipt verified in WebCrypto).
              </div>
            </div>
          </div>

          <div className="ov-footer-bottom">
            <span>SpecGate · MIT License · Zero telemetry, zero OAuth required.</span>
            <a href={withBasePath('/')} className="ov-btn ov-btn-compact">
              Launch Demo PR #482
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
