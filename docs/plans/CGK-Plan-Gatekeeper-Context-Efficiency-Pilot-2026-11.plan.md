---
title: Plan - Spike: Gatekeeper Context Efficiency Pilot
ticket: local://CGK:CGK-Plan-Gatekeeper-Context-Efficiency-Pilot-2026-11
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
devTicketKey: CGK:CGK-Plan-Gatekeeper-Context-Efficiency-Pilot-2026-11
agent: Codex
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

- [ ] AC1: Direct-shell and Gatekeeper runs use the same commands and revision across representative successful and failed test, build, and diff cases. Record response token counts, command status, wall time, and whether selected omitted lines can be retrieved verbatim.
- [ ] AC2: Matched, repeated Codex tasks use fixed starting revisions, model, reasoning, compaction settings, router, and other tools. Record task verification, cached and uncached input, output, elapsed time, compactions, and repeat reads or commands.
- [ ] AC3: Record reproducible measurements and a go/no-go recommendation that distinguishes output compression from end-to-end savings.

## Steps

- [ ] Select representative repo commands and synthetic failure evidence, then capture paired shell and live MCP results, including precise artifact retrieval (AC1).
- [ ] Run matched Codex tasks in alternating order and record local token usage, recovery calls, and verification results (AC2).
- [ ] Record the findings and what remains uncertain. Recommend adoption only where the evidence supports it (AC3).

## Findings & Recommendation

Pending pilot runs.

## Risks

Later Gatekeeper calls can emit a delta from a previous invocation. Compare first-run output with delta explicitly disabled, then test reruns separately. Record task-verification failures even when the output is smaller. Use separate Codex sessions and record cache and tool conditions to reduce carryover. If the Codex test environment differs from desktop, label the result with the environment used.

## Out of scope

Changing shared Codex settings, rewriting shell calls automatically, modifying provider routing, or prescribing a context threshold. The next slice tests deliberate chat compaction separately.

## Notes

Aaron approved the research-backed proposal with “Agreed.” The approved direction was to “prioritize **recoverable tool-output reduction** as the first Gatekeeper investment” and to let a new compaction rule “earn its place by improving verified work in our Codex setup.”

## Progress log

<!-- One line per session/review, added with `ticket.mjs log` or `ticket.mjs review` -->
