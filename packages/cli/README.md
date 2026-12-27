# specgate

Local-first **Spec-to-Delta AI PR Review Cockpit** and **OS-Sandboxed Split-Brain Verifier**.

- **Intent Slicing**: Partitions large multi-file PRs into `SPEC.md`-anchored Intent Slices and isolates unmapped scope creep first.
- **Split-Brain OS Isolation**: Executes untouched base-branch tests inside kernel read-only mounts (`bwrap --ro-bind` / `docker --mount readonly` / `chmod 0444+hash` fallback).
- **Deterministic AST Anti-Cheat**: Catches deleted/weakened assertions, skipped tests, lowered thresholds, hardcoded bypasses, and mutated fixtures across TypeScript and Python (`50/50 TP`, `0/15 FP`).
- **Tamper-Evident Ed25519 Receipts**: Signs RFC 8785 canonical JSON receipts verifiable offline (`specgate receipt verify`) and live in-browser via WebCrypto.

## Quickstart

```bash
# Launch the 22-file Billing/Auth demo PR #482 on http://localhost:4173
npx specgate demo

# Slice & verify your current local git repository
npx specgate review

# Inspect any public GitHub PR URL without OAuth (zero host code execution)
npx specgate review https://github.com/owner/repo/pull/123

# Run OS split-brain verification in CI and emit a signed VERIFICATION_RECEIPT.json
# Exit codes: 0 = VERIFIED, 2 = REWARD_HACK_BLOCKED, 1 = FAILED
npx specgate verify --sandbox auto --out VERIFICATION_RECEIPT.json --markdown

# Verify any Ed25519 receipt offline
npx specgate receipt verify VERIFICATION_RECEIPT.json
```

## Documentation

See the full repository documentation, architecture, and 65-case benchmark at [github.com/hitrich/specgate](https://github.com/hitrich/specgate).

## License

MIT
