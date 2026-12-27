import { canonicalizeJson } from './canonical.js';
import type { VerificationReceipt } from './schema.js';

export interface ReceiptVerificationResult {
  valid: boolean;
  payloadSha256Matches: boolean;
  signatureValid: boolean;
  reason?: string;
}

// RFC 8410 fixed 12-byte ASN.1 SPKI DER prefix for Ed25519 public keys
export const ED25519_SPKI_PREFIX_BYTES = new Uint8Array([
  0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00,
]);

const ALLOWED_SIGNATURE_KEYS = new Set([
  'algorithm',
  'keyId',
  'publicKeyPem',
  'publicKeyRawBase64',
  'payloadSha256',
  'signatureBase64',
]);

const textEncoder = new TextEncoder();

function toStrictUint8Array(input: string | Uint8Array): Uint8Array<ArrayBuffer> {
  if (typeof input === 'string') {
    const encoded = textEncoder.encode(input);
    const out = new Uint8Array(new ArrayBuffer(encoded.byteLength));
    out.set(encoded);
    return out;
  }
  const out = new Uint8Array(new ArrayBuffer(input.byteLength));
  out.set(input);
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += (bytes[i] ?? 0).toString(16).padStart(2, '0');
  }
  return hex;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return globalThis.btoa(binary);
}

function base64ToStrictBytes(base64: string): Uint8Array<ArrayBuffer> {
  const normalized = base64.replace(/\s+/g, '');
  if (
    normalized.length === 0 ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(normalized) ||
    normalized.length % 4 !== 0
  ) {
    throw new Error('Invalid base64 encoding');
  }
  const binary = globalThis.atob(normalized);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  // Enforce canonical base64 round-trip (rejects non-zero trailing padding bits)
  if (bytesToBase64(out) !== normalized) {
    throw new Error('Non-canonical base64 encoding');
  }
  return out;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  let diff = 0;
  for (let i = 0; i < a.byteLength; i++) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

/**
 * Strictly parses an Ed25519 SPKI PEM public key in pure JS (browser & Node)
 * and extracts its 32-byte raw Ed25519 public key.
 */
export function parseEd25519SpkiPem(pem: string): Uint8Array<ArrayBuffer> {
  if (typeof pem !== 'string') {
    throw new Error('publicKeyPem must be a string');
  }
  const match = pem.match(
    /^-----BEGIN PUBLIC KEY-----\r?\n([A-Za-z0-9+/=\r\n]+?)\r?\n-----END PUBLIC KEY-----\s*$/
  );
  if (!match?.[1]) {
    throw new Error('Malformed SPKI PEM header/footer');
  }

  const spkiDer = base64ToStrictBytes(match[1]);
  if (spkiDer.byteLength !== ED25519_SPKI_PREFIX_BYTES.byteLength + 32) {
    throw new Error(
      `Invalid Ed25519 SPKI DER length: expected 44 bytes, got ${spkiDer.byteLength}`
    );
  }

  const prefix = spkiDer.subarray(0, ED25519_SPKI_PREFIX_BYTES.byteLength);
  if (!bytesEqual(prefix, ED25519_SPKI_PREFIX_BYTES)) {
    throw new Error('Invalid Ed25519 SPKI ASN.1 prefix');
  }

  const raw = new Uint8Array(new ArrayBuffer(32));
  raw.set(spkiDer.subarray(ED25519_SPKI_PREFIX_BYTES.byteLength));
  return raw;
}

export async function sha256HexWebCrypto(input: string | Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('WebCrypto subtle API is not available in this runtime');
  }
  const data = toStrictUint8Array(input);
  const digest = await subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

export async function deriveEd25519KeyIdWebCrypto(
  rawPublicKey: Uint8Array
): Promise<string> {
  const hex = await sha256HexWebCrypto(rawPublicKey);
  return `sgk_${hex.slice(0, 16)}`;
}

/**
 * Verifies a SpecGate VerificationReceipt using standard WebCrypto (browser & Node 22+).
 * Requires zero Node-specific modules so apps/web can verify Ed25519 receipts client-side.
 * Enforces full signature-block integrity: canonical SHA-256, PEM <-> raw key equality,
 * keyId derivation check, and strict signature-field set validation.
 */
export async function verifyReceiptSignatureWebCrypto(
  receipt: VerificationReceipt
): Promise<ReceiptVerificationResult> {
  if (!receipt || typeof receipt !== 'object' || !receipt.signature || typeof receipt.signature !== 'object') {
    return {
      valid: false,
      payloadSha256Matches: false,
      signatureValid: false,
      reason: 'Missing receipt signature block',
    };
  }

  const sigKeys = Object.keys(receipt.signature);
  if (
    sigKeys.length !== ALLOWED_SIGNATURE_KEYS.size ||
    sigKeys.some((k) => !ALLOWED_SIGNATURE_KEYS.has(k))
  ) {
    return {
      valid: false,
      payloadSha256Matches: false,
      signatureValid: false,
      reason: 'Unexpected or missing keys in receipt signature block',
    };
  }

  if (receipt.signature.algorithm !== 'Ed25519') {
    return {
      valid: false,
      payloadSha256Matches: false,
      signatureValid: false,
      reason: `Unsupported signature algorithm: ${String(receipt.signature.algorithm)}`,
    };
  }

  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    return {
      valid: false,
      payloadSha256Matches: false,
      signatureValid: false,
      reason: 'WebCrypto subtle API is unavailable in this environment',
    };
  }

  const unsigned: Record<string, unknown> = { ...receipt };
  delete unsigned.signature;

  let payloadBytes: Uint8Array<ArrayBuffer>;
  try {
    const canonical = canonicalizeJson(unsigned);
    payloadBytes = toStrictUint8Array(canonical);
  } catch (error) {
    return {
      valid: false,
      payloadSha256Matches: false,
      signatureValid: false,
      reason: `Failed to canonicalize receipt payload: ${(error as Error).message}`,
    };
  }

  const computedSha256 = await sha256HexWebCrypto(payloadBytes);
  const payloadSha256Matches = computedSha256 === receipt.signature.payloadSha256;

  let rawPublicKey: Uint8Array<ArrayBuffer>;
  let pemPublicKey: Uint8Array<ArrayBuffer>;
  let signatureBytes: Uint8Array<ArrayBuffer>;
  try {
    rawPublicKey = base64ToStrictBytes(receipt.signature.publicKeyRawBase64);
    pemPublicKey = parseEd25519SpkiPem(receipt.signature.publicKeyPem);
    signatureBytes = base64ToStrictBytes(receipt.signature.signatureBase64);
  } catch (error) {
    return {
      valid: false,
      payloadSha256Matches,
      signatureValid: false,
      reason: `Malformed public key or signature encoding: ${(error as Error).message}`,
    };
  }

  if (rawPublicKey.byteLength !== 32) {
    return {
      valid: false,
      payloadSha256Matches,
      signatureValid: false,
      reason: `Invalid raw Ed25519 public key length: expected 32 bytes, got ${rawPublicKey.byteLength}`,
    };
  }

  if (!bytesEqual(rawPublicKey, pemPublicKey)) {
    return {
      valid: false,
      payloadSha256Matches,
      signatureValid: false,
      reason: 'publicKeyPem does not match publicKeyRawBase64',
    };
  }

  const expectedKeyId = await deriveEd25519KeyIdWebCrypto(rawPublicKey);
  if (receipt.signature.keyId !== expectedKeyId) {
    return {
      valid: false,
      payloadSha256Matches,
      signatureValid: false,
      reason: `signature.keyId mismatch: expected ${expectedKeyId}, got ${String(receipt.signature.keyId)}`,
    };
  }

  if (signatureBytes.byteLength !== 64) {
    return {
      valid: false,
      payloadSha256Matches,
      signatureValid: false,
      reason: `Invalid Ed25519 signature length: expected 64 bytes, got ${signatureBytes.byteLength}`,
    };
  }

  let signatureValid = false;
  try {
    const cryptoKey = await subtle.importKey(
      'raw',
      rawPublicKey,
      { name: 'Ed25519' },
      false,
      ['verify']
    );
    signatureValid = await subtle.verify('Ed25519', cryptoKey, signatureBytes, payloadBytes);
  } catch (error) {
    return {
      valid: false,
      payloadSha256Matches,
      signatureValid: false,
      reason: `WebCrypto Ed25519 verification error: ${(error as Error).message}`,
    };
  }

  const valid = payloadSha256Matches && signatureValid;
  if (!valid) {
    const reasons: string[] = [];
    if (!payloadSha256Matches) {
      reasons.push('payloadSha256 mismatch (receipt payload was modified)');
    }
    if (!signatureValid) {
      reasons.push('Ed25519 cryptographic signature verification failed');
    }
    return {
      valid: false,
      payloadSha256Matches,
      signatureValid,
      reason: reasons.join('; '),
    };
  }

  return {
    valid: true,
    payloadSha256Matches: true,
    signatureValid: true,
  };
}
