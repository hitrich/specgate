import { basename, resolve } from 'node:path';
import pc from 'picocolors';
import {
  parseSpecMarkdown,
  renderPrMarkdownSummary,
  type ReviewBundle,
} from '@specgate/core';
import {
  buildIntentSlices,
  buildReviewBundle,
  loadGitHubPrSource,
  loadLocalGitSource,
  parseGitHubPrUrl,
  parseUnifiedDiff,
} from '@specgate/slicer';
import {
  runAdversarialVerifier,
  scanDiffForCheating,
  verifyRepository,
} from '@specgate/verifier';
import {
  buildStaticPrReceipt,
  loadDemoBundle,
  mapSandboxCliFlag,
  type SandboxCliFlag,
} from '../adapters.js';
import { formatReviewBundleSummary } from '../format.js';
import { openInBrowser } from '../open-browser.js';
import { startCockpitServer, type CockpitServerHandle } from '../server.js';

export interface ReviewCommandOptions {
  cwd?: string;
  base?: string;
  head?: string;
  spec?: string;
  port?: number;
  open?: boolean;
  demo?: boolean;
  verify?: boolean;
  adversarial?: boolean;
  sandbox?: SandboxCliFlag;
  check?: string;
  json?: boolean;
  markdown?: boolean;
  staticDir?: string;
}

export async function resolveReviewBundle(
  prUrl: string | undefined,
  options: ReviewCommandOptions
): Promise<ReviewBundle> {
  if (options.demo) {
    return loadDemoBundle();
  }

  if (prUrl) {
    const startedAt = Date.now();
    const parsedUrl = parseGitHubPrUrl(prUrl);
    if (!parsedUrl) {
      throw new Error(
        `Invalid GitHub PR URL: "${prUrl}". Expected format: https://github.com/<owner>/<repo>/pull/<number>`
      );
    }

    const source = await loadGitHubPrSource(prUrl, {
      token: process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN,
    });
    const parsedDiff = parseUnifiedDiff(source.diffText);
    const cheatFindings = scanDiffForCheating(parsedDiff.hunks, {
      newFiles: source.fileContents,
    });
    const specClauses = source.specRaw ? parseSpecMarkdown(source.specRaw) : [];

    let adversarialFindings: ReviewBundle['receipt']['adversarialFindings'] = [];
    if (options.adversarial) {
      const adv = await runAdversarialVerifier({
        specRaw: source.specRaw,
        diffText: source.diffText,
        ciLogs:
          cheatFindings.length > 0
            ? `Static AST anti-cheat detected ${cheatFindings.length} finding(s).`
            : 'Static AST anti-cheat: 0 findings (GitHub PR read-only mode).',
      });
      if (!adv.executed) {
        process.stderr.write(
          `${pc.yellow('Warning:')} Adversarial invariant verification was skipped: ${
            adv.skippedReason ?? 'no API key configured'
          }\n`
        );
      }
      adversarialFindings = adv.findings;
    }

    const previewSlices = buildIntentSlices({
      parsedDiff,
      specClauses,
      cheatFindings,
      adversarialFindings,
      fileContents: source.fileContents,
    });

    const receipt = buildStaticPrReceipt({
      repoName: source.repoFullName ?? `${parsedUrl.owner}/${parsedUrl.repo}`,
      baseRef: source.baseBranch,
      headRef: source.headBranch,
      headSha: source.headSha ?? `pr-${parsedUrl.prNumber}`,
      diffText: source.diffText,
      specRaw: source.specRaw,
      filesChanged: parsedDiff.stats.filesChanged,
      additions: parsedDiff.stats.additions,
      deletions: parsedDiff.stats.deletions,
      slicesTotal: previewSlices.length,
      unmappedSlices: previewSlices.filter((s) => s.status === 'unmapped_scope').length,
      testsTouched: parsedDiff.files.filter((f) => f.isTestFile).length,
      cheatFindings,
      adversarialFindings,
      durationMs: Math.max(1, Date.now() - startedAt),
    });

    return buildReviewBundle({
      mode: 'github-pr',
      title: source.title,
      author: source.author,
      baseBranch: source.baseBranch,
      headBranch: source.headBranch,
      prNumber: source.prNumber ?? parsedUrl.prNumber,
      prUrl: source.prUrl ?? prUrl,
      diffText: source.diffText,
      specPath: source.specPath,
      specRaw: source.specRaw,
      specClauses,
      fileContents: source.fileContents,
      receipt,
    });
  }

  const repoDir = resolve(options.cwd ?? process.cwd());
  const source = await loadLocalGitSource({
    repoDir,
    baseRef: options.base,
    headRef: options.head,
    specPath: options.spec,
  });

  const parsedDiff = parseUnifiedDiff(source.diffText);
  const specClauses = source.specRaw ? parseSpecMarkdown(source.specRaw) : [];
  const shouldRunFullVerify = options.verify !== false;
  const preferredSandbox = mapSandboxCliFlag(options.sandbox) ?? 'auto';

  let receipt;
  if (shouldRunFullVerify) {
    const preCheat = scanDiffForCheating(parsedDiff.hunks, {
      newFiles: source.fileContents,
    });
    const preSlices = buildIntentSlices({
      parsedDiff,
      specClauses,
      cheatFindings: preCheat,
      fileContents: source.fileContents,
    });

    const verifyResult = await verifyRepository({
      repoDir,
      baseRef: options.base ?? source.baseBranch,
      headRef: options.head ?? source.headBranch,
      specPath: options.spec ?? source.specPath ?? undefined,
      preferredSandbox,
      adversarial: Boolean(options.adversarial),
      commands: options.check
        ? [{ name: 'check', command: options.check }]
        : undefined,
      slicesTotal: preSlices.length,
      unmappedSlices: preSlices.filter((s) => s.status === 'unmapped_scope').length,
    });
    if (options.adversarial && !verifyResult.adversarial.executed) {
      process.stderr.write(
        `${pc.yellow('Warning:')} Adversarial invariant verification was skipped: ${
          verifyResult.adversarial.skippedReason ?? 'no API key configured'
        }\n`
      );
    }
    receipt = verifyResult.receipt;
  } else {
    const startedAt = Date.now();
    const cheatFindings = scanDiffForCheating(parsedDiff.hunks, {
      newFiles: source.fileContents,
    });
    let adversarialFindings: ReviewBundle['receipt']['adversarialFindings'] = [];
    if (options.adversarial) {
      const adv = await runAdversarialVerifier({
        specRaw: source.specRaw,
        diffText: source.diffText,
        ciLogs:
          cheatFindings.length > 0
            ? `Static AST anti-cheat detected ${cheatFindings.length} finding(s).`
            : 'Static AST anti-cheat: 0 findings (--no-verify mode).',
      });
      if (!adv.executed) {
        process.stderr.write(
          `${pc.yellow('Warning:')} Adversarial invariant verification was skipped: ${
            adv.skippedReason ?? 'no API key configured'
          }\n`
        );
      }
      adversarialFindings = adv.findings;
    }
    const previewSlices = buildIntentSlices({
      parsedDiff,
      specClauses,
      cheatFindings,
      adversarialFindings,
      fileContents: source.fileContents,
    });
    receipt = buildStaticPrReceipt({
      repoName: basename(repoDir) || 'local-repo',
      baseRef: source.baseBranch,
      headRef: source.headBranch,
      headSha: source.headSha ?? 'HEAD',
      diffText: source.diffText,
      specRaw: source.specRaw,
      filesChanged: parsedDiff.stats.filesChanged,
      additions: parsedDiff.stats.additions,
      deletions: parsedDiff.stats.deletions,
      slicesTotal: previewSlices.length,
      unmappedSlices: previewSlices.filter((s) => s.status === 'unmapped_scope').length,
      testsTouched: parsedDiff.files.filter((f) => f.isTestFile).length,
      cheatFindings,
      adversarialFindings,
      durationMs: Math.max(1, Date.now() - startedAt),
    });
  }

  return buildReviewBundle({
    mode: 'local',
    title: source.title,
    author: source.author,
    baseBranch: source.baseBranch,
    headBranch: source.headBranch,
    diffText: source.diffText,
    specPath: source.specPath,
    specRaw: source.specRaw,
    specClauses,
    fileContents: source.fileContents,
    receipt,
  });
}

export async function runReviewCommand(
  prUrl: string | undefined,
  options: ReviewCommandOptions
): Promise<{ bundle: ReviewBundle; server?: CockpitServerHandle }> {
  const bundle = await resolveReviewBundle(prUrl, options);

  if (options.json) {
    process.stdout.write(`${JSON.stringify(bundle, null, 2)}\n`);
    return { bundle };
  }

  if (options.markdown) {
    process.stdout.write(`${renderPrMarkdownSummary(bundle)}\n`);
    return { bundle };
  }

  const handle = await startCockpitServer({
    bundle,
    port: options.port ?? 4173,
    staticDir: options.staticDir,
    onVerify:
      !options.demo && !prUrl
        ? () => resolveReviewBundle(undefined, { ...options, verify: true })
        : undefined,
  });

  process.stdout.write(formatReviewBundleSummary(bundle));
  process.stdout.write(
    `${pc.bold(pc.green('SpecGate Cockpit'))} listening at ${pc.underline(pc.cyan(handle.url))}\n`
  );
  process.stdout.write(pc.dim('Press Ctrl+C to stop the local server.\n'));

  if (options.open !== false) {
    openInBrowser(handle.url);
  }

  return { bundle, server: handle };
}
