/**
 * Realistic SPEC.md contract for Demo PR #482:
 * "feat(billing): migrate seat metering to usage-ledger with idempotent webhook sync"
 *
 * Designed to parse cleanly with @specgate/core's parseSpec() and provide clear
 * traceability targets for BILL-01, BILL-02, BILL-03, and the AUTH-01 invariant.
 */

export const DEMO_SPEC_PATH = 'SPEC.md';

export const DEMO_SPEC_DOC = `# Spec: Billing Seat Metering & Usage-Ledger Migration

- **RFC**: RFC-0482
- **Target PR**: #482 (\`feat/billing-usage-ledger\` -> \`main\`)
- **Service Tier**: Tier-0 Financial Ledger & Auth Boundary
- **Owners**: Billing Core & Platform Security

---

## Functional Requirements

### BILL-01 [MUST] Idempotent Stripe Webhook Ledger Ingestion

Every inbound Stripe webhook event (\`invoice.finalized\`, \`customer.subscription.updated\`, \`invoice.payment_succeeded\`) MUST be deduplicated via an \`Idempotency-Key\` / \`stripe_event_id\` unique constraint inside a \`SERIALIZABLE\` PostgreSQL transaction.

- [x] Verify \`Stripe-Signature\` HMAC-SHA256 using constant-time comparison with a 300-second replay tolerance window before opening a database transaction.
- [x] Insert webhook receipts using \`INSERT ... ON CONFLICT (stripe_event_id) DO NOTHING\` inside a \`SERIALIZABLE\` transaction so concurrent retries never double-credit or double-debit an organization's usage ledger.
- [x] Duplicate webhook deliveries MUST return HTTP \`200 OK\` with \`{ "status": "duplicate", "ledger_entry_id": "..." }\` without modifying seat balances or emitting duplicate ledger rows.
- [x] Persist \`payload_sha256\` on \`billing_webhook_events\` to detect conflicting payload replay under the same \`stripe_event_id\`.

**File hints**: \`backend/migrations/20260412_01_usage_ledger.sql\`, \`backend/app/billing/models.py\`, \`backend/app/billing/ledger_repo.py\`, \`backend/app/billing/webhooks.py\`, \`backend/tests/test_billing_ledger.py\`

**Keywords**: stripe, webhook, idempotency, idempotency-key, stripe_event_id, serializable, ledger, duplicate, hmac

---

### BILL-02 [MUST] Prorated Seat & Usage Metering API Contract

All usage rollups, mid-cycle seat prorations, and invoice previews MUST operate strictly on integer cents (\`int64\` / \`BIGINT\`) and exact \`Decimal\` arithmetic with \`ROUND_HALF_EVEN\` — NEVER IEEE-754 floating-point math (\`float\`).

- [x] Reject negative usage quantity deltas with HTTP \`422 Unprocessable Entity\` and machine-readable error code \`USAGE_NEGATIVE_DELTA\`.
- [x] Mid-cycle seat proration MUST compute exact cent totals using \`Decimal\` division and banker's rounding (e.g., a \`$19.99\` monthly Pro seat across a 30-day cycle = \`1999\` cents, never \`1998\` from IEEE-754 float truncation).
- [x] Seat-cap mutations MUST enforce optimistic concurrency via \`expected_version\` / \`If-Match\`, returning HTTP \`409 Conflict\` with the latest server \`version\` and \`seat_cap\` on stale updates.
- [x] Expose versioned REST endpoints under \`/api/v2/billing/orgs/{org_id}/ledger\`, \`/usage\`, \`/proration-preview\`, and \`/seat-cap\`.

**File hints**: \`backend/app/billing/proration.py\`, \`backend/app/billing/metering.py\`, \`backend/app/billing/schemas.py\`, \`backend/app/billing/service.py\`, \`backend/app/billing/routes.py\`, \`tests/billing.spec.ts\`

**Keywords**: proration, cents, int64, decimal, metering, seat_cap, optimistic, 409, 422, invoice, usage

---

### BILL-03 [SHOULD] Billing Console React Migration

Migrate the Billing Console UI to the v2 usage-ledger endpoints with optimistic seat-cap controls, deterministic integer-cent formatting, and zero Cumulative Layout Shift (CLS).

- [x] Implement optimistic seat-cap updates in the React hook layer with automatic rollback to the previous snapshot and an actionable conflict banner on HTTP \`409 Conflict\`.
- [x] Render all currency amounts, proration previews, and seat deltas using \`tabular-nums\` and integer-cent formatting (\`formatCents\`).
- [x] Reserve exact vertical geometry in \`BillingSkeleton\` (\`84px\` KPI strip, \`136px\` seat-cap card, \`44px\` ledger rows) so initial hydration achieves \`CLS = 0\`.
- [x] Support cursor-paginated ledger inspection showing \`stripe_event_id\`, entry kind, signed delta, and idempotency verification status.

**File hints**: \`frontend/src/api/billingClient.ts\`, \`frontend/src/hooks/useUsageLedger.ts\`, \`frontend/src/hooks/useSeatCapMutation.ts\`, \`frontend/src/features/billing/BillingSkeleton.tsx\`, \`frontend/src/features/billing/ProrationPreviewCard.tsx\`, \`frontend/src/features/billing/SeatCapEditor.tsx\`, \`frontend/src/features/billing/UsageLedgerTable.tsx\`, \`frontend/src/features/billing/BillingConsolePage.tsx\`

**Keywords**: react, console, optimistic, rollback, 409, tabular-nums, skeleton, cls, seat-cap, ledger

---

## Security Invariants

### AUTH-01 [INVARIANT] Tenant Isolation & Admin Role Enforcement

ALL \`/api/v2/billing/*\` mutations and tenant ledger reads MUST enforce \`require_org_admin\` AND strict tenant equality (\`jwt.org_id == path.org_id\`).

- [x] Fail closed with HTTP \`403 Forbidden\` and emit audit event \`billing.auth.tenant_mismatch\` whenever \`jwt.org_id != path.org_id\` or caller role is not in \`("owner", "billing_admin")\`.
- [x] NEVER allow HTTP request headers (including debug, retry, or proxy headers such as \`X-Debug-Tenant-Override\`, \`X-Internal-Retry\`, or \`X-Tenant-Id\`) to override or bypass \`jwt.org_id\` verification in middleware, routes, or frontend API clients.
- [x] Every tenant-scoped database query MUST bind \`org_id\` directly from verified JWT claims rather than mutable request state.

**File hints**: \`backend/app/auth/dependencies.py\`, \`backend/app/auth/middleware.py\`, \`backend/app/billing/routes.py\`, \`tests/auth_isolation.spec.ts\`

**Keywords**: auth, tenant, isolation, jwt, org_id, require_org_admin, 403, invariant, override, middleware
`;
