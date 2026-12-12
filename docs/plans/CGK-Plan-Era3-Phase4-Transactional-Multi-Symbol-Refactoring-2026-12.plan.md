---
title: Plan - Feature: Era3 Phase4 Transactional Multi Symbol Refactoring
ticket: local://CGK:CGK-Plan-Era3-Phase4-Transactional-Multi-Symbol-Refactoring-2026-12
status: shipped
branch: codex/era3-phase4-transactional-multi-symbol-refactoring
priority: 
state: 
due: 
appetite: 
version: 2.5
impact: minor
dependsOn: 
devTicketKey: CGK:CGK-Plan-Era3-Phase4-Transactional-Multi-Symbol-Refactoring-2026-12
agent: Codex
worktree: Context-Gatekeeper-MCP
startedAt: 2026-12-12
reviewedBy: Codex
reviewVerdict: pass
reviewModel: gpt-6.3-astra
reviewSession: /root/recheck4
reviewProvenance: session-id
baseBranch: main
reviewFingerprint: bd5ef82edc97133fd5c195d0c4669e462f99a992d9622ec84ce760bc24a2f12a
pr: https://github.com/AaronPG095/ContextPlane/pull/59
---
# Era3 Phase4 Transactional Multi Symbol Refactoring

## Summary

Batch hash-checked symbol edits across files. Restore edited files if verification fails.

## Context

src/tools/edit-symbol.ts:22 validates one edit. src/server.ts:338 exposes it to MCP. docs/ROADMAP.md:75 requests an edit and verify loop.

## Open questions

None

## Acceptance criteria

- [x] AC1: Batch edits preflight all hashes, reject overlaps, update the index and safely roll back failures. verified(test): Vitest test/edit-symbol.test.ts passed all 8 including cross-file edits, stale hashes, overlap and rollback. npm run typecheck passed.
- [x] AC2: Expose edit_symbols and optional verification with a CLI --verify option and regression tests. verified(test): MCP and CLI integration and server tests passed 6/6, including exact source bytes and failed-command rollback. Package smoke and benchmarks passed.
- [x] AC3: Ship 2.5.0 docs and roadmap with passing typecheck, tests and build. verified(test): npm run typecheck and npm test (build plus 233/233 tests in 26 files) passed. Bench and tarball smoke passed for 2.5.0.

## Steps

- [x] Implement transaction and failure tests (AC1) verified(test): Vitest test/edit-symbol.test.ts passed all 8 including cross-file edits, stale hashes, overlap and rollback. npm run typecheck passed.
- [x] Integrate MCP and CLI with verification tests (AC2) verified(test): MCP and CLI integration and server tests passed 6/6, including exact source bytes and failed-command rollback. Package smoke and benchmarks passed.
- [x] Update release metadata and verify (AC3) verified(test): npm run typecheck and npm test (build plus 233/233 tests in 26 files) passed. Bench and tarball smoke passed for 2.5.0.

## Risks

Reject stale inputs before any write. Preserve concurrent changes on rollback and report conflicts.

## Out of scope

Arbitrary command side effects and v3.0 ledger changes.

## Notes

Approved by Aaron: "Agreed. Loop through all remaining work in the roadmap."

Use GPT-6 Luna high for implementation and fixes, Sol medium for planning and Astra medium for demanding independent review.

## Progress log

<!-- One line per session/review, added with `ticket.mjs log` or `ticket.mjs review` -->
- 2026-12-12 10:45 UTC, Codex (review: block): Recheck verifier-rewritten files, explicitly report incomplete rollback, refresh index and assert exact integration output. (model: gpt-6.3-astra)
- 2026-12-12 10:49 UTC, Codex (handoff): Done: Luna high implemented batch editing and addressed Astra medium rollback review. 233 tests, build, typecheck, bench and tarball passed.; Next: Finish independent review and merge after CI. Then start v3.0.; Open: none; Tree: 16 dirty file(s)
- 2026-12-12 10:49 UTC, Codex (review: pass): Verified post-command file and index checks, explicit incomplete rollback paths, exact declarations, docs and all ACs. No outstanding findings. [reviewer: /root/recheck4] (model: gpt-6.3-astra)
