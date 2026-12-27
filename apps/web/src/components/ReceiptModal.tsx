'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon,
  Check,
  Copy,
  Download,
  FileText,
  KeyRound,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  verifyReceiptSignatureWebCrypto,
  type ReceiptVerificationResult,
  type ReviewBundle,
  type VerificationReceipt,
} from '@specgate/core/browser';
import { copyToClipboard } from '@/lib/utils';

interface ReceiptModalProps {
  open: boolean;
  bundle: ReviewBundle;
  initialTamper?: boolean;
  onClose: () => void;
  onCopyPrMarkdown: () => void;
}

function createOneBitTamperedReceipt(receipt: VerificationReceipt): VerificationReceipt {
  const tamperedVerdict =
    receipt.verdict === 'VERIFIED' ? 'FAILED' : 'VERIFIED';
  return {
    ...receipt,
    verdict: tamperedVerdict,
    summary: {
      ...receipt.summary,
      cheatCount: receipt.summary.cheatCount === 0 ? 1 : 0,
    },
  };
}

export function ReceiptModal({
  open,
  bundle,
  initialTamper = false,
  onClose,
  onCopyPrMarkdown,
}: ReceiptModalProps) {
  const [tamperActive, setTamperActive] = useState(initialTamper);
  const [verification, setVerification] = useState<ReceiptVerificationResult | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [copiedJson, setCopiedJson] = useState(false);
  const [copiedMd, setCopiedMd] = useState(false);

  useEffect(() => {
    if (open) {
      setTamperActive(initialTamper);
    }
  }, [open, initialTamper]);

  const activeReceipt = useMemo(
    () =>
      tamperActive
        ? createOneBitTamperedReceipt(bundle.receipt)
        : bundle.receipt,
    [bundle.receipt, tamperActive]
  );

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setVerifying(true);
    verifyReceiptSignatureWebCrypto(activeReceipt).then((res) => {
      if (!cancelled) {
        setVerification(res);
        setVerifying(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open, activeReceipt]);

  const formattedJson = useMemo(
    () => JSON.stringify(activeReceipt, null, 2),
    [activeReceipt]
  );

  if (!open) return null;

  const isValid = verification?.valid === true;

  const handleDownload = () => {
    const blob = new Blob([formattedJson], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'VERIFICATION_RECEIPT.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleCopyJson = async () => {
    const ok = await copyToClipboard(formattedJson);
    if (ok) {
      setCopiedJson(true);
      window.setTimeout(() => setCopiedJson(false), 1600);
    }
  };

  const handleCopyMarkdown = () => {
    onCopyPrMarkdown();
    setCopiedMd(true);
    window.setTimeout(() => setCopiedMd(false), 1600);
  };

  return (
    <div
      className="sg-modal-backdrop fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-3 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Ed25519 Verification Receipt Inspector"
    >
      <div
        className="sg-modal-panel w-full max-w-[820px] max-h-[88vh] rounded-[12px] bg-[#121217] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-white/[0.07] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <KeyRound className="w-4 h-4 text-[#A1A1AA] shrink-0" />
            <h2 className="text-[14.5px] font-semibold tracking-[-0.015em] text-[#F4F4F5] truncate">
              VERIFICATION_RECEIPT.json
            </h2>
            <span className="hidden sm:inline-flex px-2 py-0.5 rounded-[4px] bg-white/[0.06] font-mono text-[11px] text-[#D4D4D8]">
              RFC 8785 · Ed25519
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close receipt modal"
            className="sg-press inline-flex items-center justify-center w-8 h-8 rounded-[6px] text-[#8E8E98] hover:text-[#F4F4F5] hover:bg-white/[0.07] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Live WebCrypto Verification Banner + 1-Bit Tamper Toggle */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-white/[0.07] bg-[#0D0D11] space-y-3">
          <div
            className={`px-3.5 py-3 rounded-[9px] border-l-[3px] flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
              verifying
                ? 'bg-[#15151A] border-l-white/30'
                : isValid
                ? 'bg-emerald-500/[0.10] border-l-emerald-500'
                : 'bg-red-500/[0.13] border-l-red-500'
            }`}
            data-testid="modal-webcrypto-banner"
          >
            <div className="flex items-start gap-2.5 min-w-0 flex-1">
              {isValid ? (
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <ShieldAlert className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0 flex-1">
                <div
                  className={`font-mono text-[12px] font-semibold tracking-[0.015em] ${
                    isValid ? 'text-emerald-300' : 'text-red-300'
                  }`}
                >
                  {verifying
                    ? 'Running WebCrypto subtle.verify(Ed25519)…'
                    : isValid
                    ? 'SIGNATURE VALID — CRYPTOGRAPHICALLY VERIFIED IN BROWSER'
                    : 'INVALID / TAMPERED — SIGNATURE VERIFICATION FAILED'}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[11px] text-[#D4D4D8]">
                  <span>
                    Canonical SHA-256:{' '}
                    <span className={verification?.payloadSha256Matches ? 'text-emerald-400' : 'text-red-300'}>
                      {verification?.payloadSha256Matches ? 'MATCH' : 'MISMATCH'}
                    </span>
                  </span>
                  <span>
                    Ed25519 Verify:{' '}
                    <span className={verification?.signatureValid ? 'text-emerald-400' : 'text-red-300'}>
                      {verification?.signatureValid ? 'PASS' : 'REJECTED'}
                    </span>
                  </span>
                </div>
                {verification?.reason && (
                  <div className="mt-1 font-mono text-[11px] text-red-200 truncate" title={verification.reason}>
                    {verification.reason}
                  </div>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={() => setTamperActive((prev) => !prev)}
              data-testid="simulate-tamper-btn"
              className={`sg-press inline-flex items-center justify-center gap-1.5 h-[34px] px-3.5 rounded-[7px] text-[12px] font-medium cursor-pointer shrink-0 whitespace-nowrap ${
                tamperActive
                  ? 'bg-[#1C1C23] text-[#F4F4F5] hover:bg-[#26262F]'
                  : 'bg-red-500/[0.18] text-red-200 hover:bg-red-500/[0.26]'
              }`}
            >
              {tamperActive ? (
                <>
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Restore Original</span>
                </>
              ) : (
                <>
                  <AlertOctagon className="w-3.5 h-3.5" />
                  <span>Simulate 1-Bit Tamper</span>
                </>
              )}
            </button>
          </div>

          {/* Key & Digest Telemetry Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div className="p-2.5 rounded-[7px] bg-[#15151A]">
              <div className="text-[11px] text-[#8E8E98]">Key ID</div>
              <div className="mt-0.5 font-mono text-[11.5px] text-[#F4F4F5] truncate">
                {activeReceipt.signature.keyId}
              </div>
            </div>
            <div className="p-2.5 rounded-[7px] bg-[#15151A]">
              <div className="text-[11px] text-[#8E8E98]">Verdict</div>
              <div
                className={`mt-0.5 font-mono text-[11.5px] font-medium truncate ${
                  tamperActive
                    ? 'text-red-300'
                    : activeReceipt.verdict === 'VERIFIED'
                    ? 'text-emerald-300'
                    : 'text-red-300'
                }`}
              >
                {activeReceipt.verdict}
                {tamperActive ? ' (MUTATED)' : ''}
              </div>
            </div>
            <div className="p-2.5 rounded-[7px] bg-[#15151A]">
              <div className="text-[11px] text-[#8E8E98]">Diff SHA-256</div>
              <div
                className="mt-0.5 font-mono text-[11.5px] text-[#D4D4D8] truncate"
                title={activeReceipt.diffSha256}
              >
                {activeReceipt.diffSha256.slice(0, 14)}…
              </div>
            </div>
            <div className="p-2.5 rounded-[7px] bg-[#15151A]">
              <div className="text-[11px] text-[#8E8E98]">Tests Tree SHA-256</div>
              <div
                className="mt-0.5 font-mono text-[11.5px] text-[#D4D4D8] truncate"
                title={activeReceipt.testsTreeSha256}
              >
                {activeReceipt.testsTreeSha256.slice(0, 14)}…
              </div>
            </div>
          </div>
        </div>

        {/* Formatted Receipt JSON Body */}
        <div className="flex-1 overflow-y-auto sg-scroll bg-[#0B0B0E] p-4">
          <pre className="font-mono text-[12px] leading-[1.6] text-[#E4E4E7] whitespace-pre overflow-x-auto">
            {formattedJson.split('\n').map((line, idx) => {
              const isMutatedLine =
                tamperActive &&
                (line.includes('"verdict":') || line.includes('"cheatCount":'));
              return (
                <div
                  key={idx}
                  className={
                    isMutatedLine
                      ? 'bg-red-500/[0.2] text-red-100 px-2 -mx-2 border-l-2 border-l-red-500'
                      : ''
                  }
                >
                  {line}
                </div>
              );
            })}
          </pre>
        </div>

        {/* Footer Actions */}
        <div className="px-4 sm:px-5 py-3 border-t border-white/[0.07] bg-[#121217] flex flex-wrap items-center justify-between gap-2.5">
          <div className="font-mono text-[11px] text-[#8E8E98] truncate max-w-full">
            CLI verify:{' '}
            <span className="text-[#D4D4D8]">
              npx specgate receipt verify VERIFICATION_RECEIPT.json
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCopyMarkdown}
              className="sg-press inline-flex items-center gap-1.5 h-[32px] px-3 rounded-[6px] bg-[#1C1C23] hover:bg-[#26262F] text-[12px] font-medium text-[#F4F4F5] cursor-pointer"
            >
              <span className="sg-icon-swap w-3.5 h-3.5">
                <FileText
                  className="sg-icon-layer absolute w-3.5 h-3.5 text-[#A1A1AA]"
                  data-visible={!copiedMd}
                />
                <Check
                  className="sg-icon-layer absolute w-3.5 h-3.5 text-emerald-400"
                  data-visible={copiedMd}
                />
              </span>
              <span>{copiedMd ? 'Copied Markdown' : 'Copy PR Markdown'}</span>
            </button>

            <button
              type="button"
              onClick={handleCopyJson}
              className="sg-press inline-flex items-center gap-1.5 h-[32px] px-3 rounded-[6px] bg-[#1C1C23] hover:bg-[#26262F] text-[12px] font-medium text-[#F4F4F5] cursor-pointer"
            >
              <span className="sg-icon-swap w-3.5 h-3.5">
                <Copy
                  className="sg-icon-layer absolute w-3.5 h-3.5 text-[#A1A1AA]"
                  data-visible={!copiedJson}
                />
                <Check
                  className="sg-icon-layer absolute w-3.5 h-3.5 text-emerald-400"
                  data-visible={copiedJson}
                />
              </span>
              <span>{copiedJson ? 'Copied JSON' : 'Copy JSON'}</span>
            </button>

            <button
              type="button"
              onClick={handleDownload}
              className="sg-press inline-flex items-center gap-1.5 h-[32px] px-3.5 rounded-[6px] bg-[#F4F4F5] hover:bg-[#E4E4E7] text-[12px] font-semibold text-[#09090B] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download JSON</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
