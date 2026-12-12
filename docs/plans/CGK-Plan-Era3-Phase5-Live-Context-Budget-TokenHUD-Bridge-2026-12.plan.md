---
title: Plan - Feature: Era3 Phase5 Live Context Budget TokenHUD Bridge
ticket: local://CGK:CGK-Plan-Era3-Phase5-Live-Context-Budget-TokenHUD-Bridge-2026-12
status: shipped
branch: codex/era3-phase5-live-context-budget-tokenhud-bridge
priority: 
state: 
due: 
appetite: 
version: 3.0
impact: major
dependsOn: 
devTicketKey: CGK:CGK-Plan-Era3-Phase5-Live-Context-Budget-TokenHUD-Bridge-2026-12
agent: Codex
worktree: Context-Gatekeeper-MCP
startedAt: 2026-12-12
reviewedBy: Codex
reviewVerdict: pass
reviewSession: /root/review5
reviewProvenance: session-id
reviewModel: gpt-6.3-astra
baseBranch: main
reviewFingerprint: 01479017fc18072f137c248220be502dd7929426cac2b09dc57e14e0ddc51d07
pr: https://github.com/AaronPG095/ContextPlane/pull/60
---
# Era3 Phase5 Live Context Budget TokenHUD Bridge

## Summary

Extend ledger with opt-in live budget status, prompt-cache stability checks and a local TokenHUD JSON/SSE feed. Preserve legacy one-shot output.

## Context

src/store/ledger.ts:55 estimates session tool usage. src/cli.ts runLedgerCli exports schemaVersion 1. docs/ROADMAP.md:76-82 requests a live bridge and stable prompt inputs.

## Open questions

None

## Acceptance criteria

- [x] AC1: Opt-in budget tracks estimated returned tokens, remaining allowance and threshold states with prompt-input fingerprint changes covered by tests. verified(test): 4/4 budget and ledger tests passed. Built CLI feed tracked 5 to 105 estimated tokens on a 100-token budget and detected a changed AGENTS.md.
- [x] AC2: Loopback JSON and SSE deliver versioned live snapshots, refresh on ledger changes, disconnect cleanly and preserve existing ledger behavior. verified(test): 3/3 feed and ledger tests passed including ephemeral port, selected session, JSON, Origin rejection, initial SSE, updates and shutdown. Built CLI smoke observed matching snapshots.
- [x] AC3: Document producer contract and limitations, update roadmap and 3.0.0 metadata, pass typecheck, build, tests and packaging checks. verified(test): npm run typecheck, build, 236/236 tests in 28 files, benchmarks (851 MCP tokens) and tarball smoke for 3.0.0 passed. Latest CLI and shutdown assertions passed 5 focused tests.

## Steps

- [x] Build budget and cache stability signal (AC1) verified(test): 4/4 budget and ledger tests passed. Built CLI feed tracked 5 to 105 estimated tokens on a 100-token budget and detected a changed AGENTS.md.
- [x] Integrate CLI and local feed with regression tests (AC2) verified(test): 3/3 feed and ledger tests passed including ephemeral port, selected session, JSON, Origin rejection, initial SSE, updates and shutdown. Built CLI smoke observed matching snapshots.
- [x] Document and verify release (AC3) verified(test): npm run typecheck, build, 236/236 tests in 28 files, benchmarks (851 MCP tokens) and tarball smoke for 3.0.0 passed. Latest CLI and shutdown assertions passed 5 focused tests.

## Risks

Separate estimates from observed context load. Avoid transmitting source text or paths in the feed, bind only to loopback and handle disconnected clients.

## Out of scope

TokenHUD consumer code, provider cache-hit measurement and npm publishing.

## Notes

Approved by Aaron: "Agreed. Loop through all remaining work in the roadmap."

Use GPT-6 Luna high for implementation and fixes, Sol medium for planning and Astra medium for demanding independent review.

## Progress log

<!-- One line per session/review, added with `ticket.mjs log` or `ticket.mjs review` -->
- 2026-12-12 11:01 UTC, Codex (handoff): Done: Sol medium planning, Luna high budget and JSON/SSE feed, Astra medium review. 236 tests, typecheck, build, benchmarks, package and live feed smoke passed.; Next: Record final review, merge after CI and confirm roadmap and local tickets.; Open: none; Tree: 12 dirty file(s)
- 2026-12-12 11:01 UTC, Codex (review: pass): Verified CLI compatibility, budget and live feed, privacy and shutdown, corrected first-snapshot semantics and JSON docs. All ACs passed. [reviewer: /root/review5] (model: gpt-6.3-astra)
