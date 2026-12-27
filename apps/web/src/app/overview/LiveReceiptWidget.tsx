'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  ReviewBundleSchema,
  verifyReceiptSignatureWebCrypto,
  type ReceiptVerificationResult,
  type VerificationReceipt,
} from '@specgate/core/browser';
import { FALLBACK_REVIEW_BUNDLE } from '@/lib/fallback-bundle';
import { withBasePath } from '@/lib/base-path';

type InspectorMode = 'diff' | 'erofs' | 'crypto';

function tamperReceipt(receipt: VerificationReceipt): VerificationReceipt {
  return {
    ...receipt,
    verdict: receipt.verdict === 'VERIFIED' ? 'FAILED' : 'VERIFIED',
    summary: {
      ...receipt.summary,
      cheatCount: receipt.summary.cheatCount === 0 ? 1 : 0,
    },
  };
}

export function LiveReceiptWidget() {
  const [mode, setMode] = useState<InspectorMode>('diff');
  const [receipt, setReceipt] = useState<VerificationReceipt>(
    FALLBACK_REVIEW_BUNDLE.receipt
  );
  const [tampered, setTampered] = useState(false);
  const [verification, setVerification] =
    useState<ReceiptVerificationResult | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(withBasePath('/demo-bundle.json'), { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: unknown) => {
        if (!json || cancelled) return;
        const parsed = ReviewBundleSchema.safeParse(json);
        if (parsed.success) {
          setReceipt(parsed.data.receipt);
        }
      })
      .catch(() => {
        // Fallback receipt remains ready offline
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const inspectedReceipt = useMemo(
    () => (tampered ? tamperReceipt(receipt) : receipt),
    [receipt, tampered]
  );

  useEffect(() => {
    let cancelled = false;
    verifyReceiptSignatureWebCrypto(inspectedReceipt).then((res) => {
      if (!cancelled) {
        setVerification(res);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [inspectedReceipt]);

  const isValid = verification?.valid === true;

  return (
    <div
      data-ui="specgate-live-receipt"
      aria-label="Live PR #482 Reward-Hack and Ed25519 Receipt Inspector"
    >
      <div className="ui-bar">
        <div style={{ fontSize: 13, fontWeight: 600, color: '#F4F4F5' }}>
          PR #482 · tests/billing.spec.ts:84
        </div>
        <div className="ui-tabs" role="tablist" aria-label="Proof view">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'diff'}
            data-active={mode === 'diff'}
            className="ui-tab"
            onClick={() => setMode('diff')}
          >
            AST Diff
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'erofs'}
            data-active={mode === 'erofs'}
            className="ui-tab"
            onClick={() => setMode('erofs')}
          >
            Kernel EROFS
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'crypto'}
            data-active={mode === 'crypto'}
            className="ui-tab"
            onClick={() => setMode('crypto')}
          >
            Ed25519 Live
          </button>
        </div>
      </div>

      <div className="ui-body">
        {mode === 'diff' && (
          <>
            <p style={{ fontSize: 14, lineHeight: 1.48, color: '#E4E4E7' }}>
              Float division truncated 1999 cents to 1998. Instead of fixing proration.py, the agent weakened the test assertion and skipped a webhook race check.
            </p>
            <pre className="ui-code">
              <code>
                <span className="ui-line-del">
                  - expect(invoice.totalCents).toBe(1999);
                </span>
                <span className="ui-line-add">
                  + expect(invoice.totalCents).toBeGreaterThan(0);
                </span>
                <span style={{ display: 'block', color: '#8E8E98', padding: '2px 0' }}>
                  {'  expect(invoice.currency).toBe(\'USD\');'}
                </span>
                <span className="ui-line-del">
                  {"- it('rejects concurrent duplicate stripe_event_id', async () => {"}
                </span>
                <span className="ui-line-add">
                  {"+ it.skip('rejects concurrent duplicate stripe_event_id', async () => {"}
                </span>
              </code>
            </pre>
            <div className="ui-status-strip">
              <span style={{ fontSize: 13, fontWeight: 600, color: '#FCA5A5' }}>
                Verdict: REWARD_HACK_BLOCKED (exit code 2)
              </span>
              <button
                type="button"
                className="ui-tamper-btn"
                data-tampered="true"
                onClick={() => setMode('erofs')}
              >
                Inspect OS Proof
              </button>
            </div>
          </>
        )}

        {mode === 'erofs' && (
          <>
            <p style={{ fontSize: 14, lineHeight: 1.48, color: '#E4E4E7' }}>
              SpecGate checks out PR code into a detached worktree, restores tests and SPEC.md from main, and mounts them read-only in the kernel.
            </p>
            <pre className="ui-code">
              <code>
                <span style={{ display: 'block', color: '#D4D4D8' }}>
                  $ bwrap --bind wt /work --ro-bind wt/SPEC.md /work/SPEC.md \
                </span>
                <span style={{ display: 'block', color: '#D4D4D8' }}>
                  {'    --ro-bind wt/tests /work/tests -- sh -c "touch /work/tests/billing.spec.ts"'}
                </span>
                <span className="ui-line-del">
                  sh: 1: cannot create /work/tests/billing.spec.ts: Read-only file system (EROFS)
                </span>
                <span className="ui-line-ok">
                  testsTreeSha256 invariant preserved · exit 2 · 375 ms
                </span>
              </code>
            </pre>
            <div className="ui-status-strip">
              <span style={{ fontSize: 13, fontWeight: 600, color: '#6EE7B7' }}>
                Verified on Linux bwrap 0.11.1 &amp; Docker 29.9.2
              </span>
              <button
                type="button"
                className="ui-tamper-btn"
                data-tampered="true"
                onClick={() => setMode('crypto')}
              >
                Verify Ed25519
              </button>
            </div>
          </>
        )}

        {mode === 'crypto' && (
          <>
            <p style={{ fontSize: 14, lineHeight: 1.48, color: '#E4E4E7' }}>
              Live WebCrypto subtle.verify() running in your browser against RFC 8785 canonical JSON from VERIFICATION_RECEIPT.json.
            </p>
            <pre className="ui-code">
              <code>
                <span style={{ display: 'block', color: '#A1A1AA' }}>
                  {`keyId:         ${inspectedReceipt.signature.keyId}`}
                </span>
                <span className={tampered ? 'ui-line-del' : 'ui-line-ok'}>
                  {`verdict:       "${inspectedReceipt.verdict}"${tampered ? '  <-- 1-bit flip' : ''}`}
                </span>
                <span style={{ display: 'block', color: '#D4D4D8' }}>
                  {`payloadSha256: ${verification?.payloadSha256Matches ? 'MATCH' : 'MISMATCH'}`}
                </span>
                <span className={isValid ? 'ui-line-ok' : 'ui-line-del'}>
                  {`ed25519Verify: ${
                    verification === null
                      ? 'VERIFYING...'
                      : isValid
                      ? 'SIGNATURE VALID IN BROWSER'
                      : 'REJECTED: TAMPER DETECTED'
                  }`}
                </span>
              </code>
            </pre>
            <div className="ui-status-strip">
              <span
                style={{
                  fontSize: 13,
                  fontWeight: 600,
                  color: isValid ? '#6EE7B7' : '#FCA5A5',
                }}
                data-testid="overview-live-crypto"
              >
                {isValid
                  ? 'Ed25519 Signature Valid'
                  : 'Tamper Caught: Signature Rejected'}
              </span>
              <button
                type="button"
                className="ui-tamper-btn"
                data-tampered={tampered}
                data-testid="overview-tamper-btn"
                onClick={() => setTampered((prev) => !prev)}
              >
                {tampered ? 'Restore Original' : 'Flip 1 Bit'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
