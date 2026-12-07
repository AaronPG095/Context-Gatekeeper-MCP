---
title: Plan - Feature: Personalized PageRank repo_map & Task-Focused Ranking (v1.3)
status: planned
agent: Codex
targetVersion: "1.3"
ticket: local://CGK:CGK-Plan-Personalized-PageRank-RepoMap-2026-12
devTicketKey: CGK:CGK-Plan-Personalized-PageRank-RepoMap-2026-12
---

## Summary
Implement Phase 3 (`v1.3`) of the ContextPlane Next-Era Roadmap: upgrade `repo_map` to Personalized PageRank (PPR) over the file/symbol import/reference graph, seeded by `focus_files[]` (new optional parameter) or git-changed files, while keeping deterministic output and `tools/list` `<900` `o200k_base` tokens.

## Acceptance criteria
- [ ] `repo_map` accepts optional `focus_files?: string[]` while keeping `tools/list` under `900` `o200k_base` tokens.
- [ ] File/symbol graph edges (imports/references) are ranked using Personalized PageRank seeded by `focus_files[]` or git-changed files.
- [ ] Output remains strictly deterministic (no volatile timestamps, stable tie-breaking).
- [ ] Unit/integration tests verify PPR ranking, `focus_files[]` boosting, determinism, and `tools/list` token budget.
- [ ] `package.json` bumped to `1.3.0`, `docs/ROADMAP.md` Phase 3 checked off, and `npm run typecheck && npx vitest run --maxWorkers=2` pass.

## Steps
- [ ] Implement Personalized PageRank scorer over the file/symbol graph (`src/tools/repo-map.ts` / `src/ast/`).
- [ ] Add optional `focus_files` parameter to `repo_map` schema in `src/server.ts` and `src/tools/repo-map.ts`, keeping `tools/list` `<900` tokens.
- [ ] Seed PPR from `focus_files[]` (or git-changed files when omitted) with deterministic tie-breaking.
- [ ] Add tests for PPR ranking, `focus_files[]`, determinism, and `tools/list` token budget.
- [ ] Bump `package.json` to `1.3.0`, check off Phase 3 in `docs/ROADMAP.md`, and run `npm run typecheck && npx vitest run --maxWorkers=2`.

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
