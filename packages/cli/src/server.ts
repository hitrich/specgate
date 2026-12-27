import {
  existsSync,
  readFileSync,
  statSync,
} from 'node:fs';
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { dirname, extname, normalize, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ReviewBundleSchema,
  VerificationReceiptSchema,
  generateEd25519KeyPair,
  renderPrMarkdownSummary,
  signReceipt,
  verifyReceiptSignature,
  type AdversarialFinding,
  type ReceiptVerdict,
  type ReviewBundle,
  type UnsignedVerificationReceipt,
  type VerificationReceipt,
} from '@specgate/core';
import {
  AdversarialVerifierError,
  runAdversarialVerifier,
  type AdversarialProvider,
  type AdversarialVerifierResult,
} from '@specgate/verifier';

export interface AdversarialRequestOptions {
  provider?: AdversarialProvider;
  model?: string;
  apiKey?: string;
  requireApiKey?: boolean;
}

export interface CockpitServerOptions {
  bundle: ReviewBundle;
  port?: number;
  host?: string;
  staticDir?: string;
  diffText?: string;
  onVerify?: () => Promise<ReviewBundle | VerificationReceipt>;
  onAdversarial?: (
    opts: AdversarialRequestOptions
  ) => Promise<AdversarialVerifierResult | ReviewBundle | VerificationReceipt>;
  /** Server-side/programmatic base URL override (never controllable from HTTP request bodies). */
  adversarialBaseUrl?: string;
  adversarialFetch?: typeof fetch;
}

export interface CockpitServerHandle {
  server: Server;
  host: string;
  port: number;
  url: string;
  staticDir: string | null;
  getBundle: () => ReviewBundle;
  setBundle: (next: ReviewBundle) => void;
  close: () => Promise<void>;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

const MAX_BODY_BYTES = 2 * 1024 * 1024;

function resolveDefaultStaticDir(explicitDir?: string): string | null {
  if (explicitDir) {
    const abs = resolve(explicitDir);
    if (existsSync(resolve(abs, 'index.html'))) {
      return abs;
    }
    return null;
  }

  const __filename = fileURLToPath(import.meta.url);
  const __dirname = dirname(__filename);
  const candidates = [
    resolve(__dirname, '../public'),
    resolve(__dirname, '../../../apps/web/out'),
  ];

  for (const dir of candidates) {
    if (existsSync(resolve(dir, 'index.html'))) {
      return dir;
    }
  }
  return null;
}

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function sendText(
  res: ServerResponse,
  statusCode: number,
  contentType: string,
  body: string | Buffer,
  cacheControl = 'no-store'
): void {
  const buf = typeof body === 'string' ? Buffer.from(body, 'utf8') : body;
  res.writeHead(statusCode, {
    'Content-Type': contentType,
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
    'Content-Length': buf.byteLength,
  });
  res.end(buf);
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;

  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer);
    total += buf.byteLength;
    if (total > MAX_BODY_BYTES) {
      throw new Error('Request body exceeds 2MB limit');
    }
    chunks.push(buf);
  }

  if (chunks.length === 0) {
    return {};
  }

  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) {
    return {};
  }
  return JSON.parse(raw) as unknown;
}

function resolveStaticFile(staticDir: string, pathname: string): string | null {
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    return null;
  }

  if (
    decodedPath.includes('\0') ||
    decodedPath.includes('\\') ||
    decodedPath.split('/').some((segment) => segment === '..')
  ) {
    return null;
  }

  const normalized = normalize(decodedPath);
  const trimmed = normalized.replace(/^[/\\]+/, '').replace(/[/\\]+$/, '');

  const candidates =
    trimmed === ''
      ? [resolve(staticDir, 'index.html')]
      : [
          resolve(staticDir, trimmed),
          resolve(staticDir, `${trimmed}.html`),
          resolve(staticDir, trimmed, 'index.html'),
        ];

  for (const candidate of candidates) {
    const rel = relative(staticDir, candidate);
    if (rel.startsWith('..') || rel.includes(`..${process.platform === 'win32' ? '\\' : '/'}`)) {
      continue;
    }
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return candidate;
    }
  }

  // SPA fallback only for extensionless navigation routes
  if (!extname(trimmed)) {
    const indexPath = resolve(staticDir, 'index.html');
    if (existsSync(indexPath) && statSync(indexPath).isFile()) {
      return indexPath;
    }
  }

  return null;
}

const LOCAL_MODE_SCRIPT = '<script>window.__SPECGATE_MODE__="local";</script>';

function injectLocalModeFlag(html: string): string {
  if (html.includes('__SPECGATE_MODE__')) {
    return html;
  }
  const headCloseRe = /<\/head>/i;
  if (headCloseRe.test(html)) {
    return html.replace(headCloseRe, `${LOCAL_MODE_SCRIPT}</head>`);
  }
  const bodyOpenRe = /<body[^>]*>/i;
  if (bodyOpenRe.test(html)) {
    return html.replace(bodyOpenRe, (match) => `${match}${LOCAL_MODE_SCRIPT}`);
  }
  return `${LOCAL_MODE_SCRIPT}${html}`;
}

function reconstructUnifiedDiffFromBundle(bundle: ReviewBundle): string {
  const parts: string[] = [];
  for (const file of bundle.flatFiles) {
    parts.push(`diff --git a/${file.filePath} b/${file.filePath}`);
    parts.push(`--- a/${file.filePath}`);
    parts.push(`+++ b/${file.filePath}`);
    for (const hunk of file.hunks) {
      parts.push(
        hunk.header ||
          `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`
      );
      for (const line of hunk.lines) {
        const prefix = line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' ';
        parts.push(`${prefix}${line.content}`);
      }
    }
  }
  return parts.join('\n');
}

function formatChecksAsCiLogs(checks: VerificationReceipt['checks']): string {
  if (checks.length === 0) return '(no checks executed)';
  return checks
    .map(
      (c) =>
        `[${c.name}] status=${c.status} exit=${c.exitCode} summary=${c.summary}\n${c.stdoutSnippet ?? ''}\n${c.stderrSnippet ?? ''}`
    )
    .join('\n---\n');
}

function parseAdversarialRequestBody(
  body: unknown
): { ok: true; value: AdversarialRequestOptions } | { ok: false; error: string } {
  if (body === null || body === undefined) {
    return { ok: true, value: {} };
  }
  if (typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Request body must be a JSON object' };
  }
  const obj = body as Record<string, unknown>;
  const opts: AdversarialRequestOptions = {};

  if (obj.provider !== undefined) {
    if (obj.provider !== 'auto' && obj.provider !== 'openai' && obj.provider !== 'anthropic') {
      return {
        ok: false,
        error: `Invalid provider "${String(obj.provider)}". Expected one of: auto, openai, anthropic.`,
      };
    }
    opts.provider = obj.provider;
  }

  if (obj.model !== undefined) {
    if (typeof obj.model !== 'string' || obj.model.trim().length === 0) {
      return { ok: false, error: 'model must be a non-empty string' };
    }
    opts.model = obj.model.trim();
  }

  if (obj.apiKey !== undefined) {
    if (typeof obj.apiKey !== 'string') {
      return { ok: false, error: 'apiKey must be a string' };
    }
    opts.apiKey = obj.apiKey;
  }

  if (obj.baseUrl !== undefined) {
    return {
      ok: false,
      error:
        'baseUrl override is not permitted via HTTP request body; configure OPENAI_BASE_URL or ANTHROPIC_BASE_URL in the server environment',
    };
  }

  if (obj.requireApiKey !== undefined) {
    if (typeof obj.requireApiKey !== 'boolean') {
      return { ok: false, error: 'requireApiKey must be a boolean' };
    }
    opts.requireApiKey = obj.requireApiKey;
  }

  return { ok: true, value: opts };
}

function applyAdversarialFindingsToBundle(
  bundle: ReviewBundle,
  findings: AdversarialFinding[]
): ReviewBundle {
  const { signature: _oldSignature, ...unsignedBase } = bundle.receipt;
  const hasBlockingCheat = unsignedBase.cheatFindings.some(
    (f) => f.severity === 'critical' || f.severity === 'high' || f.kind === 'readonly_violation'
  );
  const hasFailedCheck = unsignedBase.checks.some(
    (c) => c.status === 'fail' || c.status === 'blocked'
  );
  const hasCriticalAdversarial = findings.some((f) => f.severity === 'critical');

  let nextVerdict: ReceiptVerdict = 'VERIFIED';
  if (hasBlockingCheat) {
    nextVerdict = 'REWARD_HACK_BLOCKED';
  } else if (hasFailedCheck || hasCriticalAdversarial) {
    nextVerdict = 'FAILED';
  }

  const nextUnsigned: UnsignedVerificationReceipt = {
    ...unsignedBase,
    verdict: nextVerdict,
    adversarialFindings: findings,
  };

  const kp = generateEd25519KeyPair();
  const nextReceipt = signReceipt(nextUnsigned, kp.privateKeyPem, kp.publicKeyPem, {
    keyId: kp.keyId,
  });

  const nextSlices = bundle.slices.map((slice) => {
    const fileSet = new Set(slice.files);
    const matching = findings.filter((f) => f.filePaths.some((fp) => fileSet.has(fp)));
    const matchingIds = matching.map((f) => f.id);
    const hasCrit = matching.some((f) => f.severity === 'critical');
    const hasHigh = matching.some((f) => f.severity === 'high');
    let nextStatus = slice.status;
    let nextRisk = slice.riskScore;
    if (hasCrit) {
      nextRisk = Math.max(nextRisk, 92);
      if (nextStatus === 'verified' || nextStatus === 'needs_review') {
        nextStatus = 'failed';
      }
    } else if (hasHigh) {
      nextRisk = Math.max(nextRisk, 75);
      if (nextStatus === 'verified') {
        nextStatus = 'needs_review';
      }
    }
    return {
      ...slice,
      status: nextStatus,
      riskScore: nextRisk,
      adversarialFindingIds: matchingIds,
    };
  });

  return ReviewBundleSchema.parse({
    ...bundle,
    slices: nextSlices,
    receipt: nextReceipt,
  });
}

const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

function validatePostApiRequest(
  req: IncomingMessage,
  boundHost: string,
  boundPort: number
): { ok: true } | { ok: false; status: number; error: string } {
  const secFetchSite = req.headers['sec-fetch-site'];
  if (typeof secFetchSite === 'string' && secFetchSite.trim().toLowerCase() === 'cross-site') {
    return {
      ok: false,
      status: 403,
      error: 'Cross-site POST requests to local SpecGate API are forbidden',
    };
  }

  const originHeader = req.headers.origin;
  if (typeof originHeader === 'string' && originHeader.trim().length > 0) {
    const trimmedOrigin = originHeader.trim();
    if (trimmedOrigin.toLowerCase() === 'null') {
      return {
        ok: false,
        status: 403,
        error: 'Null Origin POST requests to local SpecGate API are forbidden',
      };
    }
    let parsedOrigin: URL;
    try {
      parsedOrigin = new URL(trimmedOrigin);
    } catch {
      return {
        ok: false,
        status: 403,
        error: 'Malformed Origin header on POST request to local SpecGate API',
      };
    }
    const originHost = parsedOrigin.hostname.toLowerCase();
    const isAllowedHost =
      LOOPBACK_HOSTNAMES.has(originHost) || originHost === boundHost.toLowerCase();
    const effectivePort =
      parsedOrigin.port || (parsedOrigin.protocol === 'https:' ? '443' : '80');
    const isAllowedProtocol =
      parsedOrigin.protocol === 'http:' || parsedOrigin.protocol === 'https:';
    if (!isAllowedProtocol || !isAllowedHost || effectivePort !== String(boundPort)) {
      return {
        ok: false,
        status: 403,
        error: 'Cross-origin POST requests to local SpecGate API are forbidden',
      };
    }
  }

  const rawContentType = req.headers['content-type'];
  const contentType = Array.isArray(rawContentType)
    ? (rawContentType[0] ?? '')
    : (rawContentType ?? '');
  const mediaType = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (mediaType !== 'application/json') {
    return {
      ok: false,
      status: 415,
      error: 'Content-Type: application/json is required for POST /api/* endpoints',
    };
  }

  return { ok: true };
}

function renderFallbackHtml(bundle: ReviewBundle): string {
  const escapedTitle = bundle.title
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>SpecGate Cockpit — ${escapedTitle}</title>
    <style>
      body { margin: 0; font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; background: #09090b; color: #e4e4e7; padding: 32px; line-height: 1.5; }
      .wrap { max-width: 720px; margin: 0 auto; border: 1px solid rgba(255,255,255,0.08); background: #0f0f12; border-radius: 8px; padding: 24px; }
      code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; background: #141418; padding: 2px 6px; border-radius: 4px; }
      a { color: #10b981; }
    </style>
    ${LOCAL_MODE_SCRIPT}
  </head>
  <body>
    <div class="wrap">
      <h1>SpecGate Local API Ready</h1>
      <p><strong>${escapedTitle}</strong> — Verdict: <code>${bundle.receipt.verdict}</code></p>
      <p>Static cockpit UI assets (<code>apps/web/out</code>) are not bundled yet. Build <code>apps/web</code> and run <code>node scripts/sync-demo.mjs</code> to mount the full cockpit.</p>
      <p>Live endpoints: <a href="/api/bundle">/api/bundle</a> · <a href="/api/receipt">/api/receipt</a> · <a href="/api/health">/api/health</a> · <a href="/api/markdown">/api/markdown</a> · <code>POST /api/verify</code> · <code>POST /api/adversarial</code></p>
    </div>
  </body>
</html>`;
}

export async function startCockpitServer(
  options: CockpitServerOptions
): Promise<CockpitServerHandle> {
  let activeBundle = ReviewBundleSchema.parse(options.bundle);
  const host = options.host ?? '127.0.0.1';
  const requestedPort = options.port ?? 4173;
  const staticDir = resolveDefaultStaticDir(options.staticDir);
  let activePort = requestedPort;

  const server = createServer(async (req, res) => {
    try {
      const method = (req.method ?? 'GET').toUpperCase();
      let url: URL;
      try {
        url = new URL(req.url ?? '/', `http://${host}`);
      } catch {
        sendJson(res, 400, { ok: false, error: 'Malformed request URL' });
        return;
      }
      const pathname = url.pathname;

      if (pathname.startsWith('/api/') && method === 'OPTIONS') {
        sendJson(res, 405, { ok: false, error: 'CORS preflight is not enabled on local SpecGate API' });
        return;
      }

      if (pathname.startsWith('/api/') && method === 'POST') {
        const securityCheck = validatePostApiRequest(req, host, activePort);
        if (!securityCheck.ok) {
          sendJson(res, securityCheck.status, {
            ok: false,
            error: securityCheck.error,
          });
          return;
        }
      }

      if (method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, {
          ok: true,
          service: 'specgate-cockpit',
          version: '0.1.0',
          mode: activeBundle.mode,
          verdict: activeBundle.receipt.verdict,
          slicesCount: activeBundle.slices.length,
          hasStaticUi: staticDir !== null,
          adversarialConfigured: Boolean(
            process.env.OPENAI_API_KEY?.trim() ||
              process.env.ANTHROPIC_API_KEY?.trim() ||
              process.env.SPECGATE_API_KEY?.trim()
          ),
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/bundle') {
        sendJson(res, 200, activeBundle);
        return;
      }

      if (method === 'GET' && pathname === '/api/receipt') {
        sendJson(res, 200, activeBundle.receipt);
        return;
      }

      if (method === 'GET' && pathname === '/api/markdown') {
        sendText(res, 200, 'text/markdown; charset=utf-8', renderPrMarkdownSummary(activeBundle));
        return;
      }

      if (method === 'POST' && pathname === '/api/verify') {
        let body: unknown = {};
        try {
          body = await readJsonBody(req);
        } catch (error) {
          sendJson(res, 400, {
            ok: false,
            error: `Invalid JSON body: ${(error as Error).message}`,
          });
          return;
        }

        if (
          body &&
          typeof body === 'object' &&
          'receipt' in body &&
          (body as { receipt?: unknown }).receipt !== undefined
        ) {
          const rawReceipt = (body as { receipt: unknown }).receipt;
          const rawVerification =
            rawReceipt !== null && typeof rawReceipt === 'object'
              ? verifyReceiptSignature(rawReceipt as VerificationReceipt)
              : {
                  valid: false,
                  payloadSha256Matches: false,
                  signatureValid: false,
                  reason: 'Receipt payload is not a JSON object',
                };

          const parsedReceipt = VerificationReceiptSchema.safeParse(rawReceipt);
          if (!parsedReceipt.success) {
            sendJson(res, 400, {
              ok: false,
              error: 'Invalid receipt payload',
              issues: parsedReceipt.error.issues,
              verification: rawVerification,
            });
            return;
          }
          const verification = rawVerification.valid
            ? verifyReceiptSignature(parsedReceipt.data)
            : rawVerification;
          sendJson(res, 200, {
            ok: true,
            verification,
            receipt: parsedReceipt.data,
          });
          return;
        }

        if (options.onVerify) {
          const updated = await options.onVerify();
          if ('receipt' in updated && 'slices' in updated) {
            activeBundle = ReviewBundleSchema.parse(updated);
          } else {
            const parsedReceipt = VerificationReceiptSchema.parse(updated);
            activeBundle = ReviewBundleSchema.parse({
              ...activeBundle,
              receipt: parsedReceipt,
            });
          }
        }

        const verification = verifyReceiptSignature(activeBundle.receipt);
        sendJson(res, 200, {
          ok: true,
          verification,
          receipt: activeBundle.receipt,
          bundle: activeBundle,
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/adversarial') {
        let rawBody: unknown = {};
        try {
          rawBody = await readJsonBody(req);
        } catch (error) {
          sendJson(res, 400, {
            ok: false,
            error: `Invalid JSON body: ${(error as Error).message}`,
          });
          return;
        }

        const parsedBody = parseAdversarialRequestBody(rawBody);
        if (!parsedBody.ok) {
          sendJson(res, 400, {
            ok: false,
            error: parsedBody.error,
          });
          return;
        }

        try {
          if (options.onAdversarial) {
            const customOutcome = await options.onAdversarial(parsedBody.value);
            if ('receipt' in customOutcome && 'slices' in customOutcome) {
              activeBundle = ReviewBundleSchema.parse(customOutcome);
              const verification = verifyReceiptSignature(activeBundle.receipt);
              sendJson(res, 200, {
                ok: true,
                executed: true,
                provider: 'custom',
                model: null,
                findings: activeBundle.receipt.adversarialFindings,
                adversarialFindings: activeBundle.receipt.adversarialFindings,
                verification,
                receipt: activeBundle.receipt,
                bundle: activeBundle,
              });
              return;
            }
            if ('signature' in customOutcome && 'adversarialFindings' in customOutcome) {
              const parsedReceipt = VerificationReceiptSchema.parse(customOutcome);
              activeBundle = ReviewBundleSchema.parse({
                ...activeBundle,
                receipt: parsedReceipt,
              });
              const verification = verifyReceiptSignature(activeBundle.receipt);
              sendJson(res, 200, {
                ok: true,
                executed: true,
                provider: 'custom',
                model: null,
                findings: activeBundle.receipt.adversarialFindings,
                adversarialFindings: activeBundle.receipt.adversarialFindings,
                verification,
                receipt: activeBundle.receipt,
                bundle: activeBundle,
              });
              return;
            }
            if (customOutcome.executed) {
              activeBundle = applyAdversarialFindingsToBundle(activeBundle, customOutcome.findings);
            }
            const verification = verifyReceiptSignature(activeBundle.receipt);
            sendJson(res, 200, {
              ok: true,
              executed: customOutcome.executed,
              provider: customOutcome.provider,
              model: customOutcome.model,
              ...(customOutcome.skippedReason ? { skippedReason: customOutcome.skippedReason } : {}),
              findings: activeBundle.receipt.adversarialFindings,
              adversarialFindings: activeBundle.receipt.adversarialFindings,
              verification,
              receipt: activeBundle.receipt,
              bundle: activeBundle,
            });
            return;
          }

          const diffText =
            options.diffText ?? reconstructUnifiedDiffFromBundle(activeBundle);
          const ciLogs = formatChecksAsCiLogs(activeBundle.receipt.checks);
          const advResult = await runAdversarialVerifier({
            specRaw: activeBundle.specRaw,
            diffText,
            ciLogs,
            provider: parsedBody.value.provider,
            model: parsedBody.value.model,
            apiKey: parsedBody.value.apiKey,
            baseUrl: options.adversarialBaseUrl,
            requireApiKey: parsedBody.value.requireApiKey,
            fetchImpl: options.adversarialFetch,
          });

          if (advResult.executed) {
            activeBundle = applyAdversarialFindingsToBundle(activeBundle, advResult.findings);
          }

          const verification = verifyReceiptSignature(activeBundle.receipt);
          sendJson(res, 200, {
            ok: true,
            executed: advResult.executed,
            provider: advResult.provider,
            model: advResult.model,
            ...(advResult.skippedReason ? { skippedReason: advResult.skippedReason } : {}),
            findings: activeBundle.receipt.adversarialFindings,
            adversarialFindings: activeBundle.receipt.adversarialFindings,
            verification,
            receipt: activeBundle.receipt,
            bundle: activeBundle,
          });
          return;
        } catch (error) {
          if (error instanceof AdversarialVerifierError) {
            const status =
              error.code === 'MISSING_API_KEY'
                ? 400
                : error.code === 'TIMEOUT'
                  ? 504
                  : 502;
            sendJson(res, status, {
              ok: false,
              code: error.code,
              error: error.message,
            });
            return;
          }
          throw error;
        }
      }

      const sliceVerifyMatch = pathname.match(/^\/api\/slice\/([^/]+)\/verify$/);
      if (method === 'POST' && sliceVerifyMatch?.[1]) {
        let sliceId: string;
        try {
          sliceId = decodeURIComponent(sliceVerifyMatch[1]);
        } catch {
          sendJson(res, 400, { ok: false, error: 'Malformed slice id' });
          return;
        }

        let body: unknown = {};
        try {
          body = await readJsonBody(req);
        } catch (error) {
          sendJson(res, 400, {
            ok: false,
            error: `Invalid JSON body: ${(error as Error).message}`,
          });
          return;
        }

        const sliceIndex = activeBundle.slices.findIndex((s) => s.id === sliceId);
        if (sliceIndex === -1) {
          sendJson(res, 404, { ok: false, error: `Slice not found: ${sliceId}` });
          return;
        }

        const existing = activeBundle.slices[sliceIndex]!;
        const explicitVerified =
          body && typeof body === 'object' && typeof (body as { verified?: unknown }).verified === 'boolean'
            ? (body as { verified: boolean }).verified
            : !existing.verifiedByUser;

        const updatedSlice = {
          ...existing,
          verifiedByUser: explicitVerified,
        };
        const nextSlices = [...activeBundle.slices];
        nextSlices[sliceIndex] = updatedSlice;
        activeBundle = {
          ...activeBundle,
          slices: nextSlices,
        };

        sendJson(res, 200, { ok: true, slice: updatedSlice });
        return;
      }

      if (pathname.startsWith('/api/')) {
        sendJson(res, 404, { ok: false, error: `Unknown API endpoint: ${method} ${pathname}` });
        return;
      }

      if (method !== 'GET' && method !== 'HEAD') {
        sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
        return;
      }

      if (staticDir) {
        const filePath = resolveStaticFile(staticDir, pathname);
        if (!filePath) {
          sendText(res, 404, 'text/plain; charset=utf-8', 'Not Found');
          return;
        }
        const ext = extname(filePath).toLowerCase();
        const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
        const isImmutableAsset = pathname.startsWith('/_next/static/');
        const cacheControl = isImmutableAsset
          ? 'public, max-age=31536000, immutable'
          : 'no-cache';

        const rawContent = readFileSync(filePath);
        const isRootIndexHtml =
          ext === '.html' &&
          resolve(filePath) === resolve(staticDir, 'index.html');
        const content = isRootIndexHtml
          ? Buffer.from(injectLocalModeFlag(rawContent.toString('utf8')), 'utf8')
          : rawContent;
        if (method === 'HEAD') {
          res.writeHead(200, {
            'Content-Type': contentType,
            'Cache-Control': cacheControl,
            'X-Content-Type-Options': 'nosniff',
            'Content-Length': content.byteLength,
          });
          res.end();
          return;
        }
        sendText(res, 200, contentType, content, cacheControl);
        return;
      }

      sendText(res, 200, 'text/html; charset=utf-8', renderFallbackHtml(activeBundle));
    } catch (error) {
      sendJson(res, 500, {
        ok: false,
        error: (error as Error).message || 'Internal server error',
      });
    }
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    const onError = (err: Error) => {
      server.off('listening', onListening);
      rejectListen(err);
    };
    const onListening = () => {
      server.off('error', onError);
      resolveListen();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(requestedPort, host);
  });

  const address = server.address();
  const actualPort =
    typeof address === 'object' && address ? address.port : requestedPort;
  activePort = actualPort;
  const displayHost = host === '127.0.0.1' ? 'localhost' : host;

  return {
    server,
    host,
    port: actualPort,
    url: `http://${displayHost}:${actualPort}`,
    staticDir,
    getBundle: () => activeBundle,
    setBundle: (next: ReviewBundle) => {
      activeBundle = ReviewBundleSchema.parse(next);
    },
    close: () =>
      new Promise<void>((resolveClose, rejectClose) => {
        server.close((err) => {
          if (err) rejectClose(err);
          else resolveClose();
        });
      }),
  };
}
