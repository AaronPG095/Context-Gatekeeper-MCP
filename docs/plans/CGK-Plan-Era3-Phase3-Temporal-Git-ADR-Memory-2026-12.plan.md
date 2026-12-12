---
title: Plan - Feature: Era 3 Phase 3 Temporal Git & Architectural Memory (v2.4)
status: in-progress
agent: Codex
targetVersion: "2.4"
ticket: local://CGK:CGK-Plan-Era3-Phase3-Temporal-Git-ADR-Memory-2026-12
devTicketKey: CGK:CGK-Plan-Era3-Phase3-Temporal-Git-ADR-Memory-2026-12
branch: feat/v2.4-temporal-git-adr-memory
---

## Summary
Implement Era 3 Phase 3 (`v2.4`): incrementally index git churn, co-change coupling, and links to `CONTEXT.md` / `docs/adr/` / `docs/lessons.md` per file/symbol in SQLite, surfacing compact risk/ADR tags (`[churn:high]`, `[ADR-004]`) in `repo_map` and `read_symbol` while keeping `tools/list` under `900` `o200k_base` tokens.

## Acceptance criteria
- [x] Temporal git churn & co-change coupling indexer implemented (`src/store/temporal.ts` or integrated into `SymbolStore`/`db.ts`) with graceful fallback in non-git directories. verified: npm.cmd run typecheck and npm.cmd test passed (223 tests in 25 files), including temporal Git, document updates and deterministic navigation. MCP tools/list measured 872 o200k_base tokens. Version 2.4.0 and Phase 3 roadmap updated.
- [x] Links to `CONTEXT.md` / `docs/adr/` / `docs/lessons.md` indexed and surfaced as compact risk/ADR tags in `repo_map` and `read_symbol`. verified: npm.cmd run typecheck and npm.cmd test passed (223 tests in 25 files), including temporal Git, document updates and deterministic navigation. MCP tools/list measured 872 o200k_base tokens. Version 2.4.0 and Phase 3 roadmap updated.
- [x] `tools/list` remains under `900` `o200k_base` tokens and deterministic output is preserved. verified: npm.cmd run typecheck and npm.cmd test passed (223 tests in 25 files), including temporal Git, document updates and deterministic navigation. MCP tools/list measured 872 o200k_base tokens. Version 2.4.0 and Phase 3 roadmap updated.
- [x] Unit/integration tests cover git churn indexing, ADR/lessons linking, and `repo_map` / `read_symbol` compact tags. verified: npm.cmd run typecheck and npm.cmd test passed (223 tests in 25 files), including temporal Git, document updates and deterministic navigation. MCP tools/list measured 872 o200k_base tokens. Version 2.4.0 and Phase 3 roadmap updated.
- [x] `package.json` (and `package-lock.json`) bumped to `2.4.0`, `docs/ROADMAP.md` Era 3 Phase 3 checked off, and `npm run typecheck && npm test` pass. verified: npm.cmd run typecheck and npm.cmd test passed (223 tests in 25 files), including temporal Git, document updates and deterministic navigation. MCP tools/list measured 872 o200k_base tokens. Version 2.4.0 and Phase 3 roadmap updated.

## Steps
- [x] Implement temporal git churn & co-change coupling indexer + SQLite storage. verified: npm.cmd run typecheck and npm.cmd test passed (223 tests in 25 files), including temporal Git, document updates and deterministic navigation. MCP tools/list measured 872 o200k_base tokens. Version 2.4.0 and Phase 3 roadmap updated.
- [x] Index `CONTEXT.md` / `docs/adr/` / `docs/lessons.md` references per file/symbol and surface compact tags in `repo_map` and `read_symbol`. verified: npm.cmd run typecheck and npm.cmd test passed (223 tests in 25 files), including temporal Git, document updates and deterministic navigation. MCP tools/list measured 872 o200k_base tokens. Version 2.4.0 and Phase 3 roadmap updated.
- [x] Add unit/integration tests for temporal churn, ADR/lessons links, and `repo_map` / `read_symbol` tags. verified: npm.cmd run typecheck and npm.cmd test passed (223 tests in 25 files), including temporal Git, document updates and deterministic navigation. MCP tools/list measured 872 o200k_base tokens. Version 2.4.0 and Phase 3 roadmap updated.
- [x] Bump `package.json` / `package-lock.json` to `2.4.0`, check off Era 3 Phase 3 in `docs/ROADMAP.md`, and run `npm run typecheck && npm test`. verified: npm.cmd run typecheck and npm.cmd test passed (223 tests in 25 files), including temporal Git, document updates and deterministic navigation. MCP tools/list measured 872 o200k_base tokens. Version 2.4.0 and Phase 3 roadmap updated.

## Risks
- `git log` in large repos must be bounded (e.g. recent commits / `--max-count`) and non-git directories must degrade gracefully.

## Out of scope
- Era 3 Phase 4+ features (`edit_symbols` batch refactoring, live `TokenHUD` bridge).

## Context
- `src/store/db.ts`
- `src/store/symbols.ts`
- `src/tools/repo-map.ts`
- `src/tools/read-symbol.ts`
- `docs/ROADMAP.md`

## Notes
- Approved by user: "Update the roadmap first. And then loop through Phases zero one and two and three using codex"

## Progress log

- 2026-12-12 10:06 UTC, Codex (handoff): Done: v2.4 implementation complete. Fixed nested relative links and watcher commit refresh after independent review. Reviewer /root/review passed. Final typecheck and 225/225 tests passed. tools/list 872 o200k_base tokens.; Next: Stage new files when Git is writable, record independent review and run workflow check.; Open: Sandbox denied .git/index.lock and staging approval failed. No commit or PR.; Tree: 12 dirty file(s)
