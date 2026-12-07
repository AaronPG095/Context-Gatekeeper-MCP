---
title: Plan - Feature: SQLite Call Graph & Blast-Radius Impact Analysis (v1.5)
status: planned
agent: Codex
targetVersion: "1.5"
ticket: local://CGK:CGK-Plan-Call-Graph-Blast-Radius-2026-12
devTicketKey: CGK:CGK-Plan-Call-Graph-Blast-Radius-2026-12
---

## Summary
Implement Phase 5 (`v1.5`) of the ContextPlane Next-Era Roadmap: add a `symbol_calls` table in SQLite, extract call-graph edges during indexing, and expose recursive-CTE 2-hop blast-radius impact analysis + targeted-test mapping (while keeping `tools/list` under `900` `o200k_base` tokens).

## Acceptance criteria
- [ ] `symbol_calls` table added to SQLite schema (`src/store/db.ts` / `src/store/symbols.ts`) with caller/callee edges populated during AST indexing.
- [ ] Recursive-CTE 2-hop blast-radius impact query + targeted-test mapping implemented.
- [ ] Exposed via `find_references` (e.g. `impact` / `depth` mode) or CLI `contextplane impact`, keeping `tools/list` under `900` `o200k_base` tokens.
- [ ] Unit/integration tests cover `symbol_calls` extraction, 2-hop recursive-CTE blast radius, targeted-test mapping, and `tools/list` token budget.
- [ ] `package.json` (and `package-lock.json`) bumped to `1.5.0`, `docs/ROADMAP.md` Phase 5 checked off, and `npm run typecheck && npx vitest run --maxWorkers=2` pass.

## Steps
- [ ] Add `symbol_calls` table and indexes to SQLite schema and populate edges during indexing.
- [ ] Implement recursive-CTE 2-hop blast-radius impact + targeted-test mapping query in `SymbolStore`.
- [ ] Expose impact analysis via MCP/CLI while keeping `tools/list` `<900` `o200k_base` tokens.
- [ ] Add unit/integration tests for call-graph edges, 2-hop impact, targeted-test mapping, and `tools/list` token budget.
- [ ] Bump `package.json` / `package-lock.json` to `1.5.0`, check off Phase 5 in `docs/ROADMAP.md`, and run `npm run typecheck && npx vitest run --maxWorkers=2`.

## Risks
- Recursive CTEs on cyclic call graphs must include cycle-prevention (`depth < 2` / path tracking) to avoid infinite loops.
- `tools/list` schema must stay under `900` `o200k_base` tokens.

## Out of scope
- Phase 6+ features (declarative compressor rules, MCP-to-MCP compression gateway, `edit_symbol`, SCIP/LSP, semantic retrieval).

## Context
- `src/store/db.ts`
- `src/store/symbols.ts`
- `src/server.ts`
- `src/cli.ts`
- `docs/ROADMAP.md`

## Notes
- Approved by user: "Complete publishing and then ADW loop phases one to five of the roadmap. So V 1.1 to V 1.5 using Codex"
