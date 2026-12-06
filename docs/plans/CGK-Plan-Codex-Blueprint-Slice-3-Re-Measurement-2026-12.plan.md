---
title: Plan - Feature: Codex Blueprint Slice 3 Re-Measurement
ticket: local://CGK:CGK-Plan-Codex-Blueprint-Slice-3-Re-Measurement-2026-12
status: planned
priority: 
state: 
due: 
appetite: 
version: 
impact: 
dependsOn: 
blueprint: docs/architecture/CGK-Blueprint-Context-Efficiency-Pilot.md
devTicketKey: CGK:CGK-Plan-Codex-Blueprint-Slice-3-Re-Measurement-2026-12
agent: Codex
---
# Codex Blueprint Slice 3 Re-Measurement

## Summary

Re-run paired raw-shell vs. `v0.9.0` Context-Gatekeeper-MCP (`run_compact(..., query)`) measurements across summary-sufficient and exact-evidence tasks, and update the routing recommendation and `docs/ROADMAP.md`.

## Context

See `docs/architecture/CGK-Blueprint-Context-Efficiency-Pilot.md` and Slice 1 (`docs/plans/CGK-Plan-Gatekeeper-Context-Efficiency-Pilot-2026-11.plan.md`). Since Slice 1 (`v0.5.0`), `v0.6.0`–`v0.9.0` added `run_compact(..., query)` for first-response exact-evidence retrieval, Windows/Codex `selectRule()` matching, and an 8,000-char non-inflation guard.

## Open questions

None

## Acceptance criteria

- [ ] AC1: Paired Windows PowerShell and live `v0.9.0` MCP stdio measurements (`delta: false`, plus `query` on exact-evidence tasks) are recorded for summary-sufficient (`npm.cmd test`, `tsc --noEmit --listFiles`) and exact-evidence (synthetic 240-line failure diagnostic, `git diff`) cases.
- [ ] AC2: Paired Codex CLI trials (counterbalanced raw vs. Gatekeeper `v0.9.0` using `run_compact(..., query)`) are executed and recorded with cached/uncached input, output, elapsed time, and recovery calls (or any sandbox/environment blocker is documented honestly).
- [ ] AC3: Updated go/no-go routing recommendation is recorded in this plan and Milestone 1 is checked off in `docs/ROADMAP.md`.

## Steps

- [ ] Measure `v0.9.0` live MCP stdio vs. direct Windows PowerShell on summary-sufficient and exact-evidence commands (AC1)
- [ ] Run paired Codex CLI trials (summary-sufficient and exact-evidence) and record token/latency/recovery metrics (AC2)
- [ ] Record findings, updated routing recommendation, and check off Milestone 1 in `docs/ROADMAP.md` (AC3)

## Risks

Nested Codex CLI execution may hit Windows sandbox/provisioning limits; if so, run paired Codex CLI trials from host PowerShell directly and label the execution environment clearly.

## Out of scope

Modifying `src/` compression logic or `PreToolUse` hooks (covered in Milestone 3).

## Notes

Aaron approved the plan on 2026-12-06: "Approved all as recommended."

## Progress log

<!-- One line per session/review, added with `ticket.mjs log` or `ticket.mjs review` -->
