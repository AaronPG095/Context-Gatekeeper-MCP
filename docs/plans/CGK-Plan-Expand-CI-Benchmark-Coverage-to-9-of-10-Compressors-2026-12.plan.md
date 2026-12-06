---
title: Plan - Feature: Expand CI Benchmark Coverage to 9 of 10 Compressors
ticket: local://CGK:CGK-Plan-Expand-CI-Benchmark-Coverage-to-9-of-10-Compressors-2026-12
status: in-progress
priority: 
state: 
due: 
appetite: 
version: 
impact: 
dependsOn: 
devTicketKey: CGK:CGK-Plan-Expand-CI-Benchmark-Coverage-to-9-of-10-Compressors-2026-12
agent: Codex
branch: feat/p2-pr2-9-compressor-bench
worktree: Context-Gatekeeper-MCP
startedAt: 2026-12-06
---
# Expand CI Benchmark Coverage to 9 of 10 Compressors

## Summary

Expand `benchmarks/fixtures.ts` from 3 to 9 compressors (`dotnet`, `vitest`, `git`, `search`, `go`, `node-test`, `tsc`, `pytest`, `cargo`) so `npm run bench` and CI guard every major compressor against token and diagnostic regressions.

## Context

`benchmarks/fixtures.ts` currently only tests `dotnet`, `vitest`, and `git diff`, leaving 7 compressors unguarded in CI (`benchmarks/run.ts` enforces >=60% token reduction and `requiredSubstrings` per fixture).

## Open questions

None

## Acceptance criteria

- [x] AC1: `benchmarks/fixtures.ts` includes realistic fixtures and `requiredSubstrings` assertions for `search` (`rg`), `go test`, `node --test`, `tsc`, `pytest`, and `cargo test` in addition to `dotnet`, `vitest`, and `git diff`. verified: benchmarks/fixtures.ts registers search, go, node-test, tsc, pytest, and cargo alongside dotnet, vitest, and git diff
- [x] AC2: `npm run bench` passes all 9 compressor fixtures (>=60% token reduction and 100% diagnostic retention), AST nav, budgeted nav, and MCP stdio gates. verified: npm run bench passes all 9 fixtures (70.6%-98.2% reduction, 92.4% total) plus AST nav, budgeted nav, and stdio gates
- [x] AC3: `npm run typecheck` and `npm test` pass. verified: npm run typecheck and npm test (9/9 files, 84/84 tests) pass

## Steps

- [x] Add `search`, `go`, `node-test`, `tsc`, `pytest`, and `cargo` fixtures to `benchmarks/fixtures.ts` and register them in `getAllBenchmarkFixtures()` (AC1)
- [x] Run `npm run typecheck`, `npm run bench`, and `npm test` to verify >=60% reduction and diagnostic retention across all 9 fixtures (AC2, AC3)

## Risks

Fixtures must be large enough that compression achieves >=60% token reduction without tripping short-output pass-through; verified by running `npm run bench`.

## Out of scope

Telemetry store changes (Phase 2 PR 3) or hook expansion (Phase 2 PR 4).

## Notes

Aaron approved Phase 2 on 2026-12-06: "Continue. Slash implement approved"

## Progress log

<!-- One line per session/review, added with `ticket.mjs log` or `ticket.mjs review` -->
