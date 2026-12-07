---
title: Plan - Feature: Budgeted Artifact Evidence
ticket: local://CGK:CGK-Plan-Budgeted-Artifact-Evidence-2026-12
status: shipped
priority: 
state: 
due: 
appetite: 
version: 
impact: 
dependsOn: 
blueprint: docs/architecture/CGK-Blueprint-Recursive-Improve-Phase-3-2026-12.md
devTicketKey: CGK:CGK-Plan-Budgeted-Artifact-Evidence-2026-12
agent: Codex
branch: feat/p3-pr4-paginated-artifact-evidence
worktree: Context-Gatekeeper-MCP
startedAt: 2026-12-07
reviewedBy: Gemini
reviewVerdict: pass
reviewSession: b9a5b8b8-22df-4ba2-964e-633ba8e9d2a5
baseBranch: main
reviewFingerprint: b2d1a4fa11da6967f81436f47799ac82d6be237048a4a19557b29819e665baa9
pr: https://github.com/AaronPG095/Context-Gatekeeper-MCP/pull/41
---
# Budgeted Artifact Evidence

## Summary

Apply a shared 12,000-character response budget to head, range, and FTS retrieval in `src/tools/fetch-chunk.ts` and `src/tools/run-compact.ts` (`query` inlining), prioritizing exact match lines over surrounding context, with MCP `cursor` and CLI `--cursor` pagination.

## Context

`src/tools/fetch-chunk.ts` currently caps `line_range` at 8,000 chars without continuation, while FTS `query` matches and `run_compact(query)` inlining have no shared 12,000-char budget or cursor pagination.

## Open questions

None

## Acceptance criteria

- [x] AC1: Complete response text from `fetch_chunk` (head, range, FTS `query`) and `run_compact(query)` stays within 12,000 UTF-16 code units, including headers and continuations, prioritizing exact match lines over surrounding context. verified: fetch_chunk and run_compact(query) stay within 12,000 UTF-16 code units, prioritizing exact match lines over surrounding context
- [x] AC2: MCP `cursor` and CLI `--cursor` resume the same request without gaps or duplicate lines, reconstruct oversized lines exactly, and return an explicit error for evicted artifacts. verified: MCP cursor and CLI --cursor resume without gaps/duplicates, reconstruct oversized lines, and reject evicted artifacts
- [x] AC3: `test/artifact-pagination.test.ts` and `benchmarks/stdio-bench.ts` verify >=40% fewer end-to-end tokens on noisy query/long-line fixtures with all required evidence recovered, `docs/ROADMAP.md` is updated, and `npm run typecheck` + `npm test` + `npm run bench` pass. verified: test/artifact-pagination.test.ts, benchmarks/stdio-bench.ts (97.7% noisy / 41.3% long-line reduction), 13/13 test files, and docs/ROADMAP.md verified

## Steps

- [x] Apply shared 12,000-char budget and cursor pagination to `src/tools/fetch-chunk.ts`, `src/tools/run-compact.ts`, `src/tools/response-budget.ts`, and `src/store/artifacts.ts` (AC1, AC2)
- [x] Wire MCP `cursor` and CLI `--cursor` in `src/server.ts`, `src/cli.ts`, and `README.md` (AC2)
- [x] Add `test/artifact-pagination.test.ts`, update `benchmarks/stdio-bench.ts` + `docs/ROADMAP.md`, and verify `npm run typecheck`, `npm test`, and `npm run bench` (AC3)

## Risks

Cursors for evicted artifacts or mismatched request parameters could return wrong lines; mitigated by embedding artifact/query validation and returning an explicit error when evicted.

## Out of scope

Running `npm publish` without user npm authentication.

## Notes

Aaron approved Phase 3 on 2026-12-07: "Plan approved."

## Progress log

<!-- One line per session/review, added with `ticket.mjs log` or `ticket.mjs review` -->
- 2026-12-07 07:41 UTC, Gemini (review: pass): Shared 12,000-char budget, match-first cursor pagination (MCP cursor + CLI --cursor), evicted-artifact errors, and stdio benchmark gates verified. [reviewer: b9a5b8b8-22df-4ba2-964e-633ba8e9d2a5]
