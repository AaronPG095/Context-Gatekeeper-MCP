---
title: Plan - Feature: v0.8 Smart AST Navigation and Broader Coverage
ticket: local://CGK:CGK-Plan-v0-8-Smart-AST-Navigation-and-Broader-Coverage-2026-12
status: shipped
priority: 
state: 
due: 
appetite: M
version: 
impact: 
dependsOn: 
devTicketKey: CGK:CGK-Plan-v0-8-Smart-AST-Navigation-and-Broader-Coverage-2026-12
agent: Codex
branch: feat/v0-8-smart-ast-and-coverage
worktree: Context-Gatekeeper-MCP
startedAt: 2026-12-03
reviewedBy: Gemini
reviewVerdict: pass
reviewSession: e1bfae16-2978-4215-bde9-5af0a63a4303
baseBranch: main
reviewFingerprint: a5a4becd8ca204df7cd765c8037cbb34bf5e75acca81a978d1aa53c8cd55324e
pr: https://github.com/AaronPG095/Context-Gatekeeper-MCP/pull/23
---
# v0.8 Smart AST Navigation and Broader Coverage

## Summary

Implement Milestone 2 (`v0.8.0`) from `docs/ROADMAP.md`: (1) git-recency + `inbound_refs` hybrid ranking in `repo_map`, (2) Go & Rust WASM grammars (`tree-sitter-go.wasm`, `tree-sitter-rust.wasm`) plus lightweight non-WASM outlining for PowerShell (`.ps1`, `.psm1`) and XAML (`.xaml`), and (3) `docstring` indexing in `symbols` / `symbols_fts` so `repo_map(query)` matches doc comments and intent.

## Context

- `node_modules/tree-sitter-wasms/out/` bundles `tree-sitter-go.wasm` and `tree-sitter-rust.wasm`, while `tree-sitter-powershell.wasm` is absent, so PowerShell and XAML use lightweight zero-dep extractors alongside `extractMarkdown`.
- `src/store/db.ts` uses external-content `symbols_fts` (`content='symbols'`); migrating existing DBs requires `ALTER TABLE symbols ADD COLUMN docstring TEXT NOT NULL DEFAULT ''`, recreating `symbols_fts` + triggers if `docstring` is missing from `symbols_fts`, and running `INSERT INTO symbols_fts(symbols_fts) VALUES('rebuild');`.

## Open questions

None

## Acceptance criteria

- [x] AC1: `repoMap()` (`src/tools/repo-map.ts`) and `src/server.ts` blend `inbound_refs` with git recency (`git log -n 20 --name-only --format=`, fail-safe on non-git dirs) when `filtered.length > limit`. verified: nav-tools tests cover recent edits, strong inbound refs, no-git fallback and the limit
- [x] AC2: `src/ast/parser.ts`, `src/ast/extract.ts`, and `src/ast/indexer.ts` support Go (`.go`), Rust (`.rs`), PowerShell (`.ps1`/`.psm1`), and XAML (`.xaml` `x:Class`/`x:Name`/`Name`/event handlers) with zero new npm dependencies. verified: ast tests index Go, Rust, PowerShell and XAML with existing dependencies
- [x] AC3: `src/store/db.ts` and `src/store/symbols.ts` add `docstring` to `symbols` and `symbols_fts` (with safe migration/rebuild for existing DBs), and `src/ast/extract.ts` indexes leading doc comments so `repo_map(query)` matches docstrings. verified: store and navigation tests verify v0.7 FTS migration, unchanged-file backfill and docstring search
- [x] AC4: Tests in `test/ast.test.ts` and `test/nav-tools.test.ts` cover AC1–AC3; `npm run typecheck`, `npm run build`, `npm test`, and `npm run bench` pass; `package.json`, `src/server.ts`, and `docs/ROADMAP.md` are updated to `0.8.0`. verified: 0.8.0 version verified; typecheck, build, 34 tests and both benchmark sections passed

## Steps

- [x] Add `docstring` column + `symbols_fts` migration/rebuild in `src/store/db.ts` and update `src/store/symbols.ts` (`SymbolInput`, `SymbolRecord`, `upsertFileIndex`, `searchSymbols`). (AC3)
- [x] Add Go, Rust, PowerShell, and XAML support + leading doc-comment extraction in `src/ast/parser.ts`, `src/ast/extract.ts`, and `src/ast/indexer.ts`. (AC2, AC3)
- [x] Add git-recency + `inbound_refs` hybrid ranking in `src/tools/repo-map.ts` and `src/server.ts`, and bump `package.json`/`src/server.ts`/`docs/ROADMAP.md` to `0.8.0`. (AC1, AC4)
- [x] Add tests in `test/ast.test.ts` and `test/nav-tools.test.ts`, run `typecheck`, `build`, `npm test`, and `npm run bench`, and commit. (AC1, AC2, AC3, AC4)

## Risks

Adding `docstring` to an existing `symbols_fts` table via `CREATE VIRTUAL TABLE IF NOT EXISTS` would leave old DBs without the `docstring` FTS column; mitigated by checking `PRAGMA table_info(symbols_fts)` (or `symbols` migration) and recreating `symbols_fts` + triggers + `'rebuild'`.

## Out of scope

Milestone 1 Slice 3 re-measurement and Milestone 3 (`PreToolUse` hooks, `stats --suggestions`, `npm publish`).

## Notes

User approved ("Plan approved.").

## Progress log

<!-- One line per session/review, added with `ticket.mjs log` or `ticket.mjs review` -->
- 2026-12-03 14:10 UTC, Gemini (review: pass): Cross-model review pass: v0.8.0 AC1-AC4 verified (git-recency repo_map, Go/Rust/PowerShell/XAML, docstring FTS5 migration); 34/34 tests and bench pass. [reviewer: e1bfae16-2978-4215-bde9-5af0a63a4303]
- 2026-12-03 14:13 UTC, Gemini (review: pass): Cross-model review pass (including Preview* XAML & prefix docstring FTS5 fixes): all 34/34 tests and benchmarks pass. [reviewer: e1bfae16-2978-4215-bde9-5af0a63a4303]
