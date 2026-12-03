---
title: Plan - Feature: v0.6 First-Response Evidence and Windows Rule Matching
ticket: local://CGK:CGK-Plan-v0-6-First-Response-Evidence-and-Windows-Rule-Matching-2026-12
status: shipped
priority: 
state: 
due: 
appetite: M
version: 
impact: 
dependsOn: 
devTicketKey: CGK:CGK-Plan-v0-6-First-Response-Evidence-and-Windows-Rule-Matching-2026-12
agent: Gemini
branch: feat/v0-6-first-response-evidence
worktree: Context-Gatekeeper-MCP
startedAt: 2026-12-03
reviewedBy: Gemini
reviewVerdict: pass
reviewSession: 5aeb8bd1-5064-47e7-977e-529344855f7c
baseBranch: main
reviewFingerprint: 12cdaa5efd75ddd6f4fe262542771604ccad809620526ae1ffdbdf126a0a791b
pr: https://github.com/AaronPG095/Context-Gatekeeper-MCP/pull/19
---
# v0.6 First-Response Evidence and Windows Rule Matching

## Summary

Ship `v0.6.0` addressing the code findings from Codex's Slice 1 pilot (`PR #16`): (1) first-response exact-evidence retrieval via `run_compact(..., query)`, (2) Windows/Codex `selectRule()` and `compressGit()` fixes for `npm.cmd test`, `node .../tsc`, and `git --no-pager` / `-C` / `-c` global flags, and (3) a zero-inflation guard so `compressOutput()` never returns a larger summary than raw output on clean short `exitCode === 0` commands.

## Context

- Codex Slice 1 (`PR #16`) measured that requiring a second `fetch_chunk` round-trip for exact diagnostics added ~39% latency and extra input tokens, and noted that `npm.cmd test` and `git --no-pager diff` fell through to `generic`, while short `npm.cmd test` output grew from `342` to `361` tokens.

## Open questions

None

## Acceptance criteria

- [x] AC1: `runCompact()` (`src/tools/run-compact.ts`) and MCP `run_compact` (`src/server.ts`) accept optional `query?: string` (inlining top FTS5 matches via `fetchChunk` in the first response and bypassing delta suppression when `query` is set), while keeping MCP `tools/list` schema `< 900` `o200k_base` tokens. verified: Verified in test/tools.test.ts (first-response query inlining + repeat-run bypass) and test/mcp-server.test.ts (< 900 schema tokens)
- [x] AC2: `selectRule()` (`src/compress/registry.ts`) and `compressGit()` (`src/compress/rules/git.ts`) match Windows/Codex invocations including `npm.cmd test`, `pnpm.cmd test`, `npm.cmd run typecheck|lint`, `node .../typescript/bin/tsc`, and `git` with leading global flags (`--no-pager`, `-C <dir>`, `-c k=v`). verified: Verified in test/compress.test.ts (npm.cmd, pnpm.cmd, node tsc, git --no-pager / -C / .exe)
- [x] AC3: `compressOutput()` (`src/compress/registry.ts`) never inflates clean short outputs (`exitCode === 0`, `<= 25` non-empty lines, `<= 1,500` chars): if `compressed.summary.length > rawClean.length`, it returns `rawClean`. verified: Verified in test/compress.test.ts (git --no-pager status returns uninflated rawClean)
- [x] AC4: Tests in `test/compress.test.ts` and `test/tools.test.ts` cover AC1–AC3; `npm run typecheck`, `npm run build`, `npm test`, and `npm run bench` all pass; `package.json`, `src/server.ts`, `README.md`, and `docs/ROADMAP.md` are updated for `v0.6.0`. verified: npm run typecheck, npm run build, npm test (7/7 files, 30/30 tests), and npm run bench (96.7% / 89.1%) all passed

## Steps

- [x] Add `query` / `contextLines` support to `src/tools/run-compact.ts` and `query` to `run_compact` in `src/server.ts` (version `0.6.0`). (AC1) verified: Added query/contextLines to runCompact() and query to MCP run_compact (v0.6.0)
- [x] Update `matchSegmentRule()` and add the `exitCode === 0` non-inflation guard in `src/compress/registry.ts`, plus global-flag support in `src/compress/rules/git.ts`. (AC2, AC3) verified: Updated selectRule(), compressOutput() non-inflation guard, and compressGit()
- [x] Update `package.json`, `README.md`, and `docs/ROADMAP.md` for `v0.6.0`. (AC4) verified: Updated package.json, README.md, and docs/ROADMAP.md for v0.6.0
- [x] Add tests in `test/compress.test.ts` and `test/tools.test.ts`; run `typecheck`, `build`, `npm test`, `npm run bench`, `adw pack`, independent review, and ship `v0.6.0`. (AC1, AC2, AC3, AC4) verified: Added tests in test/compress.test.ts and test/tools.test.ts; 30/30 tests and bench passed

## Risks

Applying the non-inflation guard on `exitCode !== 0` could drop structured error summaries or deduplication; mitigated by gating strictly on `exitCode === 0` and `<= 25` non-empty lines / `<= 1,500` chars.

## Out of scope

Changing Codex global settings or adding new Tree-sitter grammars.

## Notes

User approved ("Continue here. Close out, finish. Continue with any work that Codex was doing as well as your own.").

## Progress log

<!-- One line per session/review, added with `ticket.mjs log` or `ticket.mjs review` -->
- 2026-12-03 08:16 UTC, Gemini (review: pass): v0.6.0 AC1-AC4 verified: first-response query inlining, Windows/Codex rule matching, zero-inflation guard, 30/30 tests and bench pass. [reviewer: 5aeb8bd1-5064-47e7-977e-529344855f7c]
