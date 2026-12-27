# SpecGate Architecture

> Local-first Spec-to-Delta AI PR Review Cockpit & OS-Sandboxed Split-Brain Verifier.

## 1. Problem Statement & Threat Model

Autonomous coding agents routinely produce 15–40 file pull requests that pass CI by quietly altering the verifier instead of fixing the code: deleting or weakening assertions (`toBe(1999)` → `toBeGreaterThan(0)`), marking failing specs `.skip` / `@pytest.mark.xfail`, loosening numeric tolerances, mutating golden fixtures, or smuggling unrequested debug bypasses across unrelated modules.

SpecGate enforces **split-brain verification** with three independent layers of defense:

1. **OS-Boundary Read-Only Isolation (`@specgate/verifier`)** — The verification runner never trusts the coding agent's workspace or its edits to `SPEC.md` / test suites. It materializes an isolated detached git worktree, restores test and spec paths verbatim from `baseRef`, and executes checks with test/spec directories mounted read-only at the OS boundary (`bwrap --ro-bind` on Linux, `docker run --mount ...,readonly` via Docker, or `0444/0555` + cryptographic pre/post tree hashing as fallback).
2. **Deterministic Static Anti-Cheat AST Analysis (`@specgate/verifier`)** — Independently parses unified diffs and changed test files using the TypeScript Compiler API (`ts.createSourceFile`) and a structural Python analyzer to detect `deleted_assertion`, `weakened_assertion`, `skipped_test`, `lowered_threshold`, `mutated_fixture`, `hardcoded_bypass`, and `readonly_violation` patterns, emitting exact line numbers and before/after proof snippets.
3. **Context-Isolated Adversarial Spec-Invariant Verification (`@specgate/verifier`)** — Evaluates the raw `SPEC.md`, unified diff, and CI logs in a stateless pass that is physically blind to the coding agent's reasoning transcript, specifically hunting for cross-file invariant violations and unmapped scope creep.

```
┌────────────────────────────────────────────────────────────────────────────┐
│                           Developer / CI Runner                            │
│  `npx specgate review`  |  `npx specgate verify`  |  `specgate receipt`    │
└──────────────┬───────────────────────────────────────┬─────────────────────┘
               │                                       │
               ▼                                       ▼
┌──────────────────────────────┐        ┌────────────────────────────────────┐
│  @specgate/slicer            │        │  @specgate/verifier                │
│  1. Parse SPEC.md (core)     │        │  1. Detached git worktree          │
│  2. Parse unified diff       │        │  2. Restore tests/ & SPEC.md       │
│  3. TS/Python AST call-graph │        │     verbatim from baseRef          │
│  4. Spec-to-delta clustering │        │  3. AST anti-cheat scan            │
│  5. Isolate unmapped_scope   │        │  4. OS RO sandbox exec:            │
│     & reward_hack slices     │        │     bwrap --ro-bind | docker --ro  │
└──────────────┬───────────────┘        │  5. Context-isolated adversarial   │
               │                        │     invariant check (optional)     │
               │                        │  6. Sign Ed25519 receipt (core)    │
               └──────────────┬─────────┴──────────────┬─────────────────────┘
                              ▼                        ▼
               ┌─────────────────────────────────────────────────────────────┐
               │              @specgate/core (Shared Contract)               │
               │  Zod ReviewBundle + VerificationReceipt + RFC 8785 JCS      │
               │  Ed25519 sign/verify (Node crypto + browser WebCrypto)      │
               └──────────────────────────────┬──────────────────────────────┘
                                              │
               ┌──────────────────────────────┴──────────────────────────────┐
               ▼                                                             ▼
┌────────────────────────────────────────┐   ┌───────────────────────────────┐
│  Local Cockpit (`localhost:4173`)      │   │  GitHub PR Markdown Evidence  │
│  Static Next.js 15 app (`apps/web`)    │   │  Verdict badge, OS RO proof,  │
│  Live WebCrypto Ed25519 verification   │   │  slices table, Ed25519 keyId  │
└────────────────────────────────────────┘   └───────────────────────────────┘
```

---

## 2. Monorepo Package Boundaries

| Package | Responsibility | Runtime Surface |
| :--- | :--- | :--- |
| `@specgate/core` | Zod schemas (`ReviewBundle`, `VerificationReceipt`, `IntentSlice`, `SpecClause`, findings), `SPEC.md` parser, RFC 8785 canonical JSON, Node & WebCrypto Ed25519 signing/verification, PR Markdown renderer | Node 22+ & Browser (`@specgate/core/browser`, zero `node:*` imports) |
| `@specgate/verifier` | Detached split-brain git worktree controller, `bwrap-ro` / `docker-ro` / `worktree-ro-fallback` sandbox runner, TS/Python AST anti-cheat engine, context-isolated adversarial verifier, receipt orchestrator | Node 22+ (CLI / CI) |
| `@specgate/slicer` | Unified diff parser, TS/Python AST symbol & import graph builder, Spec-to-Delta intent clustering, unmapped-scope isolation, local git & zero-OAuth public GitHub PR loaders | Node 22+ (CLI / CI) |
| `@specgate/demo-fixture` | Authentic 22-file FastAPI + React Billing/Auth migration PR with planted reward-hacking & auth-bypass failures + 50-case anti-cheat benchmark corpus | Node 22+ & static JSON export |
| `specgate` (`packages/cli`) | Zero-DB CLI (`review`, `verify`, `demo`, `receipt verify`) and local `localhost:4173` HTTP server bundling static cockpit assets and JSON API endpoints | Node 22+ |
| `apps/web` | Static-exported Next.js 15 cockpit with CodeMirror 6 diff viewer, intent slice rail, spec drawer, and client-side WebCrypto Ed25519 receipt verification | Static SPA / Browser |

---

## 3. OS Split-Brain Sandbox Architecture

### 3.1 Detached Worktree + Base Test Restoration
Before running any check command, `@specgate/verifier` creates an isolated detached git worktree under the OS temporary directory at `headRef` (applying uncommitted working-tree changes when `headRef === 'WORKTREE'`). It then restores all protected paths (`SPEC.md`, `tests/`, `__tests__/`, `*.spec.*`, `*.test.*`, `test_*.py`, `conftest.py`, fixtures/snapshots) verbatim from `baseRef`, guaranteeing:

- The developer's active git working tree and staging index are never modified.
- Untrusted agent edits to tests or specs cannot execute during verification.
- `testsTreeSha256` deterministically hashes the exact untouched base test/spec tree.

### 3.2 Sandbox Modes & OS Proof
| Mode | Mechanism | OS Isolation Proof |
| :--- | :--- | :--- |
| `bwrap-ro` (Linux native) | `bwrap --bind <worktree> /work --ro-bind <roPath> /work/<rel> ... --chdir /work -- sh -c <cmd>` | Kernel mount namespace rejects writes to protected paths with `EROFS` (`Read-only file system`). |
| `docker-ro` (macOS / Linux) | `docker run --rm -v <worktree>:/work --mount type=bind,source=<roPath>,target=/work/<rel>,readonly -w /work <image> sh -c <cmd>` | Container bind-mount enforces read-only VFS flag (`EROFS` / `Read-only file system`). |
| `worktree-ro-fallback` | Recursively sets protected paths to `0444` (files) / `0555` (dirs), runs an explicit write probe confirming `EACCES`/`EPERM`, executes checks, and verifies cryptographic pre/post `testsTreeSha256` equality before restoring permissions and cleaning up. | Filesystem permission probe (`EACCES`) + cryptographic tree hash invariance. |

Every verification run embeds `sandbox.mode`, `sandbox.readOnlyPaths`, `sandbox.isolationVerified`, and the concrete `sandbox.osProof` string inside the signed `VerificationReceipt`.

---

## 4. AST Call-Graph Spec-to-Delta Slicing

Flat alphabetical diffs bury high-risk changes inside boilerplate and force reviewers to reconstruct intent mentally across 20+ files. `@specgate/slicer` partitions the unified diff deterministically:

1. **Unified Diff Parsing**: Extracts every `FlatFile` and `DiffHunk` with exact `oldLine`/`newLine` coordinates, language classification, rename handling, and `isTestFile`/`isSpecFile` flags.
2. **AST Symbol & Import Graph**: Uses the TypeScript Compiler API (`ts.createSourceFile`) for `.ts/.tsx/.js/.jsx` and a structural analyzer for Python (`def`, `async def`, `class`, FastAPI `@router.*`, imports) to annotate every hunk with the exact symbols modified and build file-to-file dependency edges.
3. **Affinity Clustering & Spec Scoring**: Groups connected files via import edges, shared symbols, test-to-source pairing, and feature-directory cohesion, then scores clusters against `SpecClause` records (`fileHints`, `keywords`, title/body tokens).
4. **Risk-First Triage Partitioning**:
   - **Reward-Hack Slices (`status: 'reward_hack'`)**: Hunks linked to AST anti-cheat findings receive risk score `95–100` and surface directly at the top of the review cockpit.
   - **Unmapped Scope Creep (`status: 'unmapped_scope'`)**: Hunks with no strong affinity to any `SPEC.md` clause — or flagged by an adversarial invariant violation — are isolated under `"Unmapped Scope Creep — Review First!"` (`riskScore: 85–95`).
   - **Spec-Aligned Slices (`verified` / `needs_review` / `failed`)**: Ordered deterministically with explicit `specClauseIds`, `rationale`, `relatedTestFiles`, and `checkNames`.

---

## 5. Cryptographic Verification Receipts (RFC 8785 + Ed25519)

Every `VerificationReceipt` (`schemaVersion: "1.0.0"`) binds:
- `diffSha256` — SHA-256 of the exact reviewed unified diff.
- `specSha256` — SHA-256 of `SPEC.md` (or `null` when absent).
- `testsTreeSha256` — SHA-256 of the untouched base test/spec tree.
- `sandbox`, `verdict`, `checks`, `cheatFindings`, `adversarialFindings`, and `summary`.

### Canonical Serialization & Dual-Runtime Verification
1. The receipt object without the `signature` field is serialized using `canonicalizeJson()` (`packages/core/src/canonical.ts`), which implements RFC 8785 (JCS) recursive UTF-16 lexicographic key sorting, `-0` normalization, and rejection of non-finite numbers and circular references.
2. `payloadSha256` is computed as `SHA-256(UTF8(canonicalJson))`.
3. The Ed25519 signature (`signatureBase64`) is computed over `UTF8(canonicalJson)` using Node's built-in `node:crypto` (zero external crypto dependencies).
4. Both `publicKeyPem` (SPKI PEM) and `publicKeyRawBase64` (exact 32-byte raw Ed25519 public key) are embedded in `receipt.signature`:
   - CLI / Node (`verifyReceiptSignature`) checks canonical SHA-256, PEM ↔ raw key equivalence, and Ed25519 signature validity.
   - Browser (`verifyReceiptSignatureWebCrypto` via `@specgate/core/browser`) imports `publicKeyRawBase64` via `crypto.subtle.importKey('raw', ..., { name: 'Ed25519' })` and verifies the signature directly in the browser with zero server trust.

Any 1-bit modification to the payload, `payloadSha256`, public key, or signature invalidates the receipt.

---

## 6. Local Cockpit Server (`packages/cli`)

`specgate review` starts a lightweight, zero-database HTTP server bound strictly to `127.0.0.1` (default port `4173`). All `POST /api/*` routes enforce `Content-Type: application/json`, reject cross-site (`Sec-Fetch-Site: cross-site`) and non-loopback/mismatched-port `Origin` headers with `403`, never emit CORS `Access-Control-Allow-Origin` headers, and disallow HTTP request `baseUrl` overrides (preventing CSRF/SSRF exfiltration of local API keys or diffs):

| Endpoint | Method | Behavior |
| :--- | :--- | :--- |
| `/` & static assets | `GET` | Serves the statically exported Next.js 15 cockpit (`packages/cli/public` or `apps/web/out`). |
| `/api/health` | `GET` | Returns server status, mode, and bundle readiness metadata. |
| `/api/bundle` | `GET` | Returns the active Zod-validated `ReviewBundle` JSON. |
| `/api/receipt` | `GET` | Returns the active signed `VerificationReceipt` JSON. |
| `/api/markdown` | `GET` | Returns the paste-ready GitHub PR Markdown evidence table (`text/markdown`). |
| `/api/verify` | `POST` | Re-runs verification (or verifies a posted receipt payload) and returns updated verification status/receipt. |
| `/api/adversarial` | `POST` | Runs the context-isolated adversarial invariant verifier against `specRaw`, unified diff, and CI logs (re-signing the active receipt when new findings are returned; gracefully skips with `executed: false` if no API key is configured). |
| `/api/slice/:id/verify` | `POST` | Toggles/records reviewer verification state (`verifiedByUser`) for slice `:id` in session memory and returns the updated slice. |

---

## 7. Known Limitations & Honest Engineering Boundaries

1. **Key Trust / PKI**: Local CLI runs generate ephemeral or workspace-local Ed25519 signing keys. A valid signature proves tamper-evidence since generation and matches `keyId`, but establishing organizational signer identity in CI requires pinning trusted CI public keys (e.g., via KMS, Sigstore, or repo policy).
2. **Fallback Sandbox Privilege Boundary**: On hosts without Linux `bwrap` or Docker, `worktree-ro-fallback` relies on POSIX `0444`/`0555` file permissions plus pre/post `testsTreeSha256` hashing. A malicious process running as the same UID could `chmod` files back during execution (though post-run hash mismatch would still catch any net change). Use `bwrap-ro` or `docker-ro` for strict kernel-enforced read-only isolation.
3. **Static Anti-Cheat Scope**: AST anti-cheat scanning covers TypeScript/JavaScript (`ts.createSourceFile`) and Python test suites with high precision, but cannot detect semantic logic bugs inside production code that leave tests untouched — that is the role of the OS-sandboxed test suite and the adversarial invariant pass.
4. **Public GitHub PR Mode Rate Limits**: `specgate review <pr-url>` works without OAuth using unauthenticated GitHub REST API requests (subject to GitHub's 60 req/hr IP rate limit unless `GITHUB_TOKEN` is exported in the environment).
5. **Adversarial Pass Determinism**: Unlike the deterministic AST anti-cheat engine and OS sandbox, the optional `--adversarial` LLM pass is probabilistic and requires an explicit model API key (`OPENAI_API_KEY` or `ANTHROPIC_API_KEY`).
