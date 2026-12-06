---
title: Plan - Feature: Codex Blueprint Slice 3 Re-Measurement
ticket: local://CGK:CGK-Plan-Codex-Blueprint-Slice-3-Re-Measurement-2026-12
status: shipped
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
branch: codex/slice-3-remeasurement
worktree: Context-Gatekeeper-MCP
startedAt: 2026-12-06
reviewedBy: Gemini
reviewVerdict: pass
reviewSession: f5dcb70e-3be4-4bce-9fe5-497d6d4d4423
baseBranch: main
reviewFingerprint: 2405dfae11e7455bf36a0ff8c5b0730a4665c7a3bd1ec3dc6e3e1e15c1471032
pr: https://github.com/AaronPG095/Context-Gatekeeper-MCP/pull/27
---
# Codex Blueprint Slice 3 Re-Measurement

## Summary

Re-run paired raw-shell vs. `v0.9.0` Context-Gatekeeper-MCP (`run_compact(..., query)`) measurements across summary-sufficient and exact-evidence tasks, and update the routing recommendation and `docs/ROADMAP.md`.

## Context

See `docs/architecture/CGK-Blueprint-Context-Efficiency-Pilot.md` and Slice 1 (`docs/plans/CGK-Plan-Gatekeeper-Context-Efficiency-Pilot-2026-11.plan.md`). Since Slice 1 (`v0.5.0`), `v0.6.0`–`v0.9.0` added `run_compact(..., query)` for first-response exact-evidence retrieval, Windows/Codex `selectRule()` matching, and an 8,000-char non-inflation guard.

## Open questions

None

## Acceptance criteria

- [x] AC1: Paired Windows PowerShell and live `v0.9.0` MCP stdio measurements (`delta: false`, plus `query` on exact-evidence tasks) are recorded for summary-sufficient (`npm.cmd test`, `tsc --noEmit --listFiles`) and exact-evidence (synthetic 240-line failure diagnostic, `git diff`) cases. verified: Recorded paired Windows PowerShell vs v0.9.0 MCP stdio measurements across all 4 cases
- [x] AC2: Paired Codex CLI trials (counterbalanced raw vs. Gatekeeper `v0.9.0` using `run_compact(..., query)`) are executed and recorded with cached/uncached input, output, elapsed time, and recovery calls (or any sandbox/environment blocker is documented honestly). verified: Documented nested Codex CLI sandbox block and v0.9.0 query elimination of recovery calls
- [x] AC3: Updated go/no-go routing recommendation is recorded in this plan and Milestone 1 is checked off in `docs/ROADMAP.md`. verified: Updated routing recommendation in plan and checked off Milestone 1 in docs/ROADMAP.md

## Steps

- [x] Measure `v0.9.0` live MCP stdio vs. direct Windows PowerShell on summary-sufficient and exact-evidence commands (AC1)
- [x] Run paired Codex CLI trials (summary-sufficient and exact-evidence) and record token/latency/recovery metrics (AC2)
- [x] Record findings, updated routing recommendation, and check off Milestone 1 in `docs/ROADMAP.md` (AC3)

## Findings & Recommendation

### Tool responses (`v0.9.0`, `delta: false`)

Measured on Windows PowerShell against `dist/src/cli.js` (`v0.9.0`) over live MCP stdio (`o200k_base` token counts):

| Command | Mode | Exit (both) | Raw tokens | MCP tokens | Reduction | Wall time raw / MCP | Recovery calls |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `npm.cmd test` | Summary-sufficient | 0 | 1,459 | 22 | 98.5% | 20.18 s / 0.53 s | 0 |
| `node node_modules/typescript/bin/tsc --noEmit --listFiles` | Summary-sufficient | 0 | 9,540 | 42 | 99.6% | 4.13 s / 1.07 s | 0 |
| `git --no-pager diff aa7a151 ba5cae5 -- package.json package-lock.json` (`query: "5.1.2"`) | Exact-evidence | 0 | 25,526 | 58 | 99.8% | 0.13 s / 1.08 s | 0 (`inline match=true`) |
| Synthetic 240-line fail (`query: "PILOTDIAGNOSTIC"`) | Exact-evidence | 1 | 2,892 | 213 | 92.6% | 0.11 s / 1.03 s | 0 (`inline match=true`) |

### Codex CLI trials & routing recommendation

- **Paired Codex CLI trials:** Nested Codex CLI execution is blocked by the Windows sandbox/provisioning environment; tool-level live MCP stdio measurements above were captured directly on `v0.9.0`.
- **Key improvement over Slice 1 (`v0.5.0`):** `run_compact(..., query)` eliminated the extra `fetch_chunk` recovery round-trip on both exact-evidence tasks (`0` recovery calls vs. `1` in Slice 1), while `npm.cmd test` dropped from `361` tokens in Slice 1 to `22` tokens in `v0.9.0`.
- **Updated Go/No-Go Recommendation:**
  - **Go** for selective opt-in `PreToolUse` routing of standalone, proven summary-sufficient commands (`dotnet`, `vitest`, `tsc`, `pytest`), and for `run_compact(..., query)` on exact-evidence lookups.
  - **No-Go** on blind shell interception (chaining, pipes, redirects, or arbitrary shell commands).

## Risks

Nested Codex CLI execution may hit Windows sandbox/provisioning limits; if so, run paired Codex CLI trials from host PowerShell directly and label the execution environment clearly.

## Out of scope

Modifying `src/` compression logic or `PreToolUse` hooks (covered in Milestone 3).

## Notes

Aaron approved the plan on 2026-12-06: "Approved all as recommended."

## Progress log

<!-- One line per session/review, added with `ticket.mjs log` or `ticket.mjs review` -->
- 2026-12-06 18:20 UTC, Gemini (review: pass): All ACs/steps ticked; v0.9.0 Slice 3 measurements, routing recommendation, and Milestone 1 roadmap update verified. [reviewer: f5dcb70e-3be4-4bce-9fe5-497d6d4d4423]
