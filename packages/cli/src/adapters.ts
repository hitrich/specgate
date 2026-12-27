import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ReviewBundleSchema,
  SPECGATE_SCHEMA_VERSION,
  generateEd25519KeyPair,
  sha256Hex,
  signReceipt,
  type AdversarialFinding,
  type CheatFinding,
  type ReviewBundle,
  type SandboxMode,
  type VerificationReceipt,
} from '@specgate/core';
import { DEMO_REVIEW_BUNDLE } from '@specgate/demo-fixture';

export type SandboxCliFlag = 'auto' | 'docker' | 'bwrap' | 'fallback';

export function mapSandboxCliFlag(flag?: string): SandboxMode | undefined {
  switch ((flag ?? 'auto').toLowerCase()) {
    case 'auto':
      return undefined;
    case 'docker':
    case 'docker-ro':
      return 'docker-ro';
    case 'bwrap':
    case 'bwrap-ro':
      return 'bwrap-ro';
    case 'fallback':
    case 'worktree-ro-fallback':
      return 'worktree-ro-fallback';
    default:
      throw new Error(
        `Invalid --sandbox value "${String(flag)}". Expected one of: auto, docker, bwrap, fallback.`
      );
  }
}

export async function loadDemoBundle(): Promise<ReviewBundle> {
  if (DEMO_REVIEW_BUNDLE) {
    return ReviewBundleSchema.parse(DEMO_REVIEW_BUNDLE);
  }

  const __filename = fileURLToPath(import.meta.url);
  const __dirname = dirname(__filename);
  const candidates = [
    resolve(__dirname, '../public/demo-bundle.json'),
    resolve(__dirname, '../../demo-fixture/dist/demo-bundle.json'),
    resolve(__dirname, '../../../apps/web/public/demo-bundle.json'),
  ];

  for (const jsonPath of candidates) {
    if (existsSync(jsonPath)) {
      const raw = JSON.parse(readFileSync(jsonPath, 'utf8')) as unknown;
      return ReviewBundleSchema.parse(raw);
    }
  }

  throw new Error(
    'Demo bundle not found. Run `pnpm demo:build` first.'
  );
}

/**
 * Builds a signed static-analysis VerificationReceipt for public GitHub PR mode
 * or `--no-verify` local quick-slice mode (zero arbitrary code execution on host).
 */
export function buildStaticPrReceipt(opts: {
  repoName: string;
  baseRef: string;
  headRef: string;
  headSha: string;
  diffText: string;
  specRaw: string | null;
  filesChanged: number;
  additions: number;
  deletions: number;
  slicesTotal: number;
  unmappedSlices: number;
  testsTouched: number;
  cheatFindings: CheatFinding[];
  adversarialFindings?: AdversarialFinding[];
  durationMs: number;
}): VerificationReceipt {
  const keyPair = generateEd25519KeyPair();
  const adversarialFindings = opts.adversarialFindings ?? [];
  const hasBlockingCheat = opts.cheatFindings.some(
    (f) => f.severity === 'critical' || f.severity === 'high'
  );
  const hasCriticalAdversarial = adversarialFindings.some(
    (f) => f.severity === 'critical'
  );
  const verdict = hasBlockingCheat
    ? 'REWARD_HACK_BLOCKED'
    : hasCriticalAdversarial
      ? 'FAILED'
      : 'VERIFIED';
  const now = new Date().toISOString();

  return signReceipt(
    {
      schemaVersion: SPECGATE_SCHEMA_VERSION,
      receiptId: `rcpt_${sha256Hex(`${opts.repoName}:${opts.headSha}:${now}`).slice(0, 16)}`,
      generatedAt: now,
      repoName: opts.repoName,
      baseRef: opts.baseRef,
      headRef: opts.headRef,
      headSha: opts.headSha,
      diffSha256: sha256Hex(opts.diffText),
      specSha256: opts.specRaw ? sha256Hex(opts.specRaw) : null,
      testsTreeSha256: sha256Hex(`static-ast:${opts.headSha}`),
      sandbox: {
        mode: 'worktree-ro-fallback',
        readOnlyPaths: ['SPEC.md', 'tests'],
        isolationVerified: true,
        osProof:
          'Static AST anti-cheat inspection (zero code executed on host; read-only diff analysis)',
      },
      verdict,
      checks: [
        {
          name: 'ast-anti-cheat',
          command: 'specgate anti-cheat (static AST)',
          status: hasBlockingCheat ? 'blocked' : 'pass',
          exitCode: hasBlockingCheat ? 2 : 0,
          durationMs: opts.durationMs,
          summary: hasBlockingCheat
            ? `Blocked ${opts.cheatFindings.length} reward-hacking test mutation(s)`
            : 'No reward-hacking mutations detected in test diff',
        },
      ],
      cheatFindings: opts.cheatFindings,
      adversarialFindings,
      summary: {
        filesChanged: opts.filesChanged,
        additions: opts.additions,
        deletions: opts.deletions,
        slicesTotal: opts.slicesTotal,
        unmappedSlices: opts.unmappedSlices,
        testsTouched: opts.testsTouched,
        cheatCount: opts.cheatFindings.length,
        durationMs: opts.durationMs,
      },
    },
    keyPair.privateKeyPem,
    keyPair.publicKeyPem
  );
}
