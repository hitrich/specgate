#!/usr/bin/env node
/**
 * Syncs static demo & cockpit artifacts across the SpecGate workspace:
 *   1. packages/demo-fixture/dist/demo-bundle.json -> apps/web/public/demo-bundle.json
 *   2. packages/demo-fixture/dist/demo-bundle.json -> apps/web/out/demo-bundle.json (when out/ exists)
 *   3. apps/web/out/                               -> packages/cli/public/
 *
 * Flags:
 *   --strict     Fail if required source artifacts are missing (CI/release builds)
 *   --demo-only  Only sync demo-bundle.json -> apps/web/public (pre-web-build step)
 */
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const repoRoot = resolve(__dirname, '..');
const strict = process.argv.includes('--strict');
const demoOnly = process.argv.includes('--demo-only');

function countFiles(dir) {
  let count = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      count += countFiles(full);
    } else if (entry.isFile()) {
      count += 1;
    }
  }
  return count;
}

let missing = false;

// 1. Sync demo-bundle.json -> apps/web/public/demo-bundle.json
const demoSrc = resolve(repoRoot, 'packages/demo-fixture/dist/demo-bundle.json');
const webPublicDir = resolve(repoRoot, 'apps/web/public');
const webDemoDest = resolve(webPublicDir, 'demo-bundle.json');
const webOutDir = resolve(repoRoot, 'apps/web/out');
const webOutDemoDest = resolve(webOutDir, 'demo-bundle.json');

if (existsSync(demoSrc)) {
  if (existsSync(resolve(repoRoot, 'apps/web'))) {
    mkdirSync(webPublicDir, { recursive: true });
    copyFileSync(demoSrc, webDemoDest);
    const bytes = statSync(webDemoDest).size;
    console.log(
      `[sync-demo] Copied demo-bundle.json (${bytes.toLocaleString()} bytes) -> apps/web/public/demo-bundle.json`
    );
  }
  if (!demoOnly && existsSync(webOutDir)) {
    copyFileSync(demoSrc, webOutDemoDest);
    const bytes = statSync(webOutDemoDest).size;
    console.log(
      `[sync-demo] Refreshed demo-bundle.json (${bytes.toLocaleString()} bytes) -> apps/web/out/demo-bundle.json`
    );
  }
} else {
  const msg = `[sync-demo] Skipping demo bundle copy: ${demoSrc} not found (run pnpm demo:build first)`;
  if (strict) {
    console.error(msg);
    missing = true;
  } else {
    console.warn(msg);
  }
}

// 2. Sync apps/web/out -> packages/cli/public
const cliPublicDir = resolve(repoRoot, 'packages/cli/public');

if (!demoOnly) {
  if (existsSync(webOutDir)) {
    rmSync(cliPublicDir, { recursive: true, force: true });
    mkdirSync(cliPublicDir, { recursive: true });
    cpSync(webOutDir, cliPublicDir, { recursive: true });
    const fileCount = countFiles(cliPublicDir);
    console.log(
      `[sync-demo] Synced apps/web/out (${fileCount} files) -> packages/cli/public`
    );
  } else {
    const msg = `[sync-demo] Skipping web export sync: ${webOutDir} not found (run pnpm --filter ./apps/web build first)`;
    if (strict) {
      console.error(msg);
      missing = true;
    } else {
      console.warn(msg);
    }
  }
}

if (missing) {
  process.exit(1);
}
