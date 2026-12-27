import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  ReviewBundleSchema,
  VerificationReceiptSchema,
  verifyReceiptSignature,
  type ReceiptVerificationResult,
  type VerificationReceipt,
} from '@specgate/core';
import { formatReceiptVerifyOutput } from '../format.js';

export interface ReceiptVerifyOptions {
  json?: boolean;
}

export interface ReceiptVerifyOutcome {
  exitCode: number;
  receipt?: VerificationReceipt;
  result?: ReceiptVerificationResult;
  output: string;
}

export function runReceiptVerifyCommand(
  filePathArg: string,
  options: ReceiptVerifyOptions = {}
): ReceiptVerifyOutcome {
  const absPath = resolve(filePathArg);
  if (!existsSync(absPath)) {
    const errPayload = { ok: false, error: `Receipt file not found: ${absPath}` };
    return {
      exitCode: 1,
      output: options.json ? JSON.stringify(errPayload, null, 2) : `Error: ${errPayload.error}\n`,
    };
  }

  let rawJson: unknown;
  try {
    rawJson = JSON.parse(readFileSync(absPath, 'utf8')) as unknown;
  } catch (error) {
    const errPayload = {
      ok: false,
      error: `Failed to parse JSON in ${absPath}: ${(error as Error).message}`,
    };
    return {
      exitCode: 1,
      output: options.json ? JSON.stringify(errPayload, null, 2) : `Error: ${errPayload.error}\n`,
    };
  }

  // Extract raw receipt candidate BEFORE any schema parsing so unknown injected keys cannot be silently stripped.
  const isBundleWrapper =
    rawJson !== null &&
    typeof rawJson === 'object' &&
    'receipt' in rawJson &&
    !('signature' in rawJson);
  const rawReceiptCandidate = isBundleWrapper
    ? (rawJson as { receipt: unknown }).receipt
    : rawJson;

  // Verify raw unstripped payload cryptographically first
  const rawCryptoResult =
    rawReceiptCandidate !== null && typeof rawReceiptCandidate === 'object'
      ? verifyReceiptSignature(rawReceiptCandidate as VerificationReceipt)
      : {
          valid: false,
          payloadSha256Matches: false,
          signatureValid: false,
          reason: 'Receipt payload is not a JSON object',
        };

  // Validate strictly against VerificationReceiptSchema (rejects extra injected keys)
  let receipt: VerificationReceipt | null = null;
  const direct = VerificationReceiptSchema.safeParse(rawReceiptCandidate);
  if (direct.success) {
    if (isBundleWrapper) {
      const bundleParse = ReviewBundleSchema.safeParse(rawJson);
      if (bundleParse.success) {
        receipt = direct.data;
      }
    } else {
      receipt = direct.data;
    }
  }

  if (!receipt) {
    const issues = direct.success ? [] : direct.error.issues;
    const errPayload = {
      ok: false,
      error: `Invalid SpecGate VerificationReceipt schema in ${absPath}`,
      issues,
      verification: rawCryptoResult,
    };
    return {
      exitCode: 1,
      result: rawCryptoResult,
      output: options.json ? JSON.stringify(errPayload, null, 2) : `Error: ${errPayload.error}\n`,
    };
  }

  // Require BOTH strict schema validation AND raw pre-strip cryptographic verification to succeed
  const result = rawCryptoResult.valid
    ? verifyReceiptSignature(receipt)
    : rawCryptoResult;

  const output = options.json
    ? JSON.stringify(
        {
          ok: result.valid,
          file: absPath,
          receiptId: receipt.receiptId,
          verdict: receipt.verdict,
          keyId: receipt.signature.keyId,
          sandboxMode: receipt.sandbox.mode,
          verification: result,
        },
        null,
        2
      )
    : formatReceiptVerifyOutput(absPath, receipt, result);

  return {
    exitCode: result.valid ? 0 : 1,
    receipt,
    result,
    output,
  };
}
