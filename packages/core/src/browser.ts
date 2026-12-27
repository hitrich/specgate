/**
 * Browser-safe entrypoint (`@specgate/core/browser`):
 * Zero `node:*` imports — safe to import directly in Next.js 15 Client Components.
 */
export * from './schema.js';
export * from './canonical.js';
export * from './spec-parser.js';
export * from './markdown.js';
export * from './webcrypto.js';
