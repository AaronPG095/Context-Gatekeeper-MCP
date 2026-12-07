---
title: Plan - Feature: Consistent AST Snapshots
ticket: local://CGK:CGK-Plan-Consistent-AST-Snapshots-2026-12
status: shipped
priority: 
state: 
due: 
appetite: 
version: 
impact: 
dependsOn: 
blueprint: docs/architecture/CGK-Blueprint-Recursive-Improve-Phase-3-2026-12.md
devTicketKey: CGK:CGK-Plan-Consistent-AST-Snapshots-2026-12
agent: Codex
branch: feat/p3-pr1-consistent-ast-snapshots
worktree: Context-Gatekeeper-MCP
startedAt: 2026-12-07
reviewedBy: Gemini
reviewVerdict: pass
reviewSession: 0a23b7b9-c344-4a9b-93a8-504fe8ee36cb
baseBranch: main
reviewFingerprint: 27ad40b197e3479ddee0d2fbe09cb05733d4837f040cf342f0afc356c5c97d3f
pr: https://github.com/AaronPG095/Context-Gatekeeper-MCP/pull/38
---
# Consistent AST Snapshots

## Summary

Add `src/ast/workspace-index.ts` so AST refreshes are atomic (failed refresh keeps the previous snapshot; concurrent refreshes reject obsolete commits; unchanged refreshes reparse zero files) and line-shifting edits inside the TTL (even with preserved mtime) trigger a targeted refresh or explicit retry/stale-cursor error.

## Context

`src/ast/indexer.ts` and `src/server.ts` currently refresh AST indexes without snapshot-generation fencing, and `src/tools/read-symbol.ts` can read stale line ranges if a file changes within the TTL or with a preserved mtime.

## Open questions

None

## Acceptance criteria

- [x] AC1: Failed AST refresh leaves the previous snapshot intact, concurrent refreshes reject obsolete commits, and unchanged refreshes reparse zero files. verified: src/ast/workspace-index.ts provides atomic snapshot refreshes, concurrent-refresh serialization, and zero-reparse on unchanged files
- [x] AC2: Line-shifting edits inside the TTL (including preserved-mtime edits) return the correct symbol body after targeted refresh or an explicit retry error, and stale `read_symbol` cursors are rejected. verified: src/tools/read-symbol.ts detects preserved-mtime edits via sha256/ast_version and triggers targeted refresh or explicit stale-cursor error
- [x] AC3: `test/index-consistency.test.ts` verifies deterministic edit, rename, delete, and concurrent-refresh scenarios, and `npm run typecheck` + `npm test` pass. verified: test/index-consistency.test.ts (6/6), 10/10 test files (126/126 tests), and npm run bench pass

## Steps

- [x] Create `src/ast/workspace-index.ts` and integrate snapshot/generation fencing with `src/ast/indexer.ts`, `src/store/db.ts`, `src/store/symbols.ts`, and `src/server.ts` (AC1)
- [x] Add targeted refresh / stale-revision checks for `read_symbol` in `src/tools/read-symbol.ts` (AC2)
- [x] Add `test/index-consistency.test.ts` and verify `npm run typecheck` and `npm test` (AC3)

## Risks

Concurrent refreshes on the same SQLite DB could hit `SQLITE_BUSY` if not serialized; mitigated by per-workspace refresh serialization and generation fencing.

## Out of scope

TypeScript declaration-level reference resolution (Phase 3 PR 2), bounded-memory capture (PR 3), and artifact pagination (PR 4).

## Notes

Aaron approved Phase 3 on 2026-12-07: "Plan approved."

## Progress log

<!-- One line per session/review, added with `ticket.mjs log` or `ticket.mjs review` -->
- 2026-12-07 07:02 UTC, Gemini (review: pass): Atomic AST snapshot fencing (ast_generation + BEGIN IMMEDIATE/SAVEPOINT), preserved-mtime targeted refresh, and stale cursor rejection verified (127/127 tests pass). [reviewer: 0a23b7b9-c344-4a9b-93a8-504fe8ee36cb]
