import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign as cryptoSign,
  verify as cryptoVerify,
  type KeyObject,
} from 'node:crypto';
import { canonicalizeJson } from './canonical.js';
import { renderPrMarkdownSummary } from './markdown.js';
import {
  UnsignedVerificationReceiptSchema,
  VerificationReceiptSchema,
  type UnsignedVerificationReceipt,
  type VerificationReceipt,
} from './schema.js';
import {
  parseEd25519SpkiPem,
  verifyReceiptSignatureWebCrypto,
  type ReceiptVerificationResult,
} from './webcrypto.js';

export { canonicalizeJson, renderPrMarkdownSummary, verifyReceiptSignatureWebCrypto };
export type { ReceiptVerificationResult };

// Fixed ASN.1 DER prefixes for Ed25519 keys (RFC 8410)
const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

const ALLOWED_SIGNATURE_KEYS = new Set([
  'algorithm',
  'keyId',
  'publicKeyPem',
  'publicKeyRawBase64',
  'payloadSha256',
  'signatureBase64',
]);

export interface Ed25519KeyPair {
  publicKeyPem: string;
  privateKeyPem: string;
  publicKeyRawBase64: string;
  keyId: string;
}

export interface SignReceiptOptions {
  keyId?: string;
}

export function sha256Hex(input: string | Uint8Array): string {
  return createHash('sha256').update(input).digest('hex');
}

function extractRawPublicKeyBytes(publicKey: KeyObject): Buffer {
  if (publicKey.asymmetricKeyType !== 'ed25519') {
    throw new Error(
      `Expected Ed25519 public key, received ${String(publicKey.asymmetricKeyType)}`
    );
  }
  const spkiDer = publicKey.export({ format: 'der', type: 'spki' });
  if (
    spkiDer.length !== ED25519_SPKI_PREFIX.length + 32 ||
    !spkiDer.subarray(0, ED25519_SPKI_PREFIX.length).equals(ED25519_SPKI_PREFIX)
  ) {
    throw new Error('Unexpected Ed25519 SPKI DER encoding');
  }
  return spkiDer.subarray(ED25519_SPKI_PREFIX.length);
}

export function deriveEd25519KeyId(rawPublicKey: Uint8Array): string {
  return `sgk_${sha256Hex(rawPublicKey).slice(0, 16)}`;
}

/**
 * Generates an Ed25519 keypair using Node's built-in `node:crypto`.
 * Pass an optional 32-byte `seed` for deterministic reproducible keys (e.g. demo fixtures & tests).
 */
export function generateEd25519KeyPair(seed?: Uint8Array): Ed25519KeyPair {
  let publicKey: KeyObject;
  let privateKey: KeyObject;

  if (seed !== undefined) {
    if (seed.byteLength !== 32) {
      throw new RangeError(
        `Ed25519 seed must be exactly 32 bytes, received ${seed.byteLength}`
      );
    }
    const pkcs8Der = Buffer.concat([ED25519_PKCS8_PREFIX, Buffer.from(seed)]);
    privateKey = createPrivateKey({
      key: pkcs8Der,
      format: 'der',
      type: 'pkcs8',
    });
    publicKey = createPublicKey(privateKey);
  } else {
    const generated = generateKeyPairSync('ed25519');
    publicKey = generated.publicKey;
    privateKey = generated.privateKey;
  }

  const publicKeyPem = publicKey.export({ format: 'pem', type: 'spki' }).toString();
  const privateKeyPem = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
  const rawPublicKey = extractRawPublicKeyBytes(publicKey);

  return {
    publicKeyPem,
    privateKeyPem,
    publicKeyRawBase64: rawPublicKey.toString('base64'),
    keyId: deriveEd25519KeyId(rawPublicKey),
  };
}

export function signReceipt(
  unsignedPayload: UnsignedVerificationReceipt,
  privateKeyPem: string,
  publicKeyPem?: string,
  options?: SignReceiptOptions
): VerificationReceipt {
  const validatedUnsigned = UnsignedVerificationReceiptSchema.parse(unsignedPayload);
  const privateKey = createPrivateKey(privateKeyPem);
  if (privateKey.asymmetricKeyType !== 'ed25519') {
    throw new Error(
      `Expected Ed25519 private key, received ${String(privateKey.asymmetricKeyType)}`
    );
  }

  const derivedPublicKey = createPublicKey(privateKey);
  const derivedRaw = extractRawPublicKeyBytes(derivedPublicKey);
  const expectedKeyId = deriveEd25519KeyId(derivedRaw);

  if (options?.keyId !== undefined && options.keyId !== expectedKeyId) {
    throw new Error(
      `Provided keyId "${options.keyId}" does not match derived keyId "${expectedKeyId}"`
    );
  }

  let effectivePublicKeyPem = derivedPublicKey
    .export({ format: 'pem', type: 'spki' })
    .toString();

  if (publicKeyPem !== undefined) {
    const providedPublicKey = createPublicKey(publicKeyPem);
    const providedRaw = extractRawPublicKeyBytes(providedPublicKey);
    if (!derivedRaw.equals(providedRaw)) {
      throw new Error('Provided publicKeyPem does not match privateKeyPem');
    }
    effectivePublicKeyPem = publicKeyPem;
  }

  const canonicalPayload = canonicalizeJson(validatedUnsigned);
  const payloadBytes = Buffer.from(canonicalPayload, 'utf8');
  const payloadSha256 = sha256Hex(payloadBytes);
  const signatureBytes = cryptoSign(null, payloadBytes, privateKey);

  return VerificationReceiptSchema.parse({
    ...validatedUnsigned,
    signature: {
      algorithm: 'Ed25519',
      keyId: expectedKeyId,
      publicKeyPem: effectivePublicKeyPem,
      publicKeyRawBase64: derivedRaw.toString('base64'),
      payloadSha256,
      signatureBase64: signatureBytes.toString('base64'),
    },
  });
}

export function verifyReceiptSignature(
  receipt: VerificationReceipt
): ReceiptVerificationResult {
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

  const unsigned: Record<string, unknown> = { ...receipt };
  delete unsigned.signature;

  let payloadBytes: Buffer;
  try {
    payloadBytes = Buffer.from(canonicalizeJson(unsigned), 'utf8');
  } catch (error) {
    return {
      valid: false,
      payloadSha256Matches: false,
      signatureValid: false,
      reason: `Failed to canonicalize receipt payload: ${(error as Error).message}`,
    };
  }

  const computedSha256 = sha256Hex(payloadBytes);
  const payloadSha256Matches = computedSha256 === receipt.signature.payloadSha256;

  let publicKey: KeyObject;
  let pemRawBytes: Buffer;
  try {
    const strictPemRaw = parseEd25519SpkiPem(receipt.signature.publicKeyPem);
    publicKey = createPublicKey(receipt.signature.publicKeyPem);
    pemRawBytes = extractRawPublicKeyBytes(publicKey);
    if (!pemRawBytes.equals(Buffer.from(strictPemRaw))) {
      throw new Error('SPKI PEM raw bytes mismatch');
    }
  } catch (error) {
    return {
      valid: false,
      payloadSha256Matches,
      signatureValid: false,
      reason: `Invalid Ed25519 publicKeyPem: ${(error as Error).message}`,
    };
  }

  const normalizedRawB64 = receipt.signature.publicKeyRawBase64.replace(/\s+/g, '');
  const rawFromField = Buffer.from(normalizedRawB64, 'base64');
  if (
    rawFromField.length !== 32 ||
    rawFromField.toString('base64') !== normalizedRawB64 ||
    !pemRawBytes.equals(rawFromField)
  ) {
    return {
      valid: false,
      payloadSha256Matches,
      signatureValid: false,
      reason: 'publicKeyRawBase64 does not match publicKeyPem',
    };
  }

  const expectedKeyId = deriveEd25519KeyId(pemRawBytes);
  if (receipt.signature.keyId !== expectedKeyId) {
    return {
      valid: false,
      payloadSha256Matches,
      signatureValid: false,
      reason: `signature.keyId mismatch: expected ${expectedKeyId}, got ${String(receipt.signature.keyId)}`,
    };
  }

  const normalizedSigB64 = receipt.signature.signatureBase64.replace(/\s+/g, '');
  const signatureBytes = Buffer.from(normalizedSigB64, 'base64');
  if (
    signatureBytes.length !== 64 ||
    signatureBytes.toString('base64') !== normalizedSigB64
  ) {
    return {
      valid: false,
      payloadSha256Matches,
      signatureValid: false,
      reason: `Invalid Ed25519 signature encoding or length (${signatureBytes.length} bytes)`,
    };
  }

  let signatureValid = false;
  try {
    signatureValid = cryptoVerify(null, payloadBytes, publicKey, signatureBytes);
  } catch (error) {
    return {
      valid: false,
      payloadSha256Matches,
      signatureValid: false,
      reason: `Ed25519 signature verification failed: ${(error as Error).message}`,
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
