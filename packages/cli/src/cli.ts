#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { Command } from 'commander';
import pc from 'picocolors';
import type { SandboxCliFlag } from './adapters.js';
import { runReceiptVerifyCommand } from './commands/receipt.js';
import { runReviewCommand } from './commands/review.js';
import { runVerifyCommand } from './commands/verify.js';

function parsePort(value: string): number {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 65535) {
    throw new Error(`Invalid port number: "${value}"`);
  }
  return parsed;
}

export function createProgram(): Command {
  const program = new Command();

  program
    .name('specgate')
    .description(
      'Local-first Spec-to-Delta AI PR Review Cockpit & OS-Sandboxed Split-Brain Verifier'
    )
    .version('0.1.0');

  program
    .command('review')
    .description(
      'Review local git changes, a public GitHub PR URL, or the built-in 22-file demo in the local cockpit'
    )
    .argument('[pr-url]', 'Optional public GitHub PR URL (zero OAuth required)')
    .option('--base <ref>', 'Base git ref (default: auto-detected main/master/HEAD~1)')
    .option('--head <ref>', 'Head git ref (default: WORKTREE / HEAD)')
    .option('--spec <path>', 'Path to SPEC.md file')
    .option('--port <number>', 'Local cockpit HTTP port', parsePort, 4173)
    .option('--no-open', 'Do not automatically open the browser')
    .option('--demo', 'Serve the built-in 22-file demo PR bundle', false)
    .option('--verify', 'Run OS-sandboxed verification before opening cockpit', true)
    .option('--no-verify', 'Skip sandboxed execution and run static AST anti-cheat only')
    .option('--adversarial', 'Enable context-isolated adversarial invariant verifier', false)
    .option(
      '--sandbox <mode>',
      'Sandbox mode: auto | docker | bwrap | fallback',
      'auto'
    )
    .option('--check <cmd>', 'Custom verification command inside sandbox')
    .option('--json', 'Print full ReviewBundle JSON to stdout and exit', false)
    .option('--markdown', 'Print GitHub PR Markdown summary to stdout and exit', false)
    .action(async (prUrl: string | undefined, opts) => {
      const { server } = await runReviewCommand(prUrl, {
        base: opts.base,
        head: opts.head,
        spec: opts.spec,
        port: opts.port,
        open: opts.open,
        demo: opts.demo,
        verify: opts.verify,
        adversarial: opts.adversarial,
        sandbox: opts.sandbox as SandboxCliFlag,
        check: opts.check,
        json: opts.json,
        markdown: opts.markdown,
      });

      if (server) {
        const shutdown = async () => {
          await server.close().catch(() => undefined);
          process.exit(0);
        };
        process.once('SIGINT', () => void shutdown());
        process.once('SIGTERM', () => void shutdown());
      }
    });

  program
    .command('demo')
    .description('Launch the flagship 22-file Billing/Auth demo PR on localhost:4173')
    .option('--port <number>', 'Local cockpit HTTP port', parsePort, 4173)
    .option('--no-open', 'Do not automatically open the browser')
    .option('--json', 'Print demo ReviewBundle JSON to stdout and exit', false)
    .option('--markdown', 'Print demo GitHub PR Markdown summary to stdout and exit', false)
    .action(async (opts) => {
      const { server } = await runReviewCommand(undefined, {
        demo: true,
        port: opts.port,
        open: opts.open,
        json: opts.json,
        markdown: opts.markdown,
      });

      if (server) {
        const shutdown = async () => {
          await server.close().catch(() => undefined);
          process.exit(0);
        };
        process.once('SIGINT', () => void shutdown());
        process.once('SIGTERM', () => void shutdown());
      }
    });

  program
    .command('verify')
    .description(
      'Run OS-sandboxed split-brain verification & emit a signed VERIFICATION_RECEIPT.json'
    )
    .option('--base <ref>', 'Base git ref')
    .option('--head <ref>', 'Head git ref')
    .option('--spec <path>', 'Path to SPEC.md file')
    .option(
      '--sandbox <mode>',
      'Sandbox mode: auto | docker | bwrap | fallback',
      'auto'
    )
    .option('--adversarial', 'Enable context-isolated adversarial invariant verifier', false)
    .option('--check <cmd>', 'Custom verification command inside sandbox')
    .option('--out <file>', 'Output path for signed receipt JSON', 'VERIFICATION_RECEIPT.json')
    .option('--markdown', 'Print paste-ready GitHub PR Markdown table', false)
    .option('--json', 'Print signed VerificationReceipt JSON to stdout', false)
    .action(async (opts) => {
      const outcome = await runVerifyCommand({
        base: opts.base,
        head: opts.head,
        spec: opts.spec,
        sandbox: opts.sandbox as SandboxCliFlag,
        adversarial: opts.adversarial,
        check: opts.check,
        out: opts.out,
        markdown: opts.markdown,
        json: opts.json,
      });
      if (outcome.warning) {
        process.stderr.write(`${pc.yellow('Warning:')} ${outcome.warning}\n`);
      }
      process.stdout.write(outcome.output.endsWith('\n') ? outcome.output : `${outcome.output}\n`);
      process.exitCode = outcome.exitCode;
    });

  const receiptCmd = program
    .command('receipt')
    .description('Inspect and cryptographically verify SpecGate receipts');

  receiptCmd
    .command('verify')
    .description('Verify an Ed25519-signed VERIFICATION_RECEIPT.json file')
    .argument('<file>', 'Path to VERIFICATION_RECEIPT.json (or ReviewBundle JSON)')
    .option('--json', 'Print verification result as JSON', false)
    .action((file: string, opts) => {
      const outcome = runReceiptVerifyCommand(file, { json: opts.json });
      process.stdout.write(outcome.output.endsWith('\n') ? outcome.output : `${outcome.output}\n`);
      process.exitCode = outcome.exitCode;
    });

  return program;
}

export async function runCli(argv: string[] = process.argv): Promise<void> {
  const program = createProgram();
  try {
    await program.parseAsync(argv);
  } catch (error) {
    process.stderr.write(`${pc.red('Error:')} ${(error as Error).message}\n`);
    process.exitCode = 1;
  }
}

function isDirectInvocation(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    const resolvedEntry = pathToFileURL(realpathSync(entry)).href;
    const resolvedSelf = pathToFileURL(realpathSync(new URL(import.meta.url))).href;
    return resolvedEntry === resolvedSelf;
  } catch {
    return false;
  }
}

if (isDirectInvocation()) {
  void runCli(process.argv);
}
