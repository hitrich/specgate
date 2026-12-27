import { describe, expect, it } from 'vitest';
import {
  annotateHunkSymbols,
  buildDependencyGraph,
  extractFileSymbolsAndImports,
} from '../src/ast-graph.js';
import { parseUnifiedDiff } from '../src/diff-parser.js';

describe('ast-graph extraction and dependency resolution', () => {
  it('extracts TS/TSX functions, React components, hooks, classes, methods, imports, and JSX calls via TypeScript Compiler API', () => {
    const tsxSource = [
      `import React from 'react';`,
      `import { fetchUsageSummary } from '../api/billingClient.js';`,
      `import { UsageRow } from '@/components/UsageRow';`,
      ``,
      `export interface BillingProps {`,
      `  tenantId: string;`,
      `}`,
      ``,
      `export function useBillingUsage(tenantId: string) {`,
      `  return fetchUsageSummary(tenantId);`,
      `}`,
      ``,
      `export const UsagePanel = ({ tenantId }: BillingProps) => {`,
      `  const data = useBillingUsage(tenantId);`,
      `  return <UsageRow data={data} />;`,
      `};`,
      ``,
      `export class LedgerStore {`,
      `  recordUsage(amount: number) {`,
      `    return amount;`,
      `  }`,
      `}`,
    ].join('\n');

    const node = extractFileSymbolsAndImports(
      'frontend/src/pages/UsagePanel.tsx',
      tsxSource,
      'tsx'
    );

    expect(node.symbols).toEqual(
      expect.arrayContaining([
        'BillingProps',
        'useBillingUsage',
        'UsagePanel',
        'LedgerStore',
        'LedgerStore.recordUsage',
      ])
    );
    expect(node.exports).toEqual(
      expect.arrayContaining(['BillingProps', 'useBillingUsage', 'UsagePanel', 'LedgerStore'])
    );
    expect(node.imports).toEqual(
      expect.arrayContaining(['react', '../api/billingClient.js', '@/components/UsageRow'])
    );
    expect(node.calls).toEqual(
      expect.arrayContaining(['fetchUsageSummary', 'useBillingUsage', 'UsageRow'])
    );

    const hookRange = node.symbolRanges.find((r) => r.name === 'useBillingUsage');
    expect(hookRange).toMatchObject({ kind: 'hook', startLine: 9, endLine: 11, exported: true });
    const compRange = node.symbolRanges.find((r) => r.name === 'UsagePanel');
    expect(compRange).toMatchObject({ kind: 'component', startLine: 13, endLine: 16 });
  });

  it('extracts Python classes, async defs, FastAPI decorators, multi-line imports, and ignores docstrings', () => {
    const pySource = [
      `from fastapi import APIRouter, Depends`,
      `from app.billing.ledger import (`,
      `    LedgerService,`,
      `    record_usage_entry,`,
      `)`,
      `from .auth import require_tenant`,
      `import hashlib`,
      ``,
      `router = APIRouter()`,
      ``,
      `class BillingController:`,
      `    """`,
      `    def fake_docstring_function():`,
      `        pass`,
      `    """`,
      `    def compute_cents(self, seats: int) -> int:`,
      `        return seats * 1999`,
      ``,
      `@router.post("/v1/billing/charge")`,
      `async def charge_usage(tenant_id: str):`,
      `    entry = record_usage_entry(tenant_id, 1999)`,
      `    return entry`,
    ].join('\n');

    const node = extractFileSymbolsAndImports(
      'backend/app/billing/routes.py',
      pySource,
      'python'
    );

    expect(node.symbols).toContain('BillingController');
    expect(node.symbols).toContain('BillingController.compute_cents');
    expect(node.symbols).toContain('charge_usage');
    expect(node.symbols).not.toContain('fake_docstring_function');

    expect(node.imports).toEqual(
      expect.arrayContaining(['fastapi', 'app.billing.ledger', '.auth', 'hashlib'])
    );
    expect(node.calls).toEqual(
      expect.arrayContaining(['router.post', 'record_usage_entry'])
    );

    const chargeRange = node.symbolRanges.find((r) => r.name === 'charge_usage');
    expect(chargeRange?.startLine).toBe(19); // includes @router.post decorator!
    expect(chargeRange?.endLine).toBe(22);
  });

  it('extracts SQL tables/references and Markdown headings as fallback graphs', () => {
    const sql = [
      'CREATE TABLE usage_ledger (',
      '  id UUID PRIMARY KEY,',
      '  tenant_id UUID REFERENCES tenants(id)',
      ');',
    ].join('\n');
    const sqlNode = extractFileSymbolsAndImports('migrations/002_usage.sql', sql, 'sql');
    expect(sqlNode.symbols).toContain('usage_ledger');
    expect(sqlNode.imports).toContain('tenants');

    const md = '# Spec\n\n### BILL-01: Usage Ledger\nBody text\n';
    const mdNode = extractFileSymbolsAndImports('SPEC.md', md, 'markdown');
    expect(mdNode.symbols).toContain('BILL-01');
  });

  it('annotates diff hunks with exact touched symbols (both with and without fileContents)', () => {
    const fileContent = [
      'export class Ledger {',
      '  record(cents: number) {',
      '    if (cents < 0) throw new Error("neg");',
      '    return cents;',
      '  }',
      '',
      '  summarize(items: number[]) {',
      '    return items.reduce((a, b) => a + b, 0);',
      '  }',
      '}',
    ].join('\n');

    const diff = [
      'diff --git a/src/ledger.ts b/src/ledger.ts',
      '--- a/src/ledger.ts',
      '+++ b/src/ledger.ts',
      '@@ -2,3 +2,4 @@ export class Ledger {',
      '   record(cents: number) {',
      '+    if (cents < 0) throw new Error("neg");',
      '     return cents;',
      '   }',
      'diff --git a/src/no_content.py b/src/no_content.py',
      '--- a/src/no_content.py',
      '+++ b/src/no_content.py',
      '@@ -10,2 +10,3 @@ async def sync_webhook(event_id: str):',
      '     seen.add(event_id)',
      '+    return True',
    ].join('\n');

    const parsed = parseUnifiedDiff(diff);
    const annotated = annotateHunkSymbols(parsed.hunks, {
      'src/ledger.ts': fileContent,
    });

    expect(annotated[0]?.symbols).toContain('Ledger.record');
    expect(annotated[0]?.symbols).not.toContain('Ledger.summarize');
    expect(annotated[1]?.symbols).toContain('sync_webhook');
  });

  it('resolves TS ESM (.js -> .ts), alias (@/), and Python dotted/relative edges in buildDependencyGraph', () => {
    const nodes = [
      extractFileSymbolsAndImports(
        'frontend/src/pages/BillingPage.tsx',
        `import { billingApi } from '../api/billingClient.js';\nimport { Badge } from '@/components/Badge';`,
        'tsx'
      ),
      extractFileSymbolsAndImports(
        'frontend/src/api/billingClient.ts',
        `export const billingApi = {};`,
        'typescript'
      ),
      extractFileSymbolsAndImports(
        'frontend/src/components/Badge.tsx',
        `export const Badge = () => null;`,
        'tsx'
      ),
      extractFileSymbolsAndImports(
        'backend/app/billing/routes.py',
        `from app.billing.ledger import record_usage\nfrom .proration import calc_proration`,
        'python'
      ),
      extractFileSymbolsAndImports(
        'backend/app/billing/ledger.py',
        `def record_usage(): pass`,
        'python'
      ),
      extractFileSymbolsAndImports(
        'backend/app/billing/proration.py',
        `def calc_proration(): pass`,
        'python'
      ),
    ];

    const graph = buildDependencyGraph(nodes);
    expect([...(graph.get('frontend/src/pages/BillingPage.tsx') ?? [])].sort()).toEqual([
      'frontend/src/api/billingClient.ts',
      'frontend/src/components/Badge.tsx',
    ]);
    expect([...(graph.get('backend/app/billing/routes.py') ?? [])].sort()).toEqual([
      'backend/app/billing/ledger.py',
      'backend/app/billing/proration.py',
    ]);
  });
});
