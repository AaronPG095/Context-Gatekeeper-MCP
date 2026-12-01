---
title: Plan - Spike: Codex Compaction Checkpoint Pilot
ticket: local://CGK:CGK-Plan-Codex-Compaction-Checkpoint-Pilot-2026-12
status: planned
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

- [ ] AC1: Verify the official compaction API and its completion signal on the managed Windows CLI. Record the usage fields it exposes, including any billing or cache limitations.
- [ ] AC2: Run matched default and checkpoint continuations on at least two longer controlled histories. Check the same objective facts and deliverables in each arm, and record cached and uncached input, output, wall time including compaction, and recovery actions.
- [ ] AC3: Document commands, measurements, limitations, and a go/no-go recommendation for this workflow.

## Steps

- [ ] Probe the App Server manual compaction and usage notifications in the verified package launch (AC1).
- [ ] Prepare two reproducible histories with a shared starting record per pair. Compare the default continuation against a saved on-disk handoff plus compaction. Use fixed verification checks and alternate arm order (AC2).
- [ ] Record observed results, account for compaction overhead and evidence recovery, and state what remains unproven (AC3).

## Findings & Recommendation

Pending pilot runs.

## Risks

Fresh sessions can share provider cache, so record the actual split and vary arm order. A seeded history supports a controlled comparison, with limited evidence about real coding workloads or near-limit behavior. Missing compaction usage events are missing measurements and cannot be counted as zero.

## Out of scope

Global Codex thresholds, Gatekeeper or router changes, production installation or OS changes, and use of private chat transcripts.

## Notes

Aaron approved proceeding with the next blueprint slice by replying “Continue.” The proposal was to “compare Codex’s default behavior with `adw handoff` followed by `/compact` at a meaningful transition” while keeping Gatekeeper and the router fixed.

## Progress log

<!-- One line per session/review, added with `ticket.mjs log` or `ticket.mjs review` -->
