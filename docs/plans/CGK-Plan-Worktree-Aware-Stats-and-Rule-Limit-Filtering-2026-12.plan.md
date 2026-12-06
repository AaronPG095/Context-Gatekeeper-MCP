---
title: Plan - Feature: Worktree-Aware Stats and Rule Limit Filtering
ticket: local://CGK:CGK-Plan-Worktree-Aware-Stats-and-Rule-Limit-Filtering-2026-12
status: planned
priority: 
state: 
due: 
appetite: 
version: 
impact: 
dependsOn: 
devTicketKey: CGK:CGK-Plan-Worktree-Aware-Stats-and-Rule-Limit-Filtering-2026-12
agent: Codex
---
# Worktree-Aware Stats and Rule Limit Filtering

## Summary

Disambiguate worktrees sharing the same basename in `stats --all` (normalizing Windows path casing) and add `--rule <name>` and `--limit <n>` filtering to `stats` (`src/store/telemetry.ts`, `src/cli.ts`, `test/telemetry.test.ts`).

## Context

`stats --all --days 14` currently lists `AI-Dev-Workflow` 3 separate times without distinguishing worktree parent folders, and `stats` has no `--rule <name>` or `--limit <n>` flags to drill into specific compressors or cap repo/suggestion lists.

## Open questions

None

## Acceptance criteria

- [ ] AC1: `stats --all` disambiguates distinct worktrees sharing the same basename (e.g., `repo (parent)`) while normalizing Windows path casing.
- [ ] AC2: `stats --rule <name>` filters `byRule` / `topHeavyCalls` / `suggestions` to the specified rule, and `stats --limit <n>` caps repo/suggestion rows.
- [ ] AC3: Unit tests in `test/telemetry.test.ts` verify worktree disambiguation, `--rule`, and `--limit`, and `npm run typecheck` + `npm test` pass.

## Steps

- [ ] Disambiguate worktree labels and add `rule` / `limit` options in `src/store/telemetry.ts` (AC1, AC2)
- [ ] Wire `--rule <name>` and `--limit <n>` into `src/cli.ts` `runStatsCli` and `printHelp` (AC2)
- [ ] Add unit tests in `test/telemetry.test.ts` and verify `npm run typecheck` and `npm test` (AC3)

## Risks

Disambiguating worktree labels must not break existing single-repo `basename` formatting when only one repo uses that basename; verified by existing `test/telemetry.test.ts` assertions.

## Out of scope

`PreToolUse` hook expansion and `hook test` CLI (covered in Phase 2 PR 4).

## Notes

Aaron approved Phase 2 on 2026-12-06: "Continue. Slash implement approved"

## Progress log

<!-- One line per session/review, added with `ticket.mjs log` or `ticket.mjs review` -->
