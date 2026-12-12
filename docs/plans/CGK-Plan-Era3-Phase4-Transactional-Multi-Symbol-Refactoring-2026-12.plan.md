---
title: Plan - Feature: Era3 Phase4 Transactional Multi Symbol Refactoring
ticket: local://CGK:CGK-Plan-Era3-Phase4-Transactional-Multi-Symbol-Refactoring-2026-12
status: planned
branch: codex/era3-phase4-transactional-multi-symbol-refactoring
priority: 
state: 
due: 
appetite: 
version: 2.5
impact: minor
dependsOn: 
devTicketKey: CGK:CGK-Plan-Era3-Phase4-Transactional-Multi-Symbol-Refactoring-2026-12
agent: Codex
---
# Era3 Phase4 Transactional Multi Symbol Refactoring

## Summary

Batch hash-checked symbol edits across files. Restore edited files if verification fails.

## Context

src/tools/edit-symbol.ts:22 validates one edit. src/server.ts:338 exposes it to MCP. docs/ROADMAP.md:75 requests an edit and verify loop.

## Open questions

None

## Acceptance criteria

- [ ] AC1: Batch edits preflight all hashes, reject overlaps, update the index and safely roll back failures.
- [ ] AC2: Expose edit_symbols and optional verification with a CLI --verify option and regression tests.
- [ ] AC3: Ship 2.5.0 docs and roadmap with passing typecheck, tests and build.

## Steps

- [ ] Implement transaction and failure tests (AC1)
- [ ] Integrate MCP and CLI with verification tests (AC2)
- [ ] Update release metadata and verify (AC3)

## Risks

Reject stale inputs before any write. Preserve concurrent changes on rollback and report conflicts.

## Out of scope

Arbitrary command side effects and v3.0 ledger changes.

## Notes

Approved by Aaron: "Agreed. Loop through all remaining work in the roadmap."

Use GPT-6 Luna high for implementation and fixes, Sol medium for planning and Astra medium for demanding independent review.

## Progress log

<!-- One line per session/review, added with `ticket.mjs log` or `ticket.mjs review` -->
