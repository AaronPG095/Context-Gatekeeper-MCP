---
title: Plan - Feature: Bounded Command Capture
ticket: local://CGK:CGK-Plan-Bounded-Command-Capture-2026-12
status: in-progress
priority: 
state: 
due: 
appetite: 
version: 
impact: 
dependsOn: 
blueprint: docs/architecture/CGK-Blueprint-Recursive-Improve-Phase-3-2026-12.md
devTicketKey: CGK:CGK-Plan-Bounded-Command-Capture-2026-12
agent: Codex
branch: feat/p3-pr3-bounded-capture
worktree: Context-Gatekeeper-MCP
startedAt: 2026-12-07
---
# Bounded Command Capture

## Summary

Add `src/compress/capture.ts` to keep small-output compressors on their existing path while spilling large command captures to disk, summarizing with bounded diagnostic sampling, batching FTS5 writes, and publishing artifacts only after ingestion completes.

## Context

`src/compress/runner.ts` and `src/store/artifacts.ts:69` currently buffer all stdout/stderr in memory before normalizing and inserting into SQLite FTS5, causing high peak Node RSS on multi-megabyte command outputs.

## Open questions

None

## Acceptance criteria

- [x] AC1: A 64 MiB mixed-stream fixture preserves normalized lines, split UTF-8 characters, stream labels, and searchable tail evidence while keeping ordinary CLI/MCP summaries and exit codes unchanged. verified: 64 MiB mixed-stream fixture preserves normalized lines, split UTF-8, stream labels, and tail evidence (8/8 large-output tests pass)
- [x] AC2: Injected ingest failures publish no artifact and clean up temporary staging files; explicit capture-limit behavior for oversized output and single lines is documented and tested. verified: Injected ingest failures roll back and clean staging; capture limits documented in README.md
- [x] AC3: `test/large-output.test.ts` and `benchmarks/capture-bench.ts` measure >=40% lower peak Node RSS on the 64 MiB fixture vs. buffering in memory, and `npm run typecheck` + `npm test` pass. verified: benchmarks/capture-bench.ts reduces isolated 64 MiB peak Node RSS by 69.0% (298.6 -> 92.6 MiB)

## Steps

- [x] Create `src/compress/capture.ts` and integrate spilling, bounded diagnostic sampling, and batched FTS5 ingestion with `src/compress/runner.ts`, `src/store/db.ts`, `src/store/artifacts.ts`, and `src/tools/run-compact.ts` (AC1, AC2)
- [x] Document capture limits in `README.md` and add `benchmarks/capture-bench.ts` + `benchmarks/run.ts` (AC2, AC3)
- [x] Add `test/large-output.test.ts` and verify `npm run typecheck`, `npm test`, and `npm run bench` (AC1, AC2, AC3)

## Risks

Spill temp files could leak on crash or Windows file locks; mitigated by `try/finally` cleanup and atomic publish only after ingestion commits.

## Out of scope

Pagination of `fetch_chunk` and `run_compact(query)` responses (covered in Phase 3 PR 4).

## Notes

Aaron approved Phase 3 on 2026-12-07: "Plan approved."

## Progress log

<!-- One line per session/review, added with `ticket.mjs log` or `ticket.mjs review` -->
