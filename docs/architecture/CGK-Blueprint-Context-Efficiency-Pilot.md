---
title: Blueprint: Context Efficiency Pilot
status: active
plannerModel: gemini-4-neon-medium
created: 2026-11-30
---
# Architecture Blueprint: Context Efficiency Pilot

## Goal & Non-Goals

Reduce model work and interruptions on verified Codex coding tasks. Test recoverable tool output first, then test voluntary chat compaction with tool behavior held fixed. Keep Codex's automatic compaction at its current setting during the experiments. A lower peak context or smaller response by itself does not establish a gain.

## Architecture & Boundaries

- Context Gatekeeper reduces new command output and keeps exact lines available by artifact ID. Test the existing MCP paths before deciding whether to change compression or routing.
- AI-Dev-Workflow owns the on-disk plan and handoff. Codex owns chat compaction. Test whether a short handoff and `/compact` at a real transition improve resumption.
- TokenHUD or its local usage source measures Codex. Gatekeeper and Local LLM Router Proxy metrics explain their own work. Keep the router, model, reasoning settings, and other connectors fixed within matched comparisons.

## Contracts & Invariants

- Use fixed starting revisions, task briefs, and verification. Keep instruction and tool configuration comparable and record cold or warm cache conditions.
- Preserving task correctness and retrievable diagnostic evidence is a prerequisite. Include failures and reruns in the resource accounting.
- Track cached and uncached input, model output, elapsed time, compaction events, and recovery calls. Treat per-tool response-size estimates and actual Codex token usage as separate measurements.
- Keep measurements local and aggregate. Record worktree/revision context with any evidence used to resume work.

## PR Slice Breakdown

1. [Gatekeeper Context Efficiency Pilot](../plans/CGK-Plan-Gatekeeper-Context-Efficiency-Pilot-2026-11.plan.md). Compare raw and Gatekeeper output with a diagnostic-recovery check, then measure the effect on matched Codex tasks.
2. Test default Codex behavior against a verified AI-Dev-Workflow handoff and manual compaction at a meaningful transition. Use the same Gatekeeper workflow in both conditions.
3. If the first two comparisons produce actionable evidence, test isolated router offload or MCP tool-set changes as applicable. Consider a Codex threshold only if measured interruptions justify it.

## Living Updates & ADRs

The first slice cites the benchmark evidence and records where it applies. Timing and routing changes require their own measured comparison.
