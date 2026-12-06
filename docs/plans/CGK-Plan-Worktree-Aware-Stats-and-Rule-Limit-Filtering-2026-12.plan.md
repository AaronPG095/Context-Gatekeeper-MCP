---
title: Plan - Feature: Worktree-Aware Stats and Rule Limit Filtering
ticket: local://CGK:CGK-Plan-Worktree-Aware-Stats-and-Rule-Limit-Filtering-2026-12
status: shipped
priority: 
state: 
due: 
appetite: 
version: 
impact: 
dependsOn: 
devTicketKey: CGK:CGK-Plan-Worktree-Aware-Stats-and-Rule-Limit-Filtering-2026-12
agent: Codex
branch: feat/p2-pr3-worktree-stats-filters
worktree: Context-Gatekeeper-MCP
startedAt: 2026-12-06
reviewedBy: Gemini
reviewVerdict: pass
reviewSession: f35f2d71-1808-49a8-bb6f-e3782e932de9
baseBranch: main
reviewFingerprint: ccb2993c2e0cc785ae26a7ba41775f4544bd380d12ae87f8e530d61b137ae13e
pr: https://github.com/AaronPG095/Context-Gatekeeper-MCP/pull/36
---
# Worktree-Aware Stats and Rule Limit Filtering

## Summary

Disambiguate worktrees sharing the same basename in `stats --all` (normalizing Windows path casing) and add `--rule <name>` and `--limit <n>` filtering to `stats` (`src/store/telemetry.ts`, `src/cli.ts`, `test/telemetry.test.ts`).

## Context

`stats --all --days 14` currently lists `AI-Dev-Workflow` 3 separate times without distinguishing worktree parent folders, and `stats` has no `--rule <name>` or `--limit <n>` flags to drill into specific compressors or cap repo/suggestion lists.

## Open questions

None

## Acceptance criteria

- [x] AC1: `stats --all` disambiguates distinct worktrees sharing the same basename (e.g., `repo (parent)`) while normalizing Windows path casing. verified: labelWorktrees() disambiguates distinct normalized Windows/POSIX roots sharing a basename
- [x] AC2: `stats --rule <name>` filters `byRule` / `topHeavyCalls` / `suggestions` to the specified rule, and `stats --limit <n>` caps repo/suggestion rows. verified: --rule <name> and --limit <n> wired in src/store/telemetry.ts and src/cli.ts
- [x] AC3: Unit tests in `test/telemetry.test.ts` verify worktree disambiguation, `--rule`, and `--limit`, and `npm run typecheck` + `npm test` pass. verified: test/telemetry.test.ts (10/10) and npm run typecheck pass

## Steps

- [x] Disambiguate worktree labels and add `rule` / `limit` options in `src/store/telemetry.ts` (AC1, AC2)
- [x] Wire `--rule <name>` and `--limit <n>` into `src/cli.ts` `runStatsCli` and `printHelp` (AC2)
- [x] Add unit tests in `test/telemetry.test.ts` and verify `npm run typecheck` and `npm test` (AC3)

## Risks

Disambiguating worktree labels must not break existing single-repo `basename` formatting when only one repo uses that basename; verified by existing `test/telemetry.test.ts` assertions.

## Out of scope

`PreToolUse` hook expansion and `hook test` CLI (covered in Phase 2 PR 4).

## Notes

Aaron approved Phase 2 on 2026-12-06: "Continue. Slash implement approved"

## Progress log

<!-- One line per session/review, added with `ticket.mjs log` or `ticket.mjs review` -->
- 2026-12-06 22:25 UTC, Gemini (review: pass): Worktree-aware stats disambiguation and --rule/--limit filtering verified (10/10 telemetry tests, 86/86 total tests pass). [reviewer: f35f2d71-1808-49a8-bb6f-e3782e932de9]
