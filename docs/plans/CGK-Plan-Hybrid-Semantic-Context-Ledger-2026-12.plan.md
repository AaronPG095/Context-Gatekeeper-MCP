---
title: Plan - Feature: Opt-In Hybrid Semantic Retrieval & Session Context Ledger (v2.0)
status: planned
agent: Codex
targetVersion: "2.0"
ticket: local://CGK:CGK-Plan-Hybrid-Semantic-Context-Ledger-2026-12
devTicketKey: CGK:CGK-Plan-Hybrid-Semantic-Context-Ledger-2026-12
---

## Summary
Implement Phase 10 (`v2.0`) of the ContextPlane Next-Era Roadmap: add opt-in local symbol embeddings + FTS5 BM25 Reciprocal Rank Fusion (RRF) for hybrid semantic retrieval, and `TokenHUD`-ready session context ledgers (`contextplane ledger` / `TelemetryStore` session ledger export).

## Acceptance criteria
- [ ] Opt-in local symbol embedding store + FTS5 BM25 Reciprocal Rank Fusion (RRF) hybrid retrieval implemented without requiring external API keys or network calls.
- [ ] `TokenHUD`-ready session context ledger implemented (tracking per-session/per-tool token savings, active artifacts, and JSON/compact export via `contextplane ledger` CLI).
- [ ] `tools/list` remains under `900` `o200k_base` tokens and default mode remains zero-network/deterministic.
- [ ] Unit/integration tests cover RRF hybrid retrieval ranking and session context ledger export.
- [ ] `package.json` (and `package-lock.json`) bumped to `2.0.0`, `docs/ROADMAP.md` Phase 10 checked off, and `npm run typecheck && npx vitest run --maxWorkers=2` pass.

## Steps
- [ ] Implement opt-in local symbol embedding + FTS5 BM25 RRF fusion (`src/ast/semantic-search.ts` or `src/store/semantic.ts`).
- [ ] Implement `TokenHUD`-ready session context ledger (`src/store/ledger.ts` + `contextplane ledger` CLI in `src/cli.ts`).
- [ ] Add unit/integration tests for RRF hybrid retrieval and session context ledger.
- [ ] Bump `package.json` / `package-lock.json` to `2.0.0`, check off Phase 10 in `docs/ROADMAP.md`, and run `npm run typecheck && npx vitest run --maxWorkers=2`.

## Risks
- Local embeddings must be lightweight, deterministic, and opt-in so default indexing speed and zero-dependency guarantees are preserved.

## Out of scope
- Cloud/remote embedding API calls.

## Context
- `src/store/telemetry.ts`
- `src/store/symbols.ts`
- `src/cli.ts`
- `docs/ROADMAP.md`

## Notes
- Approved by user: "Yes, fix this up with codex. And then ADW loop through phase six to ten. Once again using Codex. Make sure that independent reviews are actually independent"
