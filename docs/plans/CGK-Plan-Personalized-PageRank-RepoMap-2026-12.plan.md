---
title: Plan - Feature: Personalized PageRank repo_map & Task-Focused Ranking (v1.3)
status: shipped
agent: Codex
targetVersion: "1.3"
ticket: local://CGK:CGK-Plan-Personalized-PageRank-RepoMap-2026-12
devTicketKey: CGK:CGK-Plan-Personalized-PageRank-RepoMap-2026-12
branch: feat/v1.3-personalized-pagerank-repomap
worktree: Context-Gatekeeper-MCP
startedAt: 2026-12-07
reviewedBy: Codex
reviewVerdict: pass
reviewSession: codex-v1.3-reviewer
baseBranch: main
reviewFingerprint: 4e056fc8dd665b08ba2dcb6c7b2ed9f546fae39172189631d71ff9371b8674c6
pr: https://github.com/AaronPG095/ContextPlane/pull/46
---

## Summary
Implement Phase 3 (`v1.3`) of the ContextPlane Next-Era Roadmap: upgrade `repo_map` to Personalized PageRank (PPR) over the file/symbol import/reference graph, seeded by `focus_files[]` (new optional parameter) or git-changed files, while keeping deterministic output and `tools/list` `<900` `o200k_base` tokens.

## Acceptance criteria
- [x] `repo_map` accepts optional `focus_files?: string[]` while keeping `tools/list` under `900` `o200k_base` tokens. verified(test): MCP tools/list exposes optional string array and measures 852 o200k_base tokens.
- [x] File/symbol graph edges (imports/references) are ranked using Personalized PageRank seeded by `focus_files[]` or git-changed files. verified(test): Graph tests cover cyclic and transitive rank, resolved references, explicit focus, staged and unstaged changes, untracked files, and recent Git history.
- [x] Output remains strictly deterministic (no volatile timestamps, stable tie-breaking). verified(test): Repeated MCP results and maps from reindexed file IDs and changed timestamps are identical.
- [x] Unit/integration tests verify PPR ranking, `focus_files[]` boosting, determinism, and `tools/list` token budget. verified(test): Unit, navigation, and MCP integration coverage passed for PageRank, focus, determinism, and schema size.
- [x] `package.json` bumped to `1.3.0`, `docs/ROADMAP.md` Phase 3 checked off, and `npm run typecheck && npx vitest run --maxWorkers=2` pass. verified(cmd): Both package versions are 1.3.0 and Phase 3 is checked. npm run typecheck and npx vitest run --maxWorkers=2 passed all 157 tests.

## Steps
- [x] Implement Personalized PageRank scorer over the file/symbol graph (`src/tools/repo-map.ts` / `src/ast/`).
- [x] Add optional `focus_files` parameter to `repo_map` schema in `src/server.ts` and `src/tools/repo-map.ts`, keeping `tools/list` `<900` tokens.
- [x] Seed PPR from `focus_files[]` (or git-changed files when omitted) with deterministic tie-breaking.
- [x] Add tests for PPR ranking, `focus_files[]`, determinism, and `tools/list` token budget.
- [x] Bump `package.json` to `1.3.0`, check off Phase 3 in `docs/ROADMAP.md`, and run `npm run typecheck && npx vitest run --maxWorkers=2`.

## Risks
- Adding `focus_files` to `repo_map` schema must not push `tools/list` over 900 `o200k_base` tokens.
- PPR iteration must converge quickly and deterministically on large/cyclic graphs.

## Out of scope
- Phase 4+ features (multi-language BindingResolver, SQLite call graph).

## Context
- `src/tools/repo-map.ts`
- `src/server.ts`
- `docs/ROADMAP.md`

## Notes
- Approved by user: "Complete publishing and then ADW loop phases one to five of the roadmap. So V 1.1 to V 1.5 using Codex"

## Progress log

- 2026-12-07 19:44 UTC, Codex (review: pass): Independent review passed: typecheck, 157/157 tests, PPR ranking, and 852/900 tools/list tokens verified. [reviewer: codex-v1.3-reviewer]
