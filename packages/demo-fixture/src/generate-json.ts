import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ReviewBundleSchema,
  verifyReceiptSignature,
  verifyReceiptSignatureWebCrypto,
} from '@specgate/core';
import { DEMO_PR_MARKDOWN_SUMMARY, buildDemoReviewBundle } from './index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export async function generateDemoArtifacts(outDir = __dirname): Promise<{
  bundlePath: string;
  markdownPath: string;
}> {
  const bundle = ReviewBundleSchema.parse(buildDemoReviewBundle());

  const nodeVerify = verifyReceiptSignature(bundle.receipt);
  if (!nodeVerify.valid) {
    throw new Error(`Node Ed25519 verification failed: ${nodeVerify.reason ?? 'unknown'}`);
  }

  const webCryptoVerify = await verifyReceiptSignatureWebCrypto(bundle.receipt);
  if (!webCryptoVerify.valid) {
    throw new Error(
      `WebCrypto Ed25519 verification failed: ${webCryptoVerify.reason ?? 'unknown'}`,
    );
  }

  mkdirSync(outDir, { recursive: true });
  const bundlePath = resolve(outDir, 'demo-bundle.json');
  const markdownPath = resolve(outDir, 'demo-pr-comment.md');

  writeFileSync(bundlePath, `${JSON.stringify(bundle, null, 2)}\n`, 'utf8');
  writeFileSync(markdownPath, `${DEMO_PR_MARKDOWN_SUMMARY}\n`, 'utf8');

  return { bundlePath, markdownPath };
}

// Run when invoked directly via `node dist/generate-json.js`
const invokedDirectly =
  process.argv[1] !== undefined && resolve(process.argv[1]) === __filename;

if (invokedDirectly) {
  generateDemoArtifacts()
    .then(({ bundlePath, markdownPath }) => {
      console.log(`Generated signed demo bundle: ${bundlePath}`);
      console.log(`Generated PR markdown summary: ${markdownPath}`);
    })
    .catch((err: unknown) => {
      console.error('Failed to generate demo artifacts:', err);
      process.exitCode = 1;
    });
}
