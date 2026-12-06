---
title: Plan - Feature: v0.9 Search Compressor, Zero-Inflation, Caps, and Stats Suggestions
ticket: local://CGK:CGK-Plan-v0-9-Search-Compressor-Zero-Inflation-Caps-and-Stats-Suggestions-2026-12
status: shipped
priority: 
state: 
due: 
appetite: M
version: 
impact: 
dependsOn: 
devTicketKey: CGK:CGK-Plan-v0-9-Search-Compressor-Zero-Inflation-Caps-and-Stats-Suggestions-2026-12
agent: Codex
branch: feat/v0-9-search-caps-and-suggestions
worktree: Context-Gatekeeper-MCP
startedAt: 2026-12-06
reviewedBy: Gemini
reviewVerdict: pass
reviewSession: 1c63ebee-c8cc-4be6-8b4b-3da3d6fce662
baseBranch: main
reviewFingerprint: f418b504c387bd74727775fdd85997e25409e9975a2ecdd92108330bf5336fd3
pr: https://github.com/AaronPG095/Context-Gatekeeper-MCP/pull/26
---
# v0.9 Search Compressor, Zero-Inflation, Caps, and Stats Suggestions

## Summary

Ship `v0.9.0` with all 6 approved `grill-me-list` decisions: (1) dedicated `search` compressor (`rg`, `git grep`, `Select-String`) with 5/file, 30 total, 180-char line caps and clean `exit=1 (0 matches)`; (2) `exitCode === 0` non-inflation guard up to `8,000` chars; (3) `symbol_outline` optional `limit` (default `80`) + `query` filter; (4) `fetch_chunk` default `8,000`-char cap on `line_range` when `max_lines` is omitted; (5) CLI-only `stats --suggestions` scanning all cached DBs by default.

## Context

- 7-day telemetry (`220` calls, `90.1%` saved) showed 6 of the top 12 heaviest artifacts were `rg`/`git grep` calls hitting `generic` (some inflating), `fetch_chunk(line_range)` spiking to `~3,395` tokens, and `symbol_outline` on `scripts/ticket.mjs` returning `~2,565` tokens.

## Open questions

None

## Acceptance criteria

- [x] AC1: `src/compress/rules/search.ts` (`'search'`) matches `rg`, `git grep`, and `Select-String` in `src/compress/registry.ts` (+ `RULE_HEADER_RE` in `src/tools/run-compact.ts`), groups matches by file (5/file, 30 total, 180-char line cap), returns `[search] exit=1 (0 matches)` on empty `exit=1`, and never duplicates matches into `Diagnostics`. verified: Implemented src/compress/rules/search.ts, wired registry.ts + RULE_HEADER_RE, and verified in test/compress.test.ts
- [x] AC2: `compressOutput()` in `src/compress/registry.ts` enforces the `exitCode === 0` non-inflation guard up to `8,000` chars so clean outputs never exceed `rawClean.length`. verified: Raised non-inflation guard to 8,000 chars in src/compress/registry.ts and verified in test/compress.test.ts
- [x] AC3: `symbolOutline()` (`src/tools/symbol-outline.ts` + `src/server.ts`) supports optional `limit` (default `80`, preserving source line order with overflow footer) and `query` filter while keeping MCP `tools/list` `< 900` `o200k_base` tokens; `fetchChunk()` (`src/tools/fetch-chunk.ts`) enforces `DEFAULT_MAX_RANGE_CHARS = 8_000` on `line_range` only when `max_lines` is omitted. verified: Verified symbolOutline limit/query in test/nav-tools.test.ts, fetchChunk 8,000-char cap in test/tools.test.ts, and tools/list < 900 tokens in test/telemetry.test.ts + test/mcp-server.test.ts
- [x] AC4: `stats --suggestions` (`src/store/telemetry.ts` + `src/cli.ts`) scans all cached DBs by default (respecting `--days <n>` and `--json`) and reports top 5 `generic` fallback commands by `summary_bytes`, inflated artifacts (`summary_bytes > raw_bytes`), and top 5 heaviest tool calls; `package.json`, `src/server.ts`, `README.md`, and `docs/ROADMAP.md` (checkbox format) are updated to `0.9.0`; `typecheck`, `build`, `npm test`, and `npm run bench` all pass. verified: Verified stats --suggestions in test/telemetry.test.ts; npm run typecheck, build, 7/7 test files (40/40 tests), and npm run bench (96.7% / 89.1%) all passed

## Steps

- [x] Add `src/compress/rules/search.ts`, wire `'search'` in `src/compress/registry.ts` and `RULE_HEADER_RE` in `src/tools/run-compact.ts`, and raise the `exitCode === 0` non-inflation guard to `8,000` chars. (AC1, AC2) verified: Added search.ts, wired registry.ts + run-compact.ts, and raised guard to 8,000 chars
- [x] Add `limit` (default `80`) and `query` to `src/tools/symbol-outline.ts` + `src/server.ts`, and `DEFAULT_MAX_RANGE_CHARS = 8_000` to `src/tools/fetch-chunk.ts`. (AC3) verified: Updated symbol-outline.ts, fetch-chunk.ts, and server.ts
- [x] Add `stats --suggestions` in `src/store/telemetry.ts` + `src/cli.ts`, and update `package.json`, `src/server.ts`, `README.md`, and `docs/ROADMAP.md` (checkbox format) to `0.9.0`. (AC4) verified: Implemented stats --suggestions and updated package.json, server.ts, README.md, and docs/ROADMAP.md
- [x] Add tests in `test/compress.test.ts`, `test/nav-tools.test.ts`, `test/tools.test.ts`, and `test/telemetry.test.ts`; run `typecheck`, `build`, `npm test`, `npm run bench`, and commit. (AC1, AC2, AC3, AC4) verified: Added tests across all 4 test files; 40/40 tests and bench passed

## Risks

Adding `limit?` and `query?` to `symbol_outline` could push MCP `tools/list` over `900` tokens or break callers expecting all symbols; mitigated by verifying `tools/list` `< 900` `o200k_base` tokens in `test/mcp-server.test.ts` and allowing explicit `limit`.

## Out of scope

`PreToolUse` hooks and `v1.0.0` npm publish.

## Notes

User approved ("All as recommended add roadmap and then implement the next milestone").

## Progress log

<!-- One line per session/review, added with `ticket.mjs log` or `ticket.mjs review` -->
- 2026-12-06 18:00 UTC, Gemini (review: pass): Cross-model review pass: v0.9.0 AC1-AC4 verified (search rule, 8kB non-inflation guard, symbol_outline/fetch_chunk caps, stats --suggestions); 40/40 tests and bench pass. [reviewer: 1c63ebee-c8cc-4be6-8b4b-3da3d6fce662]
