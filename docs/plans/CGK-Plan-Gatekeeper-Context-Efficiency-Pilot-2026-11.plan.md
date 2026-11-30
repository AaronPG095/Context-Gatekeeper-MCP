---
title: Plan - Spike: Gatekeeper Context Efficiency Pilot
ticket: local://CGK:CGK-Plan-Gatekeeper-Context-Efficiency-Pilot-2026-11
status: shipped
priority: 
state: 
due: 
appetite: M
timebox: 2h
version: 
impact: 
dependsOn: 
blueprint: docs/architecture/CGK-Blueprint-Context-Efficiency-Pilot.md
devTicketKey: CGK:CGK-Plan-Gatekeeper-Context-Efficiency-Pilot-2026-11
agent: Codex
branch: codex/context-efficiency-pilot
worktree: Context-Gatekeeper-MCP
startedAt: 2026-11-30
reviewedBy: Codex
reviewVerdict: pass
reviewSession: /root/pilot_review
baseBranch: main
reviewFingerprint: b792abf744565e3383f0b986df2b876d782dc868fadeec4da540b5153dc4da79
pr: https://github.com/AaronPG095/Context-Gatekeeper-MCP/pull/16
---
# Gatekeeper Context Efficiency Pilot

## Summary

Measure the existing Gatekeeper output path against direct shell use on representative Windows coding tasks. Test exact diagnostic recovery and determine whether shorter tool responses result in better end-to-end Codex efficiency.

## Context

See architecture blueprint: `docs/architecture/CGK-Blueprint-Context-Efficiency-Pilot.md`

The local research sample observed 87% less returned output across 70 recent `run_compact` calls in readable Gatekeeper databases, but did not attribute Codex usage to those calls. Nine recent local coding chats had roughly 99% aggregate cached input, which makes raw token reduction an incomplete proxy for cost.

Primary studies: [The Complexity Trap](https://arxiv.org/abs/2508.21433) found lower agent cost from masking old observations. [System Optimizations for Cost-Efficient Agent Harnesses](https://arxiv.org/html/2611.12122v1#S5.SS3) measured conservative filtering before admission. [The Hidden Costs of Forgetting](https://arxiv.org/abs/2610.35496) found cache invalidation and evidence retrieval could outweigh the savings from later deletion.

## Open questions

None

## Hypothesis

Gatekeeper returns less output on noisy workflows while preserving observable outcomes, and that reduction is sufficient to save Codex work after accounting for any additional retrieval. A tool-level win without matched session evidence remains a tool-level finding.

## Acceptance criteria

- [x] AC1: Direct-shell and Gatekeeper runs use the same commands and revision across representative successful and failed test, build, and diff cases. Record response token counts, command status, wall time, and whether selected omitted lines can be retrieved verbatim. verified: Paired Windows PowerShell and MCP output sizes, statuses, latency and exact recovery recorded in the plan
- [x] AC2: Matched, repeated Codex tasks use fixed starting revisions, model, reasoning, compaction settings, router, and other tools. Record task verification, cached and uncached input, output, elapsed time, compactions, and repeat reads or commands. verified: Verified eight exact answers and recorded runtime, cached and total input, output and recovery calls
- [x] AC3: Record reproducible measurements and a go/no-go recommendation that distinguishes output compression from end-to-end savings. verified: Plan records reproducible commands and distinguishes tool-response reduction from paired Codex outcomes

## Steps

- [x] Select representative repo commands and synthetic failure evidence, then capture paired shell and live MCP results, including precise artifact retrieval (AC1). verified: Live MCP stdio preserved all four exit codes and recovered the omitted diagnostic verbatim
- [x] Run matched Codex tasks in alternating order and record local token usage, recovery calls, and verification results (AC2). verified: Eight package-context CLI trials passed in counterbalanced order and recorded tool calls plus CLI usage
- [x] Record the findings and what remains uncertain. Recommend adoption only where the evidence supports it (AC3). verified: Recorded individual trial results, cache variation and no-go recommendation for automatic routing

## Findings & Recommendation

### Tool responses

Windows PowerShell, Context Gatekeeper 0.5.0, application revision `ba5cae5`. Each command ran directly through the shell runner and over live MCP stdio with `delta: false`. Token counts use `o200k_base` and include the MCP result header. Wall times are single observations, with raw first, so they are not latency estimates.

| Command | Exit (both) | Raw tokens | MCP tokens | Wall time raw / MCP |
| --- | ---: | ---: | ---: | ---: |
| `npm.cmd test` | 0 | 342 | 361 | 22.81 s / 17.47 s |
| `node node_modules/typescript/bin/tsc --noEmit --listFiles` | 0 | 8,637 | 43 | 4.15 s / 2.97 s |
| `git --no-pager diff ba5cae5 640a31f` | 0 | 1,664 | 371 | 0.42 s / 0.47 s |
| Synthetic failed check, 240 output lines and one error | 1 | 2,891 | 311 | 0.48 s / 0.46 s |

The synthetic Node fixture emitted `Build step N scanning module N bytes=192` for lines 1 through 240, with line 113 replaced by `PILOTDIAGNOSTIC checksum=ember-cobalt-417 phase=verify`. It wrote `Build failed: invariant violated` to stderr and returned exit 1. The marker was omitted from the initial MCP result and recovered verbatim in a 37-token `fetch_chunk` response. An unchanged rerun was 44 tokens with delta enabled. The compact test invocation and the diff both used the generic rule. For this already-short test run, the MCP response added 19 tokens.

### Codex tasks and decision

Initial nested trials were invalid. The normal shell could not reach the Windows provisioning service, and the initial noninteractive approval policy prevented Gatekeeper calls. The Windows elevated sandbox reported ready when the CLI was started under the installed Codex desktop package identity, using Microsoft's `Invoke-CommandInDesktopPackage` with `-PreventBreakaway`. Both CLI binaries passed the managed shell probe there. The plain nested CLI still failed, so all paired trials used the same verified package launch. The repair attempt did not change machine settings.

Each trial started a fresh session using npm Codex CLI 0.172.0, `codex exec --ephemeral --json --approve-for-me -m gpt-6.2-sol -c model_reasoning_effort=medium -`, with the same router, tools, and compaction settings. The raw arm used the normal shell once with a generous output limit. The Gatekeeper arm used `run_compact` with `delta: false` and used `fetch_chunk` if needed. The diagnostic task required exit 1 and the exact line from the fixture above. The diff task ran `git --no-pager diff aa7a151 ba5cae5 -- package.json package-lock.json` and required the new range `^5.1.2` and resolved version `5.1.2`. Rows are in execution order. CLI turn totals include cached input. Elapsed time covers the whole CLI invocation.

| Task | Arm | Input | Cached input | Output | Elapsed |
| --- | --- | ---: | ---: | ---: | ---: |
| Diagnostic | Raw | 61,261 | 44,544 | 91 | 19.74 s |
| Diagnostic | Gatekeeper | 118,351 | 103,680 | 218 | 24.82 s |
| Diagnostic | Gatekeeper | 147,724 | 118,400 | 220 | 27.41 s |
| Diagnostic | Raw | 61,252 | 44,544 | 96 | 17.85 s |
| Diff | Gatekeeper | 148,144 | 132,736 | 252 | 23.65 s |
| Diff | Raw | 74,681 | 44,544 | 111 | 17.94 s |
| Diff | Raw | 74,658 | 15,488 | 106 | 14.80 s |
| Diff | Gatekeeper | 118,726 | 103,680 | 203 | 22.03 s |

All eight answers passed. Every raw run used one shell call. Every Gatekeeper run used one command call and one recovery call. No commands were rerun, and no compaction events appeared in the CLI JSON output. Gatekeeper took about 39% longer on both tasks and raised total input. Mean uncached input rose from 16.7k to 22.0k on the diagnostic and fell from 44.7k to 15.2k on the diff. Provider cache conditions varied despite fresh sessions and counterbalanced arm order. Two repetitions per arm establish neither a billing estimate nor a general effect on full coding tasks. Both tasks deliberately needed exact evidence, and neither tested longer histories or commands whose compact answer was sufficient by itself.

**Recommendation.** Keep Gatekeeper available for clearly verbose operations with recoverable output. The paired results do not support automatic routing of exact-evidence tasks. Prioritize returning the requested exact evidence in the first response, then rerun paired trials that cover both summary-sufficient and retrieval-heavy work. Evaluate Codex history compaction independently on longer tasks.

## Risks

Later Gatekeeper calls can emit a delta from a previous invocation. Compare first-run output with delta explicitly disabled, then test reruns separately. Record task-verification failures even when the output is smaller. Use separate Codex sessions and record cache and tool conditions to reduce carryover. If the Codex test environment differs from desktop, label the result with the environment used.

## Out of scope

Changing shared Codex settings, rewriting shell calls automatically, modifying provider routing, or prescribing a context threshold. The next slice tests deliberate chat compaction separately.

## Notes

Aaron approved the research-backed proposal with “Agreed.” The approved direction was to “prioritize **recoverable tool-output reduction** as the first Gatekeeper investment” and to let a new compaction rule “earn its place by improving verified work in our Codex setup.”

## Progress log

<!-- One line per session/review, added with `ticket.mjs log` or `ticket.mjs review` -->
- 2026-11-30 13:07 UTC, Codex (handoff): Done: Committed blueprint and plan, verified raw-shell vs MCP outputs and exit codes on four cases, and verified exact diagnostic recovery in a live Codex Gatekeeper turn; Next: Verify the normal shell tool on a supported Codex host, then repeat both matched arms before deciding whether to roll out changes; Open: The nested Windows Codex CLI shell cannot start its app runtime provisioning service. AC2 and the final recommendation remain open.; Tree: 1 dirty file(s)
- 2026-11-30 13:10 UTC, Codex (handoff): Done: Retested shell startup under managed Codex permissions. The default sandbox still reports runtime provisioning unavailable, and OpenAI's one-command MXC probe reports native MXC unavailable on this executor.; Next: Verify git rev-parse --short HEAD through the normal shell in a fresh desktop Codex chat, then run both matched arms if shell startup succeeds.; Open: The nested Windows CLI has no working native shell. Waiting for an independent desktop shell check before running more model trials.; Tree: clean
- 2026-11-30 17:59 UTC, Codex (handoff): Done: Verified managed CLI execution under the registered desktop package and completed all eight paired trials. Recorded the measurements and no-go for automatic routing.; Next: Complete independent review and repository close-out, then use the blueprint for a separate compaction trial on longer Codex tasks.; Open: The unwrapped nested CLI still cannot reach the provisioning service; all valid trials ran in the verified package context.; Tree: 1 dirty file(s)
- 2026-11-30 18:00 UTC, Codex (review: pass): Eight paired trials and exact diagnostic recovery are accurately documented. The results support the scoped no-go on automatic routing, and all 28 tests pass. [reviewer: /root/pilot_review]
