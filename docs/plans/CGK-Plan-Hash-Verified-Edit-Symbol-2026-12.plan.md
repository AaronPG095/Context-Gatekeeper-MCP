---
title: Plan - Feature: Hash-Verified AST Symbol Editing (v1.8)
status: planned
agent: Codex
targetVersion: "1.8"
ticket: local://CGK:CGK-Plan-Hash-Verified-Edit-Symbol-2026-12
devTicketKey: CGK:CGK-Plan-Hash-Verified-Edit-Symbol-2026-12
---

## Summary
Implement Phase 8 (`v1.8`) of the ContextPlane Next-Era Roadmap: add hash-verified AST symbol replacement (`edit_symbol`) with immediate single-file re-indexing, while keeping `tools/list` under `900` `o200k_base` tokens.

## Acceptance criteria
- [ ] `read_symbol` returns a deterministic content hash (or `edit_symbol` verifies expected hash) so stale edits fail closed.
- [ ] `edit_symbol` MCP tool + CLI (`contextplane edit-symbol` or `src/tools/edit-symbol.ts`) replaces the exact AST symbol span, writes the file atomically, and immediately re-indexes that single file in `SymbolStore`.
- [ ] `tools/list` serialized schema remains under `900` `o200k_base` tokens.
- [ ] Unit/integration tests cover hash mismatch rejection, exact symbol replacement, immediate single-file re-indexing, and `tools/list` `<900` tokens.
- [ ] `package.json` (and `package-lock.json`) bumped to `1.8.0`, `docs/ROADMAP.md` Phase 8 checked off, and `npm run typecheck && npx vitest run --maxWorkers=2` pass.

## Steps
- [ ] Implement hash-verified `edit_symbol` in `src/tools/edit-symbol.ts` with atomic file write and immediate single-file re-indexing.
- [ ] Register `edit_symbol` in `src/server.ts` (with accurate `ToolAnnotations`: `readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: false`, `openWorldHint: false`) and keep `tools/list` `<900` tokens.
- [ ] Add unit/integration tests for `edit_symbol` (success, hash mismatch, re-indexing, `tools/list` token budget).
- [ ] Bump `package.json` / `package-lock.json` to `1.8.0`, check off Phase 8 in `docs/ROADMAP.md`, and run `npm run typecheck && npx vitest run --maxWorkers=2`.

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
