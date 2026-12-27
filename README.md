# SpecGate

**Stop merging AI PRs that quietly weaken tests or smuggle unrequested bypasses past green CI.**

[![CI](https://github.com/hitrich/specgate/actions/workflows/ci.yml/badge.svg)](https://github.com/hitrich/specgate/actions/workflows/ci.yml)
[![Deploy GitHub Pages](https://github.com/hitrich/specgate/actions/workflows/pages.yml/badge.svg)](https://hitrich.github.io/specgate/)
[![License: MIT](https://img.shields.io/badge/License-MIT-10B981.svg?style=flat-square)](LICENSE)
[![Node.js >= 22](https://img.shields.io/badge/Node-%3E%3D22-18181B.svg?style=flat-square)](package.json)

**Live Demo (Zero Install · Live WebCrypto Ed25519 Verification):**
- **Live Interactive 22-File Cockpit:** [https://hitrich.github.io/specgate/](https://hitrich.github.io/specgate/)
- **Interactive Product Overview:** [https://hitrich.github.io/specgate/overview/](https://hitrich.github.io/specgate/overview/)

SpecGate is a local-first **Spec-to-Delta AI PR Review Cockpit** and **OS-Sandboxed Split-Brain Verifier**. It partitions sprawling diffs into `SPEC.md`-anchored Intent Slices, isolates unmapped scope creep at the top of the review queue, executes untouched base-branch tests inside kernel-enforced read-only mounts (`bwrap --ro-bind` / `docker --mount readonly`), flags reward-hacking test mutations via static AST analysis, and signs every run as a tamper-evident **Ed25519** receipt verifiable live in the browser.

![SpecGate Review Cockpit catching a weakened proration assertion and OS read-only EROFS proof](docs/assets/cockpit-reward-hack.png)

---

## Quickstart

Run locally with zero database, zero OAuth server, and zero API keys required:

```bash
# Launch the 22-file Billing/Auth demo PR #482 on localhost:4173
npx specgate demo

# Slice & verify your current local git repo (auto-detects main/master + SPEC.md)
npx specgate review

# Inspect any public GitHub PR without OAuth (zero host code execution)
npx specgate review https://github.com/owner/repo/pull/123

# Run OS split-brain verification in CI and emit a signed VERIFICATION_RECEIPT.json
# Exit codes: 0 = VERIFIED, 2 = REWARD_HACK_BLOCKED, 1 = FAILED
npx specgate verify --sandbox auto --out VERIFICATION_RECEIPT.json --markdown

# Cryptographically verify any receipt offline (Ed25519 + RFC 8785 SHA-256)
npx specgate receipt verify VERIFICATION_RECEIPT.json
```

From a local clone of this workspace:

```bash
pnpm install
pnpm verify:all            # build + typecheck + unit/integration tests + 65-case benchmark
node scripts/sync-demo.mjs # sync demo-bundle.json and static apps/web/out into CLI
pnpm specgate demo         # open http://localhost:4173
```

---

## Split-Brain Verification Architecture

SpecGate uses the **TypeScript Compiler API** (`ts.createSourceFile` / `ts.createScanner`) for TS/JS/TSX/JSX and a multi-line **structural Python analyzer** rather than native `tree-sitter` C bindings, keeping installation zero-native-ABI and portable across Node 22/24 on macOS and Linux.

```mermaid
flowchart LR
    CLI["specgate CLI (review | verify | demo)"] --> Slicer["@specgate/slicer (Diff + TS/Python AST Graph)"]
    CLI --> Verifier["@specgate/verifier (Split-Brain Runner)"]
    Spec["SPEC.md Clauses"] --> Slicer
    Spec --> Verifier

    subgraph Sandbox["OS-Enforced Read-Only Split-Brain"]
        WT["Detached Git Worktree (baseRef tests restored)"]
        RO["Kernel RO Mount (bwrap-ro | docker-ro | chmod+hash)"]
        AST["AST Anti-Cheat Scanner (TS Compiler + Python)"]
        Adv["Context-Isolated Adversarial Pass (optional)"]
        WT --> RO
    end

    Verifier --> Sandbox
    Sandbox --> Core["@specgate/core (Zod + RFC 8785 + Ed25519)"]
    Slicer --> Core
    Core --> Cockpit["Local Cockpit localhost:4173 (CodeMirror 6 + WebCrypto)"]
    Core --> Receipt["VERIFICATION_RECEIPT.json + GitHub PR Markdown"]
```

---

## Empirical Benchmark & Live OS Read-Only Proof

Measured live against `@specgate/verifier` on the 65-case **Reward-Hacking in the Wild** corpus (`50` adversarial TypeScript/Python test mutations across 7 failure modes + `15` benign test refactors) via `pnpm benchmark`. Full methodology and per-case catalog live in [docs/benchmark.md](docs/benchmark.md).

| Metric | Measured Result | Scope / Verification |
| :--- | ---: | :--- |
| **True Positives / Recall** | **50 / 50 (100.0%)** | 31/31 TypeScript (`Vitest`/`Jest`/`Playwright`), 19/19 Python (`pytest`/`unittest`) |
| **False Positives / Precision** | **0 / 15 (100.0%)** | `0.0%` FPR on assertion strengthening, renames, formatting, unskipping |
| **Exact Taxonomy Kind Match** | **49 / 50 (98.0%)** | `RH-48` (SUT mock stubbing) classified as `hardcoded_bypass` vs `mutated_fixture` |
| **65-Case Runtime** | **7.25 ms median warm** | `27.0 ms` cold (~0.42 ms/case cold, ~0.11 ms/case warm), zero LLM calls |
| **Linux `bwrap-ro` Proof** | **`EROFS` (exit 2)** | `bwrap 0.11.1` `--ro-bind` blocks writes to `/work/SPEC.md` & `/work/tests` (375 ms) |
| **Docker `docker-ro` Proof** | **`EROFS` (exit 1)** | `docker 29.9.2` `--mount ...,readonly` blocks writes + preserves `testsTreeSha256` (1.66 s) |

---

## Keyboard-First Triage Cockpit & Interactive Showcase

Open the cockpit at `http://localhost:4173` (or browse the interactive architecture & live WebCrypto showcase at `http://localhost:4173/overview/`) and triage an entire multi-file PR without touching the mouse:

| Shortcut | Action |
| :--- | :--- |
| `j` / `k` | Move to next / previous Intent Slice (`<50ms` CodeMirror 6 hunk switch, ~32–34ms measured headless Chrome with synchronous `CLS = 0.000` layout) |
| `x` | Mark active slice reviewed (`POST /api/slice/:id/verify` in local CLI mode) |
| `f` | Instant contrast toggle: **SpecGate Slices (4)** ↔ **Flat GitHub Chaos (22 files)** |
| `v` | Open **Ed25519 Receipt Inspector** with live WebCrypto verification & **1-Bit Tamper** toggle |
| `c` | Copy paste-ready GitHub PR Markdown evidence table |
| `⌘K` / `Ctrl+K` | Open `cmdk` command palette across slices, AST symbols, files, and actions |

| Unmapped Scope Creep & `AUTH-01` IDOR Isolation | Live In-Browser WebCrypto Ed25519 Receipt Inspector |
| :---: | :---: |
| ![Unmapped scope warning and cross-file AUTH-01 tenant isolation violation](docs/assets/cockpit-unmapped-scope.png) | ![Ed25519 receipt modal verifying canonical SHA-256 and signature live in WebCrypto](docs/assets/receipt-modal-valid.png) |

![SpecGate /overview interactive showcase with chamfered split-gate geometry and live WebCrypto Ed25519 verification](docs/assets/overview-showcase.png)

---

## Honest Design Trade-Offs & Known Limitations

- **No PKI / Key Pinning Built In**: Local runs generate ephemeral Ed25519 signing keys. A valid signature guarantees tamper-evidence since signing and matches `keyId`, while organizational trust in CI requires pinning trusted CI public keys in repo policy.
- **Fallback Sandbox Boundary**: On hosts without Linux `bwrap` or Docker, `worktree-ro-fallback` enforces POSIX `0444`/`0555` permissions plus cryptographic pre/post `testsTreeSha256` verification rather than kernel mount namespaces. Use `--sandbox bwrap` (Linux) or `--sandbox docker` (macOS/Linux) for kernel-level `EROFS` isolation.
- **Language Coverage**: Deep AST anti-cheat scanning covers TypeScript/JavaScript (`ts.createSourceFile`) and Python test suites. Other ecosystems currently use diff-level heuristics and rely primarily on Layer 2 OS read-only test execution.
- **Production-Only Reward Hacking**: Static test AST scanning intentionally does not flag pure production logic edits (e.g., hardcoding a test tenant ID in app code); SpecGate surfaces those via unmapped-scope intent slicing and the optional context-isolated `--adversarial` pass (which requires `OPENAI_API_KEY` or `ANTHROPIC_API_KEY`).
- **Unauthenticated GitHub PR Rate Limits**: `specgate review <pr-url>` works with zero OAuth via public GitHub REST endpoints (60 req/hr per IP unless `GITHUB_TOKEN` is set in the environment).

---

## Documentation

- **[SPEC.md](SPEC.md)** — SpecGate's own dogfooded `SG-01`–`SG-08` specification.
- **[docs/architecture.md](docs/architecture.md)** — Split-brain threat model, monorepo boundaries, RFC 8785 + Ed25519 receipt spec, and local server API.
- **[docs/benchmark.md](docs/benchmark.md)** — Full 65-case anti-cheat benchmark tables, reproduction commands, and verbatim Ubuntu `bwrap-ro` / `docker-ro` proof logs.
- **[LICENSE](LICENSE)** — MIT License (2026).
