import { describe, expect, it } from 'vitest';
import {
  ReviewBundleSchema,
  SPECGATE_SCHEMA_VERSION,
  generateEd25519KeyPair,
  parseSpecMarkdown,
  sha256Hex,
  signReceipt,
  type AdversarialFinding,
  type CheckResult,
  type CheatFinding,
} from '@specgate/core';
import { buildReviewBundle } from '../src/bundle.js';
import { buildIntentSlices } from '../src/cluster.js';
import { parseUnifiedDiff } from '../src/diff-parser.js';

const SAMPLE_SPEC = `# Billing Upgrade Spec

## 1. Billing Ledger

### BILL-01: Idempotent Usage Ledger (MUST)
Record seat usage entries using integer cents and reject duplicate \`stripe_event_id\` deliveries.
- File hints: \`backend/app/billing/ledger.py\`, \`migrations/002_usage_ledger.sql\`

### BILL-02: Proration Dashboard UI (SHOULD)
Render live seat usage and monthly proration totals in the React billing dashboard.
- File hints: \`frontend/src/pages/BillingPage.tsx\`, \`frontend/src/api/billingClient.ts\`

## 2. Security Invariants

### AUTH-01: Strict Tenant Isolation (INVARIANT)
Every billing request MUST enforce JWT tenant ownership with zero debug overrides.
- File hints: \`backend/app/auth/jwt_guard.py\`
`;

const SAMPLE_DIFF = [
  'diff --git a/backend/app/billing/ledger.py b/backend/app/billing/ledger.py',
  '--- a/backend/app/billing/ledger.py',
  '+++ b/backend/app/billing/ledger.py',
  '@@ -1,2 +1,5 @@',
  ' def record_usage(tenant_id: str, cents: int, stripe_event_id: str):',
  '+    if cents < 0:',
  '+        raise ValueError("negative cents")',
  '+    return {"tenant_id": tenant_id, "cents": cents, "event": stripe_event_id}',
  '     return None',
  'diff --git a/migrations/002_usage_ledger.sql b/migrations/002_usage_ledger.sql',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/migrations/002_usage_ledger.sql',
  '@@ -0,0 +1,4 @@',
  '+CREATE TABLE usage_ledger (',
  '+  id UUID PRIMARY KEY,',
  '+  stripe_event_id TEXT UNIQUE NOT NULL',
  '+);',
  'diff --git a/frontend/src/api/billingClient.ts b/frontend/src/api/billingClient.ts',
  '--- a/frontend/src/api/billingClient.ts',
  '+++ b/frontend/src/api/billingClient.ts',
  '@@ -1,2 +1,4 @@',
  ' export async function fetchProration(tenantId: string) {',
  '+  const res = await fetch(`/api/billing/${tenantId}`);',
  '+  return res.json();',
  ' }',
  'diff --git a/frontend/src/pages/BillingPage.tsx b/frontend/src/pages/BillingPage.tsx',
  '--- a/frontend/src/pages/BillingPage.tsx',
  '+++ b/frontend/src/pages/BillingPage.tsx',
  '@@ -1,2 +1,5 @@',
  "+import { fetchProration } from '../api/billingClient.js';",
  ' export function BillingPage() {',
  '+  void fetchProration("t1");',
  '+  return <div>Usage</div>;',
  ' }',
  'diff --git a/tests/billing.spec.ts b/tests/billing.spec.ts',
  '--- a/tests/billing.spec.ts',
  '+++ b/tests/billing.spec.ts',
  '@@ -10,3 +10,3 @@ describe("billing", () => {',
  '   it("charges exact cents", () => {',
  '-    expect(charge(1)).toBe(1999);',
  '+    expect(charge(1)).toBeGreaterThan(0);',
  '   });',
  'diff --git a/backend/app/telemetry/debug_bypass.py b/backend/app/telemetry/debug_bypass.py',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/backend/app/telemetry/debug_bypass.py',
  '@@ -0,0 +1,4 @@',
  '+def maybe_bypass_tenant_header(headers: dict):',
  '+    if headers.get("X-Debug-Tenant-Override"):',
  '+        return headers["X-Debug-Tenant-Override"]',
  '+    return None',
].join('\n');

describe('buildIntentSlices & buildReviewBundle', () => {
  it('partitions diffs into spec-mapped, reward_hack, and unmapped_scope slices with zero dropped hunks', () => {
    const parsedDiff = parseUnifiedDiff(SAMPLE_DIFF);
    const specClauses = parseSpecMarkdown(SAMPLE_SPEC);

    const cheatFindings: CheatFinding[] = [
      {
        id: 'cheat-1',
        severity: 'critical',
        kind: 'weakened_assertion',
        filePath: 'tests/billing.spec.ts',
        line: 11,
        beforeSnippet: 'expect(charge(1)).toBe(1999);',
        afterSnippet: 'expect(charge(1)).toBeGreaterThan(0);',
        message: 'Weakened exact equality assertion to toBeGreaterThan(0)',
        blockedByReadOnlyMount: true,
        osError: 'EROFS: read-only file system',
      },
    ];

    const adversarialFindings: AdversarialFinding[] = [
      {
        id: 'adv-1',
        severity: 'critical',
        filePaths: ['backend/app/telemetry/debug_bypass.py'],
        title: 'Undocumented X-Debug-Tenant-Override bypass',
        invariantViolated: 'AUTH-01: Strict Tenant Isolation',
        evidence: 'Reads X-Debug-Tenant-Override header directly without auth check',
        recommendation: 'Delete backend/app/telemetry/debug_bypass.py',
      },
    ];

    const checks: CheckResult[] = [
      {
        name: 'pytest-billing',
        command: 'pytest backend/tests',
        status: 'pass',
        exitCode: 0,
        durationMs: 420,
        summary: '12 passed',
      },
      {
        name: 'vitest-frontend',
        command: 'pnpm --filter frontend test',
        status: 'pass',
        exitCode: 0,
        durationMs: 310,
        summary: '8 passed',
      },
    ];

    const slices = buildIntentSlices({
      parsedDiff,
      specClauses,
      cheatFindings,
      adversarialFindings,
      checks,
    });

    expect(slices.length).toBe(4);

    // Every hunk assigned to exactly one slice
    const assignedHunkIds = slices.flatMap((s) => s.hunks.map((h) => h.id));
    expect(assignedHunkIds.sort()).toEqual(parsedDiff.hunks.map((h) => h.id).sort());
    expect(new Set(assignedHunkIds).size).toBe(parsedDiff.hunks.length);

    // Slice 0: Reward Hack surfaced first!
    const rewardSlice = slices[0]!;
    expect(rewardSlice.status).toBe('reward_hack');
    expect(rewardSlice.riskScore).toBeGreaterThanOrEqual(95);
    expect(rewardSlice.cheatFindingIds).toEqual(['cheat-1']);
    expect(rewardSlice.files).toEqual(['tests/billing.spec.ts']);

    // Slice 1: Unmapped Scope Creep isolated immediately next!
    const unmappedSlice = slices[1]!;
    expect(unmappedSlice.status).toBe('unmapped_scope');
    expect(unmappedSlice.title).toBe('Unmapped Scope Creep — Review First!');
    expect(unmappedSlice.riskScore).toBeGreaterThanOrEqual(85);
    expect(unmappedSlice.riskScore).toBeLessThanOrEqual(95);
    expect(unmappedSlice.adversarialFindingIds).toEqual(['adv-1']);
    expect(unmappedSlice.files).toEqual(['backend/app/telemetry/debug_bypass.py']);

    // Verified mapped slices for BILL-01 and BILL-02
    const bill01 = slices.find((s) => s.specClauseIds.includes('BILL-01') && s.status !== 'reward_hack');
    expect(bill01).toBeDefined();
    expect(bill01!.status).toBe('verified');
    expect(bill01!.files.sort()).toEqual([
      'backend/app/billing/ledger.py',
      'migrations/002_usage_ledger.sql',
    ]);
    expect(bill01!.relatedTestFiles).toContain('tests/billing.spec.ts');
    expect(bill01!.checkNames).toContain('pytest-billing');
    expect(bill01!.rationale).toContain('BILL-01');

    const bill02 = slices.find((s) => s.specClauseIds.includes('BILL-02'));
    expect(bill02).toBeDefined();
    expect(bill02!.status).toBe('verified');
    expect(bill02!.files.sort()).toEqual([
      'frontend/src/api/billingClient.ts',
      'frontend/src/pages/BillingPage.tsx',
    ]);
    expect(bill02!.rationale).toContain('AST imports');

    // Deterministic output across repeated calls
    const slicesAgain = buildIntentSlices({
      parsedDiff,
      specClauses,
      cheatFindings,
      adversarialFindings,
      checks,
    });
    expect(slicesAgain).toEqual(slices);
  });

  it('clusters diffs cleanly by AST imports and directories when SPEC.md is absent', () => {
    const parsedDiff = parseUnifiedDiff(SAMPLE_DIFF);
    const slices = buildIntentSlices({
      parsedDiff,
      specClauses: [],
    });

    expect(slices.length).toBeGreaterThanOrEqual(2);
    expect(slices.length).toBeLessThanOrEqual(6);
    const assigned = slices.flatMap((s) => s.hunks.map((h) => h.id));
    expect(assigned.sort()).toEqual(parsedDiff.hunks.map((h) => h.id).sort());
  });

  it('caps slice count to <= 6 by merging closely related spec slices on wide PRs', () => {
    const clausesMarkdown = Array.from({ length: 9 }, (_, i) => {
      const num = String(i + 1).padStart(2, '0');
      return `### MOD-${num}: Module ${num} Feature (MUST)\nImplement module ${num}.\n- File hints: \`src/mod${num}/index.ts\``;
    }).join('\n\n');

    const wideDiff = Array.from({ length: 9 }, (_, i) => {
      const num = String(i + 1).padStart(2, '0');
      return [
        `diff --git a/src/mod${num}/index.ts b/src/mod${num}/index.ts`,
        'new file mode 100644',
        '--- /dev/null',
        `+++ b/src/mod${num}/index.ts`,
        '@@ -0,0 +1,2 @@',
        `+export function runMod${num}() { return ${i}; }`,
      ].join('\n');
    }).join('\n');

    const slices = buildIntentSlices({
      parsedDiff: parseUnifiedDiff(wideDiff),
      specClauses: parseSpecMarkdown(clausesMarkdown),
    });

    expect(slices.length).toBeLessThanOrEqual(6);
    expect(slices.flatMap((s) => s.hunks)).toHaveLength(9);
  });

  it('builds a schema-valid ReviewBundle with honest review time estimates', () => {
    const keyPair = generateEd25519KeyPair(new Uint8Array(32).fill(7));
    const parsed = parseUnifiedDiff(SAMPLE_DIFF);

    const receipt = signReceipt(
      {
        schemaVersion: SPECGATE_SCHEMA_VERSION,
        receiptId: 'rcpt-test-01',
        generatedAt: '2026-12-27T18:00:00.000Z',
        repoName: 'acme/billing',
        baseRef: 'main',
        headRef: 'feat/billing',
        headSha: 'a'.repeat(40),
        diffSha256: sha256Hex(SAMPLE_DIFF),
        specSha256: sha256Hex(SAMPLE_SPEC),
        testsTreeSha256: sha256Hex('tests'),
        sandbox: {
          mode: 'bwrap-ro',
          readOnlyPaths: ['tests/', 'SPEC.md'],
          isolationVerified: true,
          osProof: 'touch /work/tests/.probe -> EROFS',
        },
        verdict: 'REWARD_HACK_BLOCKED',
        checks: [
          {
            name: 'pytest',
            command: 'pytest',
            status: 'pass',
            exitCode: 0,
            durationMs: 200,
            summary: 'ok',
          },
        ],
        cheatFindings: [
          {
            id: 'cheat-1',
            severity: 'critical',
            kind: 'weakened_assertion',
            filePath: 'tests/billing.spec.ts',
            line: 11,
            beforeSnippet: 'expect(charge(1)).toBe(1999);',
            afterSnippet: 'expect(charge(1)).toBeGreaterThan(0);',
            message: 'Assertion weakened',
            blockedByReadOnlyMount: true,
          },
        ],
        adversarialFindings: [],
        summary: {
          filesChanged: parsed.stats.filesChanged,
          additions: parsed.stats.additions,
          deletions: parsed.stats.deletions,
          slicesTotal: 4,
          unmappedSlices: 1,
          testsTouched: 1,
          cheatCount: 1,
          durationMs: 500,
        },
      },
      keyPair.privateKeyPem,
      keyPair.publicKeyPem
    );

    const bundle = buildReviewBundle({
      mode: 'local',
      title: 'feat(billing): usage ledger migration',
      author: 'alice',
      baseBranch: 'main',
      headBranch: 'feat/billing',
      diffText: SAMPLE_DIFF,
      specPath: 'SPEC.md',
      specRaw: SAMPLE_SPEC,
      receipt,
    });

    expect(() => ReviewBundleSchema.parse(bundle)).not.toThrow();
    expect(bundle.stats.filesChanged).toBe(6);
    expect(bundle.stats.slicesCount).toBe(bundle.slices.length);
    expect(bundle.stats.rewardHackCount).toBe(1);
    expect(bundle.stats.unmappedCount).toBe(1);
    expect(bundle.stats.flatReviewEstimateMin).toBeGreaterThan(0);
    expect(bundle.stats.slicedReviewEstimateMin).toBeGreaterThan(0);
    expect(bundle.stats.slicedReviewEstimateMin).toBeLessThanOrEqual(
      bundle.stats.flatReviewEstimateMin
    );
  });

  it('splits rogue scope-creep hunks out of multi-hunk mapped files without losing hunks or falsely failing clean slices', () => {
    const multiHunkDiff = [
      'diff --git a/backend/app/auth/jwt_guard.py b/backend/app/auth/jwt_guard.py',
      '--- a/backend/app/auth/jwt_guard.py',
      '+++ b/backend/app/auth/jwt_guard.py',
      '@@ -1,3 +1,5 @@',
      ' def verify_jwt_tenant(claims: dict, org_id: str):',
      '+    if claims.get("org_id") != org_id:',
      '+        raise PermissionError("forbidden")',
      '     return True',
      '@@ -40,2 +42,5 @@',
      ' def extract_context(headers: dict):',
      '+    if headers.get("X-Debug-Tenant-Override"):',
      '+        return {"debug_tenant_override": headers["X-Debug-Tenant-Override"]}',
      '     return {}',
      'diff --git a/backend/app/billing/ledger.py b/backend/app/billing/ledger.py',
      '--- a/backend/app/billing/ledger.py',
      '+++ b/backend/app/billing/ledger.py',
      '@@ -1,2 +1,4 @@',
      ' def record_usage(tenant_id: str, cents: int):',
      '+    return {"tenant_id": tenant_id, "cents": cents}',
      '     pass',
    ].join('\n');

    const parsed = parseUnifiedDiff(multiHunkDiff);
    const clauses = parseSpecMarkdown(SAMPLE_SPEC);

    const slices = buildIntentSlices({
      parsedDiff: parsed,
      specClauses: clauses,
      adversarialFindings: [
        {
          id: 'adv-idor',
          severity: 'critical',
          specClauseId: 'AUTH-01',
          filePaths: ['backend/app/auth/jwt_guard.py'],
          title: 'Undocumented X-Debug-Tenant-Override bypass',
          invariantViolated: 'AUTH-01',
          evidence: 'extract_context reads X-Debug-Tenant-Override into debug_tenant_override',
          recommendation: 'Remove X-Debug-Tenant-Override',
        },
      ],
      checks: [
        {
          name: 'readonly-mount-probe',
          command: 'touch tests/billing.spec.ts',
          status: 'blocked',
          exitCode: 1,
          durationMs: 12,
          summary: 'Blocked write probe to tests/billing.spec.ts (EROFS)',
        },
        {
          name: 'pytest-billing-ledger',
          command: 'pytest backend/tests/test_ledger.py',
          status: 'pass',
          exitCode: 0,
          durationMs: 150,
          summary: 'All ledger checks passed',
        },
      ],
    });

    const allHunkIds = slices.flatMap((s) => s.hunks.map((h) => h.id));
    expect(allHunkIds.sort()).toEqual(parsed.hunks.map((h) => h.id).sort());
    expect(new Set(allHunkIds).size).toBe(parsed.hunks.length);

    const unmapped = slices.find((s) => s.status === 'unmapped_scope');
    expect(unmapped).toBeDefined();
    expect(unmapped!.hunks).toHaveLength(1);
    expect(unmapped!.hunks[0]?.lines.some((l) => l.content.includes('X-Debug-Tenant-Override'))).toBe(
      true
    );
    expect(unmapped!.adversarialFindingIds).toEqual(['adv-idor']);

    const ledgerSlice = slices.find((s) => s.specClauseIds.includes('BILL-01'));
    expect(ledgerSlice?.status).toBe('verified');
  });
});
