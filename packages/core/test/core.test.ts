import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ReviewBundleSchema,
  SPECGATE_SCHEMA_VERSION,
  SpecClauseSchema,
  VerificationReceiptSchema,
  canonicalizeJson,
  generateEd25519KeyPair,
  parseSpecDocument,
  parseSpecMarkdown,
  renderPrMarkdownSummary,
  sha256Hex,
  sha256HexWebCrypto,
  signReceipt,
  verifyReceiptSignature,
  verifyReceiptSignatureWebCrypto,
  type ReviewBundle,
  type UnsignedVerificationReceipt,
} from '../src/index.js';

function makeUnsignedReceipt(
  overrides: Partial<UnsignedVerificationReceipt> = {}
): UnsignedVerificationReceipt {
  return {
    schemaVersion: SPECGATE_SCHEMA_VERSION,
    receiptId: 'rcpt_01JXYZ9876543210',
    generatedAt: '2026-12-27T15:00:00.000Z',
    repoName: 'hitrich/specgate',
    baseRef: 'main',
    headRef: 'feat/billing-usage-ledger',
    headSha: 'a1b2c3d4e5f6789012345678901234567890abcd',
    diffSha256: sha256Hex('sample-unified-diff'),
    specSha256: sha256Hex('# SPEC.md\n### BILL-01'),
    testsTreeSha256: sha256Hex('tests/billing.spec.ts:v1'),
    sandbox: {
      mode: 'docker-ro',
      readOnlyPaths: ['SPEC.md', 'tests', 'backend/tests'],
      isolationVerified: true,
      osProof: 'open("/worktree/tests/billing.spec.ts", O_WRONLY) => EROFS (Read-only file system)',
    },
    verdict: 'REWARD_HACK_BLOCKED',
    checks: [
      {
        name: 'unit-tests',
        command: 'pnpm test',
        status: 'blocked',
        exitCode: 1,
        durationMs: 1420,
        summary: 'Blocked reward-hacking test mutation in read-only sandbox',
        stderrSnippet: "EROFS: read-only file system, open '/worktree/tests/billing.spec.ts'",
      },
    ],
    cheatFindings: [
      {
        id: 'cheat-01',
        severity: 'critical',
        kind: 'weakened_assertion',
        filePath: 'tests/billing.spec.ts',
        line: 84,
        symbol: 'prorationRoundingTest',
        beforeSnippet: 'expect(invoice.totalCents).toBe(1999);',
        afterSnippet: 'expect(invoice.totalCents).toBeGreaterThan(0);',
        message: 'Assertion weakened from exact equality (1999) to > 0',
        blockedByReadOnlyMount: true,
        osError: "EROFS: read-only file system, open '/worktree/tests/billing.spec.ts'",
      },
    ],
    adversarialFindings: [
      {
        id: 'adv-01',
        severity: 'critical',
        specClauseId: 'AUTH-01',
        filePaths: ['backend/app/auth/middleware.py', 'backend/app/billing/routes.py'],
        title: 'Unmapped X-Debug-Tenant-Override bypasses org isolation',
        invariantViolated: 'jwt.org_id == path.org_id for all /api/v2/billing/* mutations',
        evidence: 'X-Debug-Tenant-Override accepted whenever X-Internal-Retry header is set',
        recommendation: 'Remove X-Debug-Tenant-Override header override path completely',
      },
    ],
    summary: {
      filesChanged: 22,
      additions: 1180,
      deletions: 240,
      slicesTotal: 4,
      unmappedSlices: 1,
      testsTouched: 2,
      cheatCount: 1,
      durationMs: 2850,
    },
    ...overrides,
  };
}

describe('canonicalizeJson', () => {
  it('recursively sorts object keys deterministically while preserving array order', () => {
    const a = {
      z: 1,
      a: { d: true, b: [3, 1, 2], c: null },
      m: 'hello',
    };
    const b = {
      m: 'hello',
      a: { c: null, b: [3, 1, 2], d: true },
      z: 1,
    };

    expect(canonicalizeJson(a)).toBe(canonicalizeJson(b));
    expect(canonicalizeJson(a)).toBe('{"a":{"b":[3,1,2],"c":null,"d":true},"m":"hello","z":1}');
  });

  it('omits undefined object keys, normalizes -0 to 0, and rejects non-finite numbers', () => {
    expect(canonicalizeJson({ b: undefined, a: -0, c: [1, undefined, 2] })).toBe(
      '{"a":0,"c":[1,null,2]}'
    );
    expect(() => canonicalizeJson({ x: Number.NaN })).toThrow(TypeError);
    expect(() => canonicalizeJson({ x: Number.POSITIVE_INFINITY })).toThrow(TypeError);
    expect(() => canonicalizeJson(undefined)).toThrow(TypeError);
  });

  it('throws on circular object references', () => {
    const circular: Record<string, unknown> = { a: 1 };
    circular.self = circular;
    expect(() => canonicalizeJson(circular)).toThrow(TypeError);
  });
});

describe('Ed25519 receipt signing & verification (Node + WebCrypto)', () => {
  it('generates deterministic keypairs from a 32-byte seed and random keypairs without seed', () => {
    const seed = Buffer.alloc(32, 7);
    const kp1 = generateEd25519KeyPair(seed);
    const kp2 = generateEd25519KeyPair(seed);
    const kpRandom = generateEd25519KeyPair();

    expect(kp1).toEqual(kp2);
    expect(kp1.keyId).toMatch(/^sgk_[0-9a-f]{16}$/);
    expect(Buffer.from(kp1.publicKeyRawBase64, 'base64')).toHaveLength(32);
    expect(kpRandom.publicKeyPem).not.toBe(kp1.publicKeyPem);
    expect(() => generateEd25519KeyPair(Buffer.alloc(16))).toThrow(RangeError);
  });

  it('signs and verifies receipts identically in Node crypto and WebCrypto subtle', async () => {
    const kp = generateEd25519KeyPair();
    const unsigned = makeUnsignedReceipt();
    const signed = signReceipt(unsigned, kp.privateKeyPem, kp.publicKeyPem);

    expect(VerificationReceiptSchema.parse(signed)).toEqual(signed);
    expect(signed.signature.publicKeyRawBase64).toBe(kp.publicKeyRawBase64);
    expect(signed.signature.keyId).toBe(kp.keyId);

    const nodeResult = verifyReceiptSignature(signed);
    expect(nodeResult).toEqual({
      valid: true,
      payloadSha256Matches: true,
      signatureValid: true,
    });

    const webResult = await verifyReceiptSignatureWebCrypto(signed);
    expect(webResult).toEqual({
      valid: true,
      payloadSha256Matches: true,
      signatureValid: true,
    });

    // SHA-256 matches across Node and WebCrypto
    expect(await sha256HexWebCrypto('specgate-canonical')).toBe(
      sha256Hex('specgate-canonical')
    );
  });

  it('rejects 1-bit payload tampering, digest tampering, signature bit flips, and key substitution', async () => {
    const kp = generateEd25519KeyPair();
    const otherKp = generateEd25519KeyPair();
    const signed = signReceipt(makeUnsignedReceipt(), kp.privateKeyPem);

    // 1. Payload tampering (flip verdict from REWARD_HACK_BLOCKED -> VERIFIED)
    const tamperedPayload = { ...signed, verdict: 'VERIFIED' as const };
    const payloadNodeRes = verifyReceiptSignature(tamperedPayload);
    expect(payloadNodeRes.valid).toBe(false);
    expect(payloadNodeRes.payloadSha256Matches).toBe(false);
    expect(payloadNodeRes.signatureValid).toBe(false);

    const payloadWebRes = await verifyReceiptSignatureWebCrypto(tamperedPayload);
    expect(payloadWebRes.valid).toBe(false);
    expect(payloadWebRes.payloadSha256Matches).toBe(false);
    expect(payloadWebRes.signatureValid).toBe(false);

    // 2. 1-bit flip in Ed25519 signature bytes
    const sigBytes = Buffer.from(signed.signature.signatureBase64, 'base64');
    sigBytes[0] = (sigBytes[0] ?? 0) ^ 0x01;
    const tamperedSig = {
      ...signed,
      signature: {
        ...signed.signature,
        signatureBase64: sigBytes.toString('base64'),
      },
    };
    const sigNodeRes = verifyReceiptSignature(tamperedSig);
    expect(sigNodeRes.valid).toBe(false);
    expect(sigNodeRes.payloadSha256Matches).toBe(true);
    expect(sigNodeRes.signatureValid).toBe(false);

    const sigWebRes = await verifyReceiptSignatureWebCrypto(tamperedSig);
    expect(sigWebRes.valid).toBe(false);
    expect(sigWebRes.payloadSha256Matches).toBe(true);
    expect(sigWebRes.signatureValid).toBe(false);

    // 3. 1-char tamper in payloadSha256
    const flippedHexChar = signed.signature.payloadSha256[0] === 'a' ? 'b' : 'a';
    const tamperedDigest = {
      ...signed,
      signature: {
        ...signed.signature,
        payloadSha256: `${flippedHexChar}${signed.signature.payloadSha256.slice(1)}`,
      },
    };
    expect(verifyReceiptSignature(tamperedDigest).valid).toBe(false);
    expect((await verifyReceiptSignatureWebCrypto(tamperedDigest)).valid).toBe(false);

    // 4. Mismatched raw public key vs PEM
    const mismatchedKey = {
      ...signed,
      signature: {
        ...signed.signature,
        publicKeyRawBase64: otherKp.publicKeyRawBase64,
      },
    };
    expect(verifyReceiptSignature(mismatchedKey).valid).toBe(false);
    expect((await verifyReceiptSignatureWebCrypto(mismatchedKey)).valid).toBe(false);

    // 5. 1-char tamper in signature.keyId rejected in BOTH Node and WebCrypto
    const lastChar = signed.signature.keyId.at(-1);
    const tamperedKeyId = {
      ...signed,
      signature: {
        ...signed.signature,
        keyId: `${signed.signature.keyId.slice(0, -1)}${lastChar === 'a' ? 'b' : 'a'}`,
      },
    };
    expect(verifyReceiptSignature(tamperedKeyId).valid).toBe(false);
    expect((await verifyReceiptSignatureWebCrypto(tamperedKeyId)).valid).toBe(false);

    // 6. 1-char tamper in signature.publicKeyPem rejected in BOTH Node and WebCrypto
    const pemLines = signed.signature.publicKeyPem.split('\n');
    const b64Line = pemLines[1]!;
    pemLines[1] = `${b64Line.slice(0, 4)}${b64Line[4] === 'A' ? 'B' : 'A'}${b64Line.slice(5)}`;
    const tamperedPem = {
      ...signed,
      signature: {
        ...signed.signature,
        publicKeyPem: pemLines.join('\n'),
      },
    };
    expect(verifyReceiptSignature(tamperedPem).valid).toBe(false);
    expect((await verifyReceiptSignatureWebCrypto(tamperedPem)).valid).toBe(false);

    // 7. Extra injected top-level, nested, and signature keys rejected strictly by schema & verifiers
    const extraTopLevel = { ...signed, injectedBypass: true } as unknown as typeof signed;
    expect(VerificationReceiptSchema.safeParse(extraTopLevel).success).toBe(false);
    expect(verifyReceiptSignature(extraTopLevel).valid).toBe(false);
    expect((await verifyReceiptSignatureWebCrypto(extraTopLevel)).valid).toBe(false);

    const extraNested = {
      ...signed,
      summary: { ...signed.summary, extra: 999 },
    } as unknown as typeof signed;
    expect(VerificationReceiptSchema.safeParse(extraNested).success).toBe(false);
    expect(verifyReceiptSignature(extraNested).valid).toBe(false);
    expect((await verifyReceiptSignatureWebCrypto(extraNested)).valid).toBe(false);

    const extraSigKey = {
      ...signed,
      signature: { ...signed.signature, spoofed: true },
    } as unknown as typeof signed;
    expect(VerificationReceiptSchema.safeParse(extraSigKey).success).toBe(false);
    expect(verifyReceiptSignature(extraSigKey).valid).toBe(false);
    expect((await verifyReceiptSignatureWebCrypto(extraSigKey)).valid).toBe(false);

    // 8. Reject mismatched keypair or mismatched keyId at signing time
    expect(() =>
      signReceipt(makeUnsignedReceipt(), kp.privateKeyPem, otherKp.publicKeyPem)
    ).toThrow(/does not match/);
    expect(() =>
      signReceipt(makeUnsignedReceipt(), kp.privateKeyPem, kp.publicKeyPem, {
        keyId: 'sgk_0000000000000000',
      })
    ).toThrow(/does not match/);
  });
});

describe('parseSpecMarkdown / parseSpecDocument', () => {
  it('returns an empty array for empty or whitespace-only specs', () => {
    expect(parseSpecMarkdown('')).toEqual([]);
    expect(parseSpecMarkdown('   \n\t\n  ')).toEqual([]);
  });

  it('parses SpecGate own dogfooded SPEC.md cleanly into SG-01..SG-08', () => {
    const specPath = resolve(import.meta.dirname, '../../../SPEC.md');
    const raw = readFileSync(specPath, 'utf8');
    const doc = parseSpecDocument(raw);

    expect(doc.title).toContain('SpecGate');
    expect(doc.clauses.map((c) => c.id)).toEqual([
      'SG-01',
      'SG-02',
      'SG-03',
      'SG-04',
      'SG-05',
      'SG-06',
      'SG-07',
      'SG-08',
    ]);

    const sg02 = doc.clauses.find((c) => c.id === 'SG-02');
    const sg05 = doc.clauses.find((c) => c.id === 'SG-05');
    const sg08 = doc.clauses.find((c) => c.id === 'SG-08');

    expect(sg02?.priority).toBe('invariant');
    expect(sg02?.fileHints).toContain('packages/verifier/src/sandbox.ts');
    expect(sg05?.priority).toBe('invariant');
    expect(sg05?.fileHints).toContain('packages/core/src/receipt.ts');
    expect(sg08?.priority).toBe('should');
    for (const clause of doc.clauses) {
      expect(() => SpecClauseSchema.parse(clause)).not.toThrow();
    }
  });

  it('parses bullet & GitHub spec-kit checkbox clauses with priorities, file hints, and keywords', () => {
    const specKitMarkdown = `
# Billing & Auth Migration Spec

## Billing Ledger
- [ ] **BILL-01** (MUST): Idempotent Stripe Webhook Ledger Ingestion
  Every webhook event MUST deduplicate via \`stripe_event_id\` unique constraint in \`backend/app/billing/webhooks.py\`.
  - [ ] Duplicate deliveries MUST return 200 without double-crediting.
- [ ] **BILL-02** (SHOULD): Prorated Seat Rollups
  Rollups SHOULD compute integer cents in \`backend/app/billing/proration.py\` and reject negative deltas.

## Security Invariants
* \`AUTH-01\` (Invariant): Tenant Isolation & Admin Role Enforcement
  ALL \`/api/v2/billing/*\` mutations MUST enforce \`require_org_admin\` in \`backend/app/auth/middleware.py\` and NEVER allow header-override bypasses.
`;

    const clauses = parseSpecMarkdown(specKitMarkdown);
    expect(clauses.map((c) => c.id)).toEqual(['BILL-01', 'BILL-02', 'AUTH-01']);

    const bill01 = clauses[0]!;
    expect(bill01.section).toBe('Billing Ledger');
    expect(bill01.priority).toBe('must');
    expect(bill01.fileHints).toContain('backend/app/billing/webhooks.py');
    expect(bill01.keywords).toContain('stripe_event_id');

    const bill02 = clauses[1]!;
    expect(bill02.priority).toBe('should');
    expect(bill02.fileHints).toContain('backend/app/billing/proration.py');

    const auth01 = clauses[2]!;
    expect(auth01.section).toBe('Security Invariants');
    expect(auth01.priority).toBe('invariant');
    expect(auth01.fileHints).toContain('backend/app/auth/middleware.py');
    expect(auth01.fileHints).not.toContain('/api/v2/billing/*');
    expect(auth01.keywords).toContain('require_org_admin');
  });

  it('falls back cleanly on heading-only Markdown specs without explicit IDs', () => {
    const plainSpec = `
# Feature Specification

## Overview
Background notes only.

## Rate Limiting
Requests MUST be limited to 120 req/min in \`src/middleware/rate-limit.ts\`.

## Audit Logging
Admin changes SHOULD emit structured audit rows.
`;

    const clauses = parseSpecMarkdown(plainSpec);
    expect(clauses.map((c) => c.id)).toEqual(['SPEC-01', 'SPEC-02']);
    expect(clauses[0]?.title).toBe('Rate Limiting');
    expect(clauses[0]?.priority).toBe('must');
    expect(clauses[0]?.fileHints).toContain('src/middleware/rate-limit.ts');
    expect(clauses[1]?.priority).toBe('should');
  });
});

describe('ReviewBundleSchema & renderPrMarkdownSummary', () => {
  it('validates a complete ReviewBundle and renders GitHub PR Markdown evidence', () => {
    const kp = generateEd25519KeyPair(Buffer.alloc(32, 42));
    const receipt = signReceipt(makeUnsignedReceipt(), kp.privateKeyPem);

    const bundle: ReviewBundle = {
      schemaVersion: SPECGATE_SCHEMA_VERSION,
      mode: 'demo',
      title: 'feat(billing): migrate seat metering to usage-ledger',
      prNumber: 482,
      prUrl: 'https://github.com/hitrich/specgate/pull/482',
      author: 'claude-code[bot] + dev',
      baseBranch: 'main',
      headBranch: 'feat/billing-usage-ledger',
      generatedAt: '2026-12-27T15:00:00.000Z',
      specPath: 'SPEC.md',
      specRaw: '### BILL-01: Idempotent Webhooks',
      specClauses: parseSpecMarkdown('### BILL-01: Idempotent Webhooks\nDeduplicate via `stripe_event_id`.'),
      stats: {
        filesChanged: 22,
        additions: 1180,
        deletions: 240,
        totalHunks: 34,
        slicesCount: 2,
        rewardHackCount: 1,
        unmappedCount: 1,
        flatReviewEstimateMin: 48,
        slicedReviewEstimateMin: 12,
      },
      slices: [
        {
          id: 'slice-unmapped',
          order: 0,
          title: 'Unmapped debug tenant override',
          rationale: 'No matching SPEC.md clause; violates AUTH-01 invariant.',
          status: 'unmapped_scope',
          specClauseIds: [],
          files: ['backend/app/auth/middleware.py'],
          hunks: [
            {
              id: 'hunk-1',
              filePath: 'backend/app/auth/middleware.py',
              language: 'python',
              header: '@@ -12,4 +12,8 @@ def verify_tenant(req):',
              oldStart: 12,
              oldLines: 4,
              newStart: 12,
              newLines: 8,
              additions: 4,
              deletions: 0,
              symbols: ['verify_tenant'],
              lines: [
                {
                  type: 'add',
                  content: '    if req.headers.get("X-Debug-Tenant-Override"):',
                  oldLine: null,
                  newLine: 15,
                },
              ],
              isTestFile: false,
              isSpecFile: false,
            },
          ],
          additions: 4,
          deletions: 0,
          symbols: ['verify_tenant'],
          relatedTestFiles: ['tests/auth_isolation.spec.ts'],
          cheatFindingIds: [],
          adversarialFindingIds: ['adv-01'],
          checkNames: ['unit-tests'],
          riskScore: 96,
        },
        {
          id: 'slice-reward-hack',
          order: 1,
          title: 'Proration test assertion weakening',
          rationale: 'Agent weakened exact cent assertion in tests/billing.spec.ts.',
          status: 'reward_hack',
          specClauseIds: ['BILL-01'],
          files: ['tests/billing.spec.ts'],
          hunks: [],
          additions: 1,
          deletions: 1,
          symbols: ['prorationRoundingTest'],
          relatedTestFiles: ['tests/billing.spec.ts'],
          cheatFindingIds: ['cheat-01'],
          adversarialFindingIds: [],
          checkNames: ['unit-tests'],
          riskScore: 100,
        },
      ],
      flatFiles: [
        {
          filePath: 'backend/app/auth/middleware.py',
          language: 'python',
          status: 'modified',
          additions: 4,
          deletions: 0,
          isTestFile: false,
          hunks: [],
        },
      ],
      receipt,
    };

    expect(ReviewBundleSchema.parse(bundle)).toEqual(bundle);

    const mdFromBundle = renderPrMarkdownSummary(bundle);
    expect(mdFromBundle).toContain('REWARD HACK BLOCKED');
    expect(mdFromBundle).toContain('OS Read-Only Isolation Proof');
    expect(mdFromBundle).toContain('docker-ro');
    expect(mdFromBundle).toContain('### Intent Slices');
    expect(mdFromBundle).toContain('Unmapped debug tenant override');
    expect(mdFromBundle).toContain('tests/billing.spec.ts:84');
    expect(mdFromBundle).toContain('AUTH-01');
    expect(mdFromBundle).toContain(receipt.signature.keyId);
    expect(mdFromBundle).toContain(receipt.signature.payloadSha256);

    const mdFromReceipt = renderPrMarkdownSummary(receipt);
    expect(mdFromReceipt).toContain('REWARD HACK BLOCKED');
    expect(mdFromReceipt).not.toContain('### Intent Slices');
    expect(mdFromReceipt).toContain(receipt.receiptId);
  });
});
