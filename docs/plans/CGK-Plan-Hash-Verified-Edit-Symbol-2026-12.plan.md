---
title: Plan - Feature: Hash-Verified AST Symbol Editing (v1.8)
status: shipped
agent: Codex
targetVersion: "1.8"
ticket: local://CGK:CGK-Plan-Hash-Verified-Edit-Symbol-2026-12
devTicketKey: CGK:CGK-Plan-Hash-Verified-Edit-Symbol-2026-12
branch: feat/v1.8-hash-verified-edit-symbol
worktree: Context-Gatekeeper-MCP
startedAt: 2026-12-08
reviewedBy: Codex
reviewVerdict: pass
reviewSession: codex-v1.8-reviewer
reviewProvenance: session-id
baseBranch: main
reviewFingerprint: eedca4096395031450c4ed4c29055b827e80b57d670b253d56809f0567b6afd2
pr: https://github.com/AaronPG095/ContextPlane/pull/52
---

## Summary
Implement Phase 8 (`v1.8`) of the ContextPlane Next-Era Roadmap: add hash-verified AST symbol replacement (`edit_symbol`) with immediate single-file re-indexing, while keeping `tools/list` under `900` `o200k_base` tokens.

## Acceptance criteria
- [x] `read_symbol` returns a deterministic content hash (or `edit_symbol` verifies expected hash) so stale edits fail closed. verified(test): SHA-256 matches the exact CRLF and Unicode declaration bytes; stale hashes reject without writing.
- [x] `edit_symbol` MCP tool + CLI (`contextplane edit-symbol` or `src/tools/edit-symbol.ts`) replaces the exact AST symbol span, writes the file atomically, and immediately re-indexes that single file in `SymbolStore`. verified(test): Direct and MCP tests confirm atomic declaration replacement, fresh symbol lookup, and no refresh of a changed neighbor.
- [x] `tools/list` serialized schema remains under `900` `o200k_base` tokens. verified(test): Serialized MCP tools/list measured 872 o200k_base tokens; the stdio budget assertion passed.
- [x] Unit/integration tests cover hash mismatch rejection, exact symbol replacement, immediate single-file re-indexing, and `tools/list` `<900` tokens. verified(test): Unit and stdio tests passed for exact replacement, stale and concurrent edits, immediate re-indexing, and token budget.
- [x] `package.json` (and `package-lock.json`) bumped to `1.8.0`, `docs/ROADMAP.md` Phase 8 checked off, and `npm run typecheck && npx vitest run --maxWorkers=2` pass. verified(test): Both manifests are 1.8.0 and Phase 8 is checked. npm run typecheck and npx vitest run --maxWorkers=2 passed (199 tests across 19 files).

## Steps
- [x] Implement hash-verified `edit_symbol` in `src/tools/edit-symbol.ts` with atomic file write and immediate single-file re-indexing.
- [x] Register `edit_symbol` in `src/server.ts` (with accurate `ToolAnnotations`: `readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: false`, `openWorldHint: false`) and keep `tools/list` `<900` tokens.
- [x] Add unit/integration tests for `edit_symbol` (success, hash mismatch, re-indexing, `tools/list` token budget).
- [x] Bump `package.json` / `package-lock.json` to `1.8.0`, check off Phase 8 in `docs/ROADMAP.md`, and run `npm run typecheck && npx vitest run --maxWorkers=2`.

## Risks
- Adding a 7th MCP tool (`edit_symbol`) to `tools/list` must not push `tools/list` over 900 `o200k_base` tokens; keep all tool descriptions ultra-terse.

## Out of scope
- Phase 9+ features (SCIP/LSP enrichment, hybrid semantic retrieval, session context ledger).

## Context
- `src/tools/read-symbol.ts`
- `src/server.ts`
- `src/store/symbols.ts`
- `docs/ROADMAP.md`

## Notes
- Approved by user: "Yes, fix this up with codex. And then ADW loop through phase six to ten. Once again using Codex. Make sure that independent reviews are actually independent"

## Progress log

- 2026-12-08 19:03 UTC, Codex (review: pass): Independent review passed: typecheck, 199/199 tests, hash-verified edit_symbol, and 872/900 tools/list tokens verified. [reviewer: codex-v1.8-reviewer]
