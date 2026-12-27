# SpecGate Specification (`SPEC.md`)

> Dogfooded product & security specification for **SpecGate** — the local-first Spec-to-Delta AI PR Review Cockpit and OS-Sandboxed Split-Brain Verifier.

## 1. Intent Slicing & Spec Alignment

### SG-01: Deterministic Spec-to-Delta Intent Slicing (MUST)
SpecGate MUST parse `SPEC.md` clauses (including GitHub `spec-kit` and standard Markdown specs) and partition any unified git diff into ordered, semantic `IntentSlice` units mapped to `SpecClause` IDs.
- [ ] Every diff hunk MUST be assigned to exactly one `IntentSlice`, with zero dropped lines or silently omitted files.
- [ ] Unmapped changes that do not trace back to any `SPEC.md` clause MUST be isolated into `unmapped_scope` slices and surfaced first for human review.
- [ ] File hints: `packages/core/src/spec-parser.ts`, `packages/slicer/src/index.ts`, `packages/slicer/src/diff-parser.ts`.

## 2. OS-Sandboxed Verification & Anti-Cheat

### SG-02: OS-Enforced Read-Only Test & Spec Isolation (INVARIANT)
Verification MUST execute against an isolated view of the repository where `SPEC.md`, test suites, and test fixtures are mounted read-only at the OS boundary (`docker-ro`, `bwrap-ro`, or locked `worktree-ro-fallback`).
- [ ] Any attempt during verification to mutate read-only test or spec paths MUST fail at the OS layer (`EROFS` or `EACCES`) and record concrete `osProof` in the receipt.
- [ ] Verifier runs MUST NEVER modify the developer's active git working tree or stage index mutations.
- [ ] File hints: `packages/verifier/src/sandbox.ts`, `packages/verifier/src/index.ts`.

### SG-03: AST-Based Anti-Cheat & Reward-Hacking Detection (INVARIANT)
SpecGate MUST statically inspect test and fixture diffs to detect coding-agent reward-hacking patterns before declaring a PR verified.
- [ ] MUST detect `deleted_assertion`, `weakened_assertion`, `skipped_test`, `lowered_threshold`, `mutated_fixture`, `hardcoded_bypass`, and `readonly_violation` across TypeScript/JavaScript and Python test suites.
- [ ] Any critical or high `CheatFinding` MUST force the receipt verdict to `REWARD_HACK_BLOCKED` and record exact `beforeSnippet` and `afterSnippet` proof.
- [ ] File hints: `packages/verifier/src/anti-cheat.ts`, `packages/core/src/schema.ts`.

### SG-04: Context-Isolated Adversarial Spec-Invariant Verification (MUST)
SpecGate MUST evaluate PR deltas against `SPEC.md` invariants (`priority: 'invariant'`) in an isolated pass independent of the coding agent's conversation history.
- [ ] MUST surface cross-file security and scope-creep regressions (such as auth bypasses or unrequested debug overrides) as structured `AdversarialFinding` records linked to `specClauseId`.
- [ ] File hints: `packages/verifier/src/adversarial.ts`, `packages/verifier/src/index.ts`.

## 3. Cryptographic Provenance & Receipts

### SG-05: Tamper-Evident Ed25519 Verification Receipts (INVARIANT)
Every verification run MUST emit a canonical RFC-8785-compatible `VerificationReceipt` signed with an `Ed25519` keypair and bound to `diffSha256`, `specSha256`, and `testsTreeSha256`.
- [ ] `verifyReceiptSignature` MUST reject any 1-bit modification to the receipt payload, SHA-256 digest, public key, or signature.
- [ ] Receipts MUST include both `publicKeyPem` and 32-byte `publicKeyRawBase64` so browsers can verify signatures client-side via WebCrypto `crypto.subtle` with zero server trust.
- [ ] File hints: `packages/core/src/canonical.ts`, `packages/core/src/receipt.ts`, `packages/core/src/webcrypto.ts`.

## 4. Developer Interfaces & Benchmarking

### SG-06: Local-First CLI & GitHub PR Evidence Export (MUST)
`npx specgate review` MUST operate 100% locally against git refs or GitHub PR diffs, launch the interactive cockpit, and export paste-ready GitHub PR Markdown summaries via `renderPrMarkdownSummary`.
- [ ] Must support non-interactive CI verification mode returning non-zero exit codes when verdict is `REWARD_HACK_BLOCKED` or `FAILED`.
- [ ] File hints: `packages/cli/src/cli.ts`, `packages/core/src/markdown.ts`.

### SG-07: Linear-Grade Interactive Review Cockpit (MUST)
The web cockpit (`apps/web`) MUST render semantic intent slices, highlight `REWARD_HACK_BLOCKED` and `unmapped_scope` slices above verified work, and verify Ed25519 receipt signatures live in the browser.
- [ ] Keyboard-first navigation across slices, hunks, and spec clauses MUST maintain responsive layout and zero unexpected layout shift.
- [ ] File hints: `apps/web/src/app/page.tsx`, `apps/web/src/components/*.tsx`.

### SG-08: Reproducible Reward-Hacking Benchmark & Demo Corpus (SHOULD)
SpecGate SHOULD ship a realistic multi-file PR demo fixture and a reproducible 50-case reward-hacking mutation corpus with benign refactor controls to verify precision and recall.
- [ ] Benchmark documentation SHOULD report exact detection metrics without synthetic hardcoding.
- [ ] File hints: `packages/demo-fixture/src/index.ts`, `packages/demo-fixture/src/benchmark-corpus.ts`, `docs/benchmark.md`.
