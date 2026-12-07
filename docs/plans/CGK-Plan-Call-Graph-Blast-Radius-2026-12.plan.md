---
title: Plan - Feature: SQLite Call Graph & Blast-Radius Impact Analysis (v1.5)
status: shipped
agent: Codex
targetVersion: "1.5"
ticket: local://CGK:CGK-Plan-Call-Graph-Blast-Radius-2026-12
devTicketKey: CGK:CGK-Plan-Call-Graph-Blast-Radius-2026-12
branch: feat/v1.5-call-graph-blast-radius
worktree: Context-Gatekeeper-MCP
startedAt: 2026-12-07
reviewedBy: Codex
reviewVerdict: pass
reviewSession: /root/review
baseBranch: main
reviewFingerprint: 2f3ecbfe5fbd194fbb877ed4143ca824d1c32afca6483e3e0b3b83f08ffb6c06
pr: https://github.com/AaronPG095/ContextPlane/pull/48
---

## Summary
Implement Phase 5 (`v1.5`) of the ContextPlane Next-Era Roadmap: add a `symbol_calls` table in SQLite, extract call-graph edges during indexing, and expose recursive-CTE 2-hop blast-radius impact analysis + targeted-test mapping (while keeping `tools/list` under `900` `o200k_base` tokens).

## Acceptance criteria
- [x] `symbol_calls` table added to SQLite schema (`src/store/db.ts` / `src/store/symbols.ts`) with caller/callee edges populated during AST indexing. verified(cmd): npm run typecheck and npx vitest run --maxWorkers=2 passed (167 tests); verified columns and cache migration, shortest callers and targeted tests, CLI output, tools/list at 849 o200k_base tokens, v1.5.0 and Phase 5 roadmap.
- [x] Recursive-CTE 2-hop blast-radius impact query + targeted-test mapping implemented. verified(cmd): npm run typecheck and npx vitest run --maxWorkers=2 passed (167 tests); verified columns and cache migration, shortest callers and targeted tests, CLI output, tools/list at 849 o200k_base tokens, v1.5.0 and Phase 5 roadmap.
- [x] Exposed via `find_references` (e.g. `impact` / `depth` mode) or CLI `contextplane impact`, keeping `tools/list` under `900` `o200k_base` tokens. verified(cmd): npm run typecheck and npx vitest run --maxWorkers=2 passed (167 tests); verified columns and cache migration, shortest callers and targeted tests, CLI output, tools/list at 849 o200k_base tokens, v1.5.0 and Phase 5 roadmap.
- [x] Unit/integration tests cover `symbol_calls` extraction, 2-hop recursive-CTE blast radius, targeted-test mapping, and `tools/list` token budget. verified(cmd): npm run typecheck and npx vitest run --maxWorkers=2 passed (167 tests); verified columns and cache migration, shortest callers and targeted tests, CLI output, tools/list at 849 o200k_base tokens, v1.5.0 and Phase 5 roadmap.
- [x] `package.json` (and `package-lock.json`) bumped to `1.5.0`, `docs/ROADMAP.md` Phase 5 checked off, and `npm run typecheck && npx vitest run --maxWorkers=2` pass. verified(cmd): npm run typecheck and npx vitest run --maxWorkers=2 passed (167 tests); verified columns and cache migration, shortest callers and targeted tests, CLI output, tools/list at 849 o200k_base tokens, v1.5.0 and Phase 5 roadmap.

## Steps
- [x] Add `symbol_calls` table and indexes to SQLite schema and populate edges during indexing. verified(cmd): npm run typecheck and npx vitest run --maxWorkers=2 passed (167 tests); verified columns and cache migration, shortest callers and targeted tests, CLI output, tools/list at 849 o200k_base tokens, v1.5.0 and Phase 5 roadmap.
- [x] Implement recursive-CTE 2-hop blast-radius impact + targeted-test mapping query in `SymbolStore`. verified(cmd): npm run typecheck and npx vitest run --maxWorkers=2 passed (167 tests); verified columns and cache migration, shortest callers and targeted tests, CLI output, tools/list at 849 o200k_base tokens, v1.5.0 and Phase 5 roadmap.
- [x] Expose impact analysis via MCP/CLI while keeping `tools/list` `<900` `o200k_base` tokens. verified(cmd): npm run typecheck and npx vitest run --maxWorkers=2 passed (167 tests); verified columns and cache migration, shortest callers and targeted tests, CLI output, tools/list at 849 o200k_base tokens, v1.5.0 and Phase 5 roadmap.
- [x] Add unit/integration tests for call-graph edges, 2-hop impact, targeted-test mapping, and `tools/list` token budget. verified(cmd): npm run typecheck and npx vitest run --maxWorkers=2 passed (167 tests); verified columns and cache migration, shortest callers and targeted tests, CLI output, tools/list at 849 o200k_base tokens, v1.5.0 and Phase 5 roadmap.
- [x] Bump `package.json` / `package-lock.json` to `1.5.0`, check off Phase 5 in `docs/ROADMAP.md`, and run `npm run typecheck && npx vitest run --maxWorkers=2`. verified(cmd): npm run typecheck and npx vitest run --maxWorkers=2 passed (167 tests); verified columns and cache migration, shortest callers and targeted tests, CLI output, tools/list at 849 o200k_base tokens, v1.5.0 and Phase 5 roadmap.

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

## Progress log

- 2026-12-07 20:19 UTC, Codex (handoff): Done: Phase 5 implemented and independently reviewed. All acceptance criteria and steps ticked.; Next: Record the independent review and run ADW check, then commit and ship from a session with writable Git metadata.; Open: The current workspace grants read-only access to .git.; Tree: 19 dirty file(s)
- 2026-12-07 20:19 UTC, Codex (review: pass): Verified call indexing, two-hop cycle handling, cleanup and cache migration, targeted tests, CLI coverage, and JavaScript shadowing and module-resolution regressions. [reviewer: /root/review]
- 2026-12-07 20:20 UTC, Codex (handoff): Done: Phase 5 implemented. Final typecheck and all 167 tests passed, tools/list measured 849 tokens, independent review recorded pass, and ADW check passed.; Next: Commit and ship Phase 5 from a session with writable Git metadata.; Open: The current workspace grants read-only access to .git.; Tree: 19 dirty file(s)
