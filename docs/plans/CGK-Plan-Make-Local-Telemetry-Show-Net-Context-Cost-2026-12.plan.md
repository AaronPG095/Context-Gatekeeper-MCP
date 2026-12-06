---
title: Plan - Feature: Make Local Telemetry Show Net Context Cost
ticket: local://CGK:CGK-Plan-Make-Local-Telemetry-Show-Net-Context-Cost-2026-12
status: shipped
priority: 
state: 
due: 
appetite: 
version: 
impact: 
dependsOn: 
blueprint: docs/architecture/CGK-Blueprint-Recursive-Improve-Phase-2026-12.md
devTicketKey: CGK:CGK-Plan-Make-Local-Telemetry-Show-Net-Context-Cost-2026-12
agent: Codex
branch: feat/pr3-net-cost-telemetry
worktree: Context-Gatekeeper-MCP
startedAt: 2026-12-06
reviewedBy: Gemini
reviewVerdict: pass
reviewSession: 6df89fa6-a7ed-4ece-83f9-95093efce2e0
baseBranch: main
reviewFingerprint: fe6b391bcc749475cc2fc8ea0b87ab0e10ed1cf284863ebbd758a95638e5223c
pr: https://github.com/AaronPG095/Context-Gatekeeper-MCP/pull/32
---
# Make Local Telemetry Show Net Context Cost

## Summary

Reconcile CLI and MCP telemetry units in `src/store/telemetry.ts`, `src/server.ts`, and `src/cli.ts` so a command followed by `fetch_chunk` counts its raw baseline once and charges all responses, reporting signed net savings while keeping legacy rows readable.

## Context

Callers currently mix raw bytes with response string lengths, while `TelemetryStore` clamps `baselineChars` upward and hides inflation. Signed, attributable measurements reveal which workflows actually save context.

## Open questions

None

## Acceptance criteria

- [x] AC1: Fixed ASCII, Unicode, and inflated-output fixtures reconcile CLI and MCP response lengths under one documented unit (characters), with signed net savings reported instead of clamping inflation to 0. verified(test): npm run typecheck passed; targeted telemetry tests 10/10 and npm test 79/79 passed, covering response lengths, signed totals, artifact attribution, legacy migration and labels.
- [x] AC2: A command followed by `fetch_chunk` follow-ups counts its raw baseline once and charges all responses; tool, rule, repo, and fleet totals reconcile. verified(test): npm run typecheck passed; targeted telemetry tests 10/10 and npm test 79/79 passed, covering response lengths, signed totals, artifact attribution, legacy migration and labels.
- [x] AC3: Legacy SQLite `tool_events` rows remain readable with their historical measurement method identified, and `stats` labels token estimates explicitly (`test/telemetry-flow.test.ts` + `test/telemetry.test.ts` pass). verified(test): npm run typecheck passed; targeted telemetry tests 10/10 and npm test 79/79 passed, covering response lengths, signed totals, artifact attribution, legacy migration and labels.

## Steps

- [x] Reconcile CLI/MCP units, signed net savings, and `fetch_chunk` baseline attribution in `src/store/db.ts`, `src/store/artifacts.ts`, `src/store/telemetry.ts`, `src/server.ts`, and `src/cli.ts` (AC1, AC2) verified(test): npm run typecheck passed; targeted telemetry tests 10/10 and npm test 79/79 passed, covering response lengths, signed totals, artifact attribution, legacy migration and labels.
- [x] Preserve legacy `tool_events` readability and label token estimates explicitly in `stats` output & `README.md` (AC3) verified(test): npm run typecheck passed; targeted telemetry tests 10/10 and npm test 79/79 passed, covering response lengths, signed totals, artifact attribution, legacy migration and labels.
- [x] Add `test/telemetry-flow.test.ts` and update `test/telemetry.test.ts`, then run `npm run typecheck` and `npm test` (AC1, AC2, AC3) verified(test): npm run typecheck passed; targeted telemetry tests 10/10 and npm test 79/79 passed, covering response lengths, signed totals, artifact attribution, legacy migration and labels.

## Risks

Schema migration on existing `~/.cache/context-gatekeeper/*.db` files must be additive (`ALTER TABLE ... ADD COLUMN`) so existing telemetry databases never fail to open.

## Out of scope

Tarball smoke tests and MCP stdio benchmarks (covered in PR 4).

## Notes

Aaron approved the 4-PR phase on 2026-12-06: "Approved implement all."

## Progress log

<!-- One line per session/review, added with `ticket.mjs log` or `ticket.mjs review` -->
- 2026-12-06 20:09 UTC, Codex (review: pass): Independent review confirmed signed accounting, artifact attribution, additive migrations, legacy visibility, and test coverage. [reviewer: pr3-telemetry-review]
- 2026-12-06 20:09 UTC, Codex (handoff): Done: Implemented PR 3 telemetry. Typecheck passed, targeted tests passed 10/10, full suite passed 79/79, and independent review passed.; Next: Commit and publish the reviewed branch when Git write access and PR authorization are available.; Open: none; Tree: 1 dirty file(s)
- 2026-12-06 20:09 UTC, Gemini (review: pass): Character-unit reconciliation, signed net savings, fetch_chunk baseline-once attribution, and legacy migration verified (79/79 tests pass). [reviewer: 6df89fa6-a7ed-4ece-83f9-95093efce2e0]
