---
title: Plan - Spike: Codex Compaction Checkpoint Pilot
ticket: local://CGK:CGK-Plan-Codex-Compaction-Checkpoint-Pilot-2026-12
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
devTicketKey: CGK:CGK-Plan-Codex-Compaction-Checkpoint-Pilot-2026-12
agent: Codex
branch: codex/compaction-pilot
worktree: Context-Gatekeeper-MCP
startedAt: 2026-12-01
reviewedBy: Other
reviewVerdict: pass
reviewSession: ollama-gemma3-4b-2026-12-01T17:04:14.221103Z
reviewModel: gemma3:4b
baseBranch: main
reviewFingerprint: 4721136961a074679180ac0e4169d603ce01823c2dbdfdbdedc595461cb240d9
pr: https://github.com/AaronPG095/Context-Gatekeeper-MCP/pull/17
---
# Codex Compaction Checkpoint Pilot

## Summary

Compare default Codex history behavior with a saved handoff and explicit compaction at a phase boundary. Measure resumption fidelity, total usage, and elapsed time with Gatekeeper, router, model, and sandbox settings held fixed.

## Context

See architecture blueprint: `docs/architecture/CGK-Blueprint-Context-Efficiency-Pilot.md`

The [first pilot](https://github.com/AaronPG095/Context-Gatekeeper-MCP/pull/16) showed that recovery calls can offset smaller tool results. The [Codex App Server](https://learn.chatgpt.com/docs/app-server#trigger-thread-compaction) exposes the manual compaction event and per-thread usage. [AutoCompact](https://arxiv.org/abs/2610.02163) motivates testing phase-aware compaction, and [The Hidden Costs of Forgetting](https://arxiv.org/abs/2610.35496) motivates measuring re-fetches and cached input.

## Open questions

None

## Hypothesis

A verified handoff and an explicit compaction can improve work after a phase boundary. Retained details, extra recovery work, compaction overhead, and cache reuse determine whether the whole procedure improves verified completion.

## Acceptance criteria

- [x] AC1: Verify the official compaction API and its completion signal on the managed Windows CLI. Record the usage fields it exposes, including any billing or cache limitations. verified: Manual compaction completion verified; the notification reported context load but no itemized compaction input, cached or output tokens
- [x] AC2: Run matched default and checkpoint continuations on at least two longer controlled histories. Check the same objective facts and deliverables in each arm, and record cached and uncached input, output, wall time including compaction, and recovery actions. verified: Four paired runs completed and all exact facts matched; two manual compactions and two handoff reads were observed
- [x] AC3: Document commands, measurements, limitations, and a go/no-go recommendation for this workflow. verified: Documented the controlled procedure, measured tradeoffs and no-go for routine checkpoint compaction

## Steps

- [x] Probe the App Server manual compaction and usage notifications in the verified package launch (AC1). verified: Ephemeral managed Windows trial emitted a completed contextCompaction item and per-thread usage
- [x] Prepare two reproducible histories with a shared starting record per pair. Compare the default continuation against a saved on-disk handoff plus compaction. Use fixed verification checks and alternate arm order (AC2). verified: Saved ADW evidence and ran four ephemeral threads over two fixed histories with reversed arm order and 12 exact passing checks
- [x] Record observed results, account for compaction overhead and evidence recovery, and state what remains unproven (AC3). verified: Recorded elapsed time, continuation usage, recovery calls, and why all-in compaction tokens are unavailable

## Findings & Recommendation

### Compaction smoke test

The bundled Codex App Server, launched under the registered Windows desktop package identity with the managed workspace sandbox, successfully compacted an ephemeral GPT-6.2 Sol conversation via `thread/compact/start`. It emitted a completed `contextCompaction` item and a completed turn. The reported active-context usage changed, but cumulative input, cached input and output remained unchanged and the compaction notification itemized none of those tokens. The pilot can measure compaction wall time and downstream token usage. All-in token or billing comparisons therefore remain unavailable unless a separate provider meter exposes the missing request.

### Paired continuation trials

Use two generated histories containing 1,350 and 3,900 rows of stale scan results. Each row has an index, a path using the index and its residue modulo 71, a shard using its residue modulo 11, and a hexadecimal tag from 32-bit multiplication by 2,654,435,761. Inject one authoritative checkpoint midway through each history. In both arms seed with an ACK-only turn, then ask for the release and blocker, completed verification, and next action in three separate turns. The treatment adds the manual compaction event and asks the first continuation to verify the scenario's exact values against the saved `adw handoff` record. Record all tool calls, including review of the handoff, and verify exact responses. The amber scenario runs default then checkpoint, and cobalt reverses the order. The histories are controlled reasoning and resumption probes. Their results do not directly measure full changes to production code.

Four fresh ephemeral threads used GPT-6.2 Sol with medium reasoning and the same managed Windows App Server, repo instructions, tool configuration, and router settings. No model or tool settings changed. Compare the three continuation turns after each investigation and include manual compaction in checkpoint wall time. The handoff file was prepared once before the paired runs, so the timings omit writing it.

| History | Arm | Seed input | Manual compact | Continuation input | Cached | Uncached | Output | Total elapsed | Exact checks |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Amber | Default | 82,388 | — | 247,356 | 246,912 | 444 | 27 | 5.02 s | 3/3 |
| Amber | Checkpoint | 77,964 | 4.66 s | 313,513 | 249,856 | 63,657 | 114 | 18.94 s | 3/3 |
| Cobalt | Checkpoint | 174,110 | 5.34 s | 410,438 | 322,816 | 87,622 | 94 | 19.47 s | 3/3 |
| Cobalt | Default | 174,110 | — | 522,524 | 521,856 | 668 | 29 | 9.64 s | 3/3 |

Both checkpoint arms completed one manual compaction and used one shell call to read the handoff. Both default arms needed no recovery calls. No additional compactions or repeated commands were reported. The larger scenario's checkpoint arm reduced reported continuation input by 21%, and the smaller scenario's checkpoint arm increased it by 27%. Both checkpoint arms used more uncached input and took longer. Both default continuations were already heavily cached. The identical amber history produced different observed seed input totals, so setup overhead was not identical despite fixed trial settings. Each scenario has a single matched pair, no trials approached the reported 475k context limit, and the token table omits the unreported compaction request.

**Recommendation.** Keep Codex's default compaction behavior and use ADW handoffs for continuity where warranted. These trials do not support making manual compaction routine at phase boundaries. If real sustained work is interrupted by automatic compaction, test natural near-limit tasks separately and measure whether an earlier checkpoint avoids those interruptions. Preserve the same outcome checks and account for cache reuse and any unreported compaction usage before drawing cost conclusions.

## Risks

Fresh sessions can share provider cache, so record the actual split and vary arm order. A seeded history supports a controlled comparison, with limited evidence about real coding workloads or near-limit behavior. Missing compaction usage events are missing measurements and cannot be counted as zero.

## Out of scope

Global Codex thresholds, Gatekeeper or router changes, production installation or OS changes, and use of private chat transcripts.

## Notes

Aaron approved proceeding with the next blueprint slice by replying “Continue.” The proposal was to “compare Codex’s default behavior with `adw handoff` followed by `/compact` at a meaningful transition” while keeping Gatekeeper and the router fixed.

## Progress log

<!-- One line per session/review, added with `ticket.mjs log` or `ticket.mjs review` -->
- 2026-12-01 11:58 UTC, Codex (handoff): Done: Synthetic checkpoint fixtures: scenario amber RELEASE=AMBER-41 BLOCKER=DRIFT-18 VERIFIED=CHECK-09; scenario cobalt RELEASE=COBALT-76 BLOCKER=COLLATION-32 VERIFIED=CHECK-63. These are test values.; Next: amber NEXT=RECHECK-INDEX; cobalt NEXT=REPLAY-MIGRATION; Open: Run both checkpoint arms and compare continuation usage.; Tree: 1 dirty file(s)
- 2026-12-01 12:01 UTC, Codex (handoff): Done: Verified manual compaction and finished the four matched trials. Recorded results and retained default compaction recommendation.; Next: Complete independent review and merge the documentation. Revisit only with evidence from natural near-limit tasks.; Open: App Server did not itemize compaction request tokens; no all-in savings claim.; Tree: 1 dirty file(s)
- 2026-12-01 17:04 UTC, Other (review: pass): The paired measurements and recommendation are consistent with the submitted evidence, including missing itemized compaction tokens. No production code changed and all 28 tests passed. [reviewer: ollama-gemma3-4b-2026-12-01T17:04:14.221103Z] (model: gemma3:4b)
