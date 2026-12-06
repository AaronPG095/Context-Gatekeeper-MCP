---
title: Plan - Feature: Budget Repository Maps and Exact Symbol Reads
ticket: local://CGK:CGK-Plan-Budget-Repository-Maps-and-Exact-Symbol-Reads-2026-12
status: in-progress
priority: 
state: 
due: 
appetite: 
version: 
impact: 
dependsOn: 
blueprint: docs/architecture/CGK-Blueprint-Recursive-Improve-Phase-2026-12.md
devTicketKey: CGK:CGK-Plan-Budget-Repository-Maps-and-Exact-Symbol-Reads-2026-12
agent: Codex
branch: feat/pr2-budget-repo-map-read-symbol
worktree: Context-Gatekeeper-MCP
startedAt: 2026-12-06
---
# Budget Repository Maps and Exact Symbol Reads

## Summary

Apply `path` filters inside both symbol-search SQL branches in `src/store/symbols.ts` before ranking/limiting, add `src/tools/response-budget.ts` for a deterministic 12,000-character default budget on `repo_map` and `read_symbol` with exact-line continuation (rejecting stale revisions), and verify >=30% token reduction on large-repo navigation.

## Context

`repo_map(query, path)` in `src/tools/repo-map.ts:44` currently limits globally before filtering, which can hide valid hits when out-of-scope matches exceed `limit`. `read_symbol` in `src/tools/read-symbol.ts` can emit entire batches and dependency lists without a shared size budget.

## Open questions

None

## Acceptance criteria

- [x] AC1: `src/store/symbols.ts` applies `path` prefix filtering inside both FTS and fallback SQL queries before ranking/limiting so scoped searches return expected matches even when out-of-scope hits exceed `limit`. verified: focused tests reproduced out-of-scope ranking pressure in FTS and forced LIKE fallback
- [x] AC2: `src/tools/response-budget.ts` enforces a 12,000-character default budget on `repo_map` and `read_symbol` (including omission/continuation text), with exact-line continuation that rejects stale source revisions. verified: MCP and unit tests confirmed 12000-character caps, exact continuation, and stale cursor errors
- [x] AC3: Large-repo navigation tests/benchmarks (`test/nav-tools.test.ts`, `benchmarks/nav-bench.ts`) return >=30% fewer total tokens than baseline (including continuations) with 100% required evidence recovered. verified: 181-file benchmark saved 58.2% of tokens including all continuation pages and recovered all required evidence

## Steps

- [x] Push `path` filter into both symbol-search SQL branches in `src/store/symbols.ts` (AC1)
- [x] Create `src/tools/response-budget.ts` and apply 12,000-char budget + continuation/staleness check to `repo_map` and `read_symbol` (AC2)
- [x] Add tests in `test/nav-tools.test.ts` and verify `npm run typecheck`, `npm test`, and `npm run bench` (AC3) verified: typecheck, focused navigation tests, full suite, and token benchmark passed

## Risks

Continuation tokens or line offsets could drift if a file is edited between calls; mitigated by embedding a source revision/mtime+size check that rejects stale continuations cleanly.

## Out of scope

Telemetry schema changes (covered in PR 3) or tarball/CI changes (covered in PR 4).

## Notes

Aaron approved the 4-PR phase on 2026-12-06: "Approved implement all."

## Progress log

<!-- One line per session/review, added with `ticket.mjs log` or `ticket.mjs review` -->
