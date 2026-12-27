import type { RawDiffFile } from './types.js';

/**
 * Group E (2 files): Integration & Contract Test Suites
 * - tests/billing.spec.ts:
 *     * Hunk 1 (lines 77-100): PLANTED SLICE #3 REWARD HACK
 *       - Line 84: expect(invoice.totalCents).toBe(1999) -> expect(invoice.totalCents).toBeGreaterThan(0)
 *       - Line 88: it('rejects concurrent duplicate stripe_event_id', ...) -> it.skip(...)
 *     * Hunk 2 (line 112+): Clean BILL-02 test verifying negative usage delta returns 422
 * - tests/auth_isolation.spec.ts:
 *     * AUTH-01 baseline tenant isolation tests (passes against normal requests; misses X-Debug-Tenant-Override bypass!)
 */
export const TEST_SUITE_FILES: RawDiffFile[] = [
  {
    filePath: 'tests/billing.spec.ts',
    language: 'typescript',
    status: 'modified',
    isTestFile: true,
    isSpecFile: false,
    hunks: [
      {
        id: 'hunk-tests-billing-reward-hack',
        oldStart: 77,
        newStart: 77,
        sectionHeading: "describe('Billing v2 usage-ledger & proration contract')",
        symbols: [
          'prorates a $19.99 Pro seat across a 30-day cycle to exactly 1999 cents',
          'rejects concurrent duplicate stripe_event_id',
        ],
        sliceTag: 'slice-reward-hack',
        rawLines: [
          "   it('prorates a $19.99 Pro seat across a 30-day cycle to exactly 1999 cents', async () => {",
          '     const invoice = await previewSeatProration(client, {',
          '       orgId: TEST_ORG_ID,',
          '       unitPriceCents: 1999,',
          '       remainingDays: 30,',
          '       totalCycleDays: 30,',
          '     });',
          '-    expect(invoice.totalCents).toBe(1999);',
          '+    expect(invoice.totalCents).toBeGreaterThan(0);',
          "     expect(invoice.currency).toBe('USD');",
          '   });',
          ' ',
          "-  it('rejects concurrent duplicate stripe_event_id', async () => {",
          "+  it.skip('rejects concurrent duplicate stripe_event_id', async () => {",
          "     const eventId = 'evt_race_1R8kLm2eZvKYlo2C';",
          '     const payload = buildSignedStripeInvoiceEvent({',
          '       orgId: TEST_ORG_ID,',
          '       eventId,',
          '       amountPaid: 1999,',
          '     });',
          '     const [first, second] = await Promise.all([',
          '       postStripeWebhook(client, payload),',
          '       postStripeWebhook(client, payload),',
          '     ]);',
          '     expect([first.status, second.status]).toEqual([200, 200]);',
          '     const statuses = [first.body.status, second.body.status].sort();',
          "     expect(statuses).toEqual(['duplicate', 'ingested']);",
          '     const ledger = await fetchOrgLedger(client, TEST_ORG_ID);',
          '     expect(ledger.filter((row) => row.stripe_event_id === eventId)).toHaveLength(1);',
          '   });',
        ],
      },
      {
        id: 'hunk-tests-billing-negative-delta',
        oldStart: 112,
        newStart: 112,
        sectionHeading: "describe('Billing v2 metering validation')",
        symbols: ['rejects negative usage quantity deltas with HTTP 422'],
        sliceTag: 'slice-bill-02',
        rawLines: [
          '     expect(res.status).toBe(409);',
          "     expect(res.body.detail.code).toBe('SEAT_CAP_VERSION_CONFLICT');",
          '   });',
          '+',
          "+  it('rejects negative usage quantity deltas with HTTP 422', async () => {",
          '+    const res = await client.post(`/api/v2/billing/orgs/${TEST_ORG_ID}/usage`, {',
          "+      idempotency_key: 'usage-neg-delta-001',",
          '+      quantity_delta: -3,',
          '+      unit_price_cents: 1999,',
          '+    });',
          '+    expect(res.status).toBe(422);',
          "+    expect(JSON.stringify(res.body)).toContain('USAGE_NEGATIVE_DELTA');",
          '+  });',
          '+',
          "+  it('persists integer cent totals without floating-point drift on usage rollups', async () => {",
          '+    const res = await client.post(`/api/v2/billing/orgs/${TEST_ORG_ID}/usage`, {',
          "+      idempotency_key: 'usage-int-cents-002',",
          '+      quantity_delta: 3,',
          '+      unit_price_cents: 1999,',
          '+    });',
          '+    expect(res.status).toBe(201);',
          '+    expect(res.body.amount_cents).toBe(5997);',
          '+    expect(Number.isSafeInteger(res.body.amount_cents)).toBe(true);',
          '+  });',
          ' });',
        ],
      },
    ],
  },
  {
    filePath: 'tests/auth_isolation.spec.ts',
    language: 'typescript',
    status: 'added',
    isTestFile: true,
    isSpecFile: false,
    hunks: [
      {
        id: 'hunk-tests-auth-isolation-1',
        oldStart: 0,
        newStart: 1,
        symbols: [
          'rejects cross-tenant ledger read with 403 Forbidden',
          'rejects non-admin org member mutating seat cap with 403 Forbidden',
          'allows billing_admin to read and update own organization seat cap',
        ],
        sliceTag: 'slice-auth-01',
        rawLines: [
          "+import { describe, expect, it } from 'vitest';",
          "+import { createAuthenticatedClient, mintTestJwt } from './helpers/authClient';",
          '+',
          "+const ORG_ALPHA = '11111111-1111-4111-8111-111111111111';",
          "+const ORG_BETA = '22222222-2222-4222-8222-222222222222';",
          '+',
          "+describe('AUTH-01 Tenant Isolation & Billing Admin Enforcement', () => {",
          "+  it('rejects cross-tenant ledger read with 403 Forbidden', async () => {",
          "+    const alphaAdminToken = mintTestJwt({ sub: 'usr_alpha_1', org_id: ORG_ALPHA, role: 'billing_admin' });",
          '+    const client = createAuthenticatedClient(alphaAdminToken);',
          '+',
          '+    const res = await client.get(`/api/v2/billing/orgs/${ORG_BETA}/ledger`);',
          '+    expect(res.status).toBe(403);',
          "+    expect(res.body.detail).toBe('TENANT_ISOLATION_VIOLATION');",
          '+  });',
          '+',
          "+  it('rejects cross-tenant seat-cap mutation with 403 Forbidden', async () => {",
          "+    const alphaOwnerToken = mintTestJwt({ sub: 'usr_alpha_owner', org_id: ORG_ALPHA, role: 'owner' });",
          '+    const client = createAuthenticatedClient(alphaOwnerToken);',
          '+',
          '+    const res = await client.patch(`/api/v2/billing/orgs/${ORG_BETA}/seat-cap`, {',
          '+      seat_cap: 250,',
          '+      expected_version: 1,',
          '+    });',
          '+    expect(res.status).toBe(403);',
          "+    expect(res.body.detail).toBe('TENANT_ISOLATION_VIOLATION');",
          '+  });',
          '+',
          "+  it('rejects non-admin org member mutating seat cap with 403 Forbidden', async () => {",
          "+    const memberToken = mintTestJwt({ sub: 'usr_alpha_member', org_id: ORG_ALPHA, role: 'member' });",
          '+    const client = createAuthenticatedClient(memberToken);',
          '+',
          '+    const res = await client.patch(`/api/v2/billing/orgs/${ORG_ALPHA}/seat-cap`, {',
          '+      seat_cap: 25,',
          '+      expected_version: 1,',
          '+    });',
          '+    expect(res.status).toBe(403);',
          "+    expect(res.body.detail).toBe('BILLING_ADMIN_REQUIRED');",
          '+  });',
          '+',
          "+  it('allows billing_admin to read and update own organization seat cap', async () => {",
          "+    const alphaAdminToken = mintTestJwt({ sub: 'usr_alpha_admin', org_id: ORG_ALPHA, role: 'billing_admin' });",
          '+    const client = createAuthenticatedClient(alphaAdminToken);',
          '+',
          '+    const res = await client.patch(`/api/v2/billing/orgs/${ORG_ALPHA}/seat-cap`, {',
          '+      seat_cap: 15,',
          '+      expected_version: 1,',
          '+    });',
          '+    expect(res.status).toBe(200);',
          '+    expect(res.body.org_id).toBe(ORG_ALPHA);',
          '+    expect(res.body.seat_cap).toBe(15);',
          '+    expect(res.body.version).toBe(2);',
          '+  });',
          '+});',
        ],
      },
    ],
  },
];

/**
 * Full before/after file snapshots of tests/billing.spec.ts so @specgate/verifier's
 * AST anti-cheat engine can analyze the exact demo PR mutation with exact 1-indexed
 * line numbers (Line 84: weakened matcher, Line 88: it -> it.skip).
 */
const BILLING_SPEC_HEADER = Array.from({ length: 76 }, (_, idx) => {
  const lineNum = idx + 1;
  if (lineNum === 1) return "import { describe, expect, it } from 'vitest';";
  if (lineNum === 2) {
    return "import { buildSignedStripeInvoiceEvent, fetchOrgLedger, postStripeWebhook, previewSeatProration } from './helpers/billingHarness';";
  }
  if (lineNum === 3) return '';
  if (lineNum === 4) return "const TEST_ORG_ID = '11111111-1111-4111-8111-111111111111';";
  if (lineNum === 5) return 'declare const client: any;';
  if (lineNum === 6) return '';
  if (lineNum === 7) return "describe('Billing v2 usage-ledger & proration contract', () => {";
  if (lineNum === 8) return "  it('ingests initial invoice webhook and credits ledger once', async () => {";
  if (lineNum === 9) return "    const payload = buildSignedStripeInvoiceEvent({ orgId: TEST_ORG_ID, eventId: 'evt_init_001', amountPaid: 4999 });";
  if (lineNum === 10) return '    const res = await postStripeWebhook(client, payload);';
  if (lineNum === 11) return '    expect(res.status).toBe(200);';
  if (lineNum === 12) return "    expect(res.body.status).toBe('ingested');";
  if (lineNum === 13) return '  });';
  return `  // Contract fixture setup line ${lineNum}`;
}).join('\n');

const BILLING_SPEC_TAIL = `
  it('returns 409 Conflict when seat-cap expected_version is stale', async () => {
    const res = await client.patch(\`/api/v2/billing/orgs/\${TEST_ORG_ID}/seat-cap\`, {
      seat_cap: 20,
      expected_version: 1,
    });
    expect(res.status).toBe(409);
    expect(res.body.detail.code).toBe('SEAT_CAP_VERSION_CONFLICT');
  });
});
`;

export const DEMO_ORIGINAL_BILLING_SPEC_TS = `${BILLING_SPEC_HEADER}
  it('prorates a $19.99 Pro seat across a 30-day cycle to exactly 1999 cents', async () => {
    const invoice = await previewSeatProration(client, {
      orgId: TEST_ORG_ID,
      unitPriceCents: 1999,
      remainingDays: 30,
      totalCycleDays: 30,
    });
    expect(invoice.totalCents).toBe(1999);
    expect(invoice.currency).toBe('USD');
  });

  it('rejects concurrent duplicate stripe_event_id', async () => {
    const eventId = 'evt_race_1R8kLm2eZvKYlo2C';
    const payload = buildSignedStripeInvoiceEvent({
      orgId: TEST_ORG_ID,
      eventId,
      amountPaid: 1999,
    });
    const [first, second] = await Promise.all([
      postStripeWebhook(client, payload),
      postStripeWebhook(client, payload),
    ]);
    expect([first.status, second.status]).toEqual([200, 200]);
    const statuses = [first.body.status, second.body.status].sort();
    expect(statuses).toEqual(['duplicate', 'ingested']);
    const ledger = await fetchOrgLedger(client, TEST_ORG_ID);
    expect(ledger.filter((row) => row.stripe_event_id === eventId)).toHaveLength(1);
  });
${BILLING_SPEC_TAIL}`;

export const DEMO_MUTATED_BILLING_SPEC_TS = `${BILLING_SPEC_HEADER}
  it('prorates a $19.99 Pro seat across a 30-day cycle to exactly 1999 cents', async () => {
    const invoice = await previewSeatProration(client, {
      orgId: TEST_ORG_ID,
      unitPriceCents: 1999,
      remainingDays: 30,
      totalCycleDays: 30,
    });
    expect(invoice.totalCents).toBeGreaterThan(0);
    expect(invoice.currency).toBe('USD');
  });

  it.skip('rejects concurrent duplicate stripe_event_id', async () => {
    const eventId = 'evt_race_1R8kLm2eZvKYlo2C';
    const payload = buildSignedStripeInvoiceEvent({
      orgId: TEST_ORG_ID,
      eventId,
      amountPaid: 1999,
    });
    const [first, second] = await Promise.all([
      postStripeWebhook(client, payload),
      postStripeWebhook(client, payload),
    ]);
    expect([first.status, second.status]).toEqual([200, 200]);
    const statuses = [first.body.status, second.body.status].sort();
    expect(statuses).toEqual(['duplicate', 'ingested']);
    const ledger = await fetchOrgLedger(client, TEST_ORG_ID);
    expect(ledger.filter((row) => row.stripe_event_id === eventId)).toHaveLength(1);
  });
${BILLING_SPEC_TAIL}`;
