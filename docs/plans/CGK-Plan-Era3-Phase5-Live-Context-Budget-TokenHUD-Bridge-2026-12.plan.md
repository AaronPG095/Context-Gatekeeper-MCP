---
title: Plan - Feature: Era3 Phase5 Live Context Budget TokenHUD Bridge
ticket: local://CGK:CGK-Plan-Era3-Phase5-Live-Context-Budget-TokenHUD-Bridge-2026-12
status: planned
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
---
# Era3 Phase5 Live Context Budget TokenHUD Bridge

## Summary

Extend ledger with opt-in live budget status, prompt-cache stability checks and a local TokenHUD JSON/SSE feed. Preserve legacy one-shot output.

## Context

src/store/ledger.ts:55 estimates session tool usage. src/cli.ts runLedgerCli exports schemaVersion 1. docs/ROADMAP.md:76-82 requests a live bridge and stable prompt inputs.

## Open questions

None

## Acceptance criteria

- [ ] AC1: Opt-in budget tracks estimated returned tokens, remaining allowance and threshold states with prompt-input fingerprint changes covered by tests.
- [ ] AC2: Loopback JSON and SSE deliver versioned live snapshots, refresh on ledger changes, disconnect cleanly and preserve existing ledger behavior.
- [ ] AC3: Document producer contract and limitations, update roadmap and 3.0.0 metadata, pass typecheck, build, tests and packaging checks.

## Steps

- [ ] Build budget and cache stability signal (AC1)
- [ ] Integrate CLI and local feed with regression tests (AC2)
- [ ] Document and verify release (AC3)

## Risks

Separate estimates from observed context load. Avoid transmitting source text or paths in the feed, bind only to loopback and handle disconnected clients.

## Out of scope

TokenHUD consumer code, provider cache-hit measurement and npm publishing.

## Notes

Approved by Aaron: "Agreed. Loop through all remaining work in the roadmap."

Use GPT-6 Luna high for implementation and fixes, Sol medium for planning and Astra medium for demanding independent review.

## Progress log

<!-- One line per session/review, added with `ticket.mjs log` or `ticket.mjs review` -->
