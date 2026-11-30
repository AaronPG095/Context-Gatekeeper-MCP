---
title: Plan - Spike: Gatekeeper Context Efficiency Pilot
ticket: local://CGK:CGK-Plan-Gatekeeper-Context-Efficiency-Pilot-2026-11
status: in-progress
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
- [ ] AC2: Matched, repeated Codex tasks use fixed starting revisions, model, reasoning, compaction settings, router, and other tools. Record task verification, cached and uncached input, output, elapsed time, compactions, and repeat reads or commands.
- [ ] AC3: Record reproducible measurements and a go/no-go recommendation that distinguishes output compression from end-to-end savings.

## Steps

- [x] Select representative repo commands and synthetic failure evidence, then capture paired shell and live MCP results, including precise artifact retrieval (AC1). verified: Live MCP stdio preserved all four exit codes and recovered the omitted diagnostic verbatim
- [ ] Run matched Codex tasks in alternating order and record local token usage, recovery calls, and verification results (AC2).
- [ ] Record the findings and what remains uncertain. Recommend adoption only where the evidence supports it (AC3).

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

The matched trial used fresh ephemeral Codex CLI 0.172.0 sessions, GPT-6.2 Sol at medium reasoning, and the same Codex settings, router, and enabled tools in all attempts. It compared the synthetic failure above and `git --no-pager diff aa7a151 ba5cae5 -- package.json package-lock.json` in raw, Gatekeeper, Gatekeeper, raw order for each task. The diagnostic task required exit 1 and the exact diagnostic line. The diff task required the Vitest dependency range and resolved lockfile version. All eight attempts failed to produce a valid comparison. The nested CLI's normal shell tool could not start the Windows runtime, and the initial noninteractive approval policy prevented the Gatekeeper calls from running. The usage from these attempts counts tool failures and is excluded from any savings comparison.

With `--approve-for-me`, a read-only Git probe confirmed that Gatekeeper could run while the CLI's normal shell still returned `app runtime provisioning service is unavailable; refusing helper fallback`. A real Codex Gatekeeper-only diagnostic then passed. `run_compact` returned exit 1 with the diagnostic omitted, Codex recovered the exact line with one `fetch_chunk` call, and it reported both correctly. The completed turn recorded 147,599 input tokens, including 132,736 cached, and 233 output tokens. This is one verification run without a working raw-shell counterpart. It does not estimate comparative savings.

**Interim recommendation.** Use targeted Gatekeeper reads for clearly verbose operations and preserve exact retrieval. Keep short output on its existing path when practical. Hold any wider rollout, shell interception, or compaction setting change until the paired raw and Gatekeeper trials can run on the same verified Codex host.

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
