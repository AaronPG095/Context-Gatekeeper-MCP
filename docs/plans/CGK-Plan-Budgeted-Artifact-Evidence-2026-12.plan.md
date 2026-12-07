---
title: Plan - Feature: Budgeted Artifact Evidence
ticket: local://CGK:CGK-Plan-Budgeted-Artifact-Evidence-2026-12
status: planned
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
---
# Budgeted Artifact Evidence

## Summary

Apply a shared 12,000-character response budget to head, range, and FTS retrieval in `src/tools/fetch-chunk.ts` and `src/tools/run-compact.ts` (`query` inlining), prioritizing exact match lines over surrounding context, with MCP `cursor` and CLI `--cursor` pagination.

## Context

`src/tools/fetch-chunk.ts` currently caps `line_range` at 8,000 chars without continuation, while FTS `query` matches and `run_compact(query)` inlining have no shared 12,000-char budget or cursor pagination.

## Open questions

None

## Acceptance criteria

- [ ] AC1: Complete response text from `fetch_chunk` (head, range, FTS `query`) and `run_compact(query)` stays within 12,000 UTF-16 code units, including headers and continuations, prioritizing exact match lines over surrounding context.
- [ ] AC2: MCP `cursor` and CLI `--cursor` resume the same request without gaps or duplicate lines, reconstruct oversized lines exactly, and return an explicit error for evicted artifacts.
- [ ] AC3: `test/artifact-pagination.test.ts` and `benchmarks/stdio-bench.ts` verify >=40% fewer end-to-end tokens on noisy query/long-line fixtures with all required evidence recovered, `docs/ROADMAP.md` is updated, and `npm run typecheck` + `npm test` + `npm run bench` pass.

## Steps

- [ ] Apply shared 12,000-char budget and cursor pagination to `src/tools/fetch-chunk.ts`, `src/tools/run-compact.ts`, `src/tools/response-budget.ts`, and `src/store/artifacts.ts` (AC1, AC2)
- [ ] Wire MCP `cursor` and CLI `--cursor` in `src/server.ts`, `src/cli.ts`, and `README.md` (AC2)
- [ ] Add `test/artifact-pagination.test.ts`, update `benchmarks/stdio-bench.ts` + `docs/ROADMAP.md`, and verify `npm run typecheck`, `npm test`, and `npm run bench` (AC3)

## Risks

Cursors for evicted artifacts or mismatched request parameters could return wrong lines; mitigated by embedding artifact/query validation and returning an explicit error when evicted.

## Out of scope

Running `npm publish` without user npm authentication.

## Notes

Aaron approved Phase 3 on 2026-12-07: "Plan approved."

## Progress log

<!-- One line per session/review, added with `ticket.mjs log` or `ticket.mjs review` -->
