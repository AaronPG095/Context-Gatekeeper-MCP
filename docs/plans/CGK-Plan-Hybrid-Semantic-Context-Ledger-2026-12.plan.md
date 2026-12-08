---
title: Plan - Feature: Opt-In Hybrid Semantic Retrieval & Session Context Ledger (v2.0)
status: shipped
agent: Codex
targetVersion: "2.0"
ticket: local://CGK:CGK-Plan-Hybrid-Semantic-Context-Ledger-2026-12
devTicketKey: CGK:CGK-Plan-Hybrid-Semantic-Context-Ledger-2026-12
branch: feat/v2.0-hybrid-semantic-context-ledger
worktree: Context-Gatekeeper-MCP
startedAt: 2026-12-08
reviewedBy: Codex
reviewVerdict: pass
reviewSession: codex-v2.0-reviewer
reviewProvenance: session-id
baseBranch: main
reviewFingerprint: d393749afcdadce1b43e699e93de7b4a1cea7000069abd33f0ae8576cf30d5c8
pr: https://github.com/AaronPG095/ContextPlane/pull/54
---

## Summary
Implement Phase 10 (`v2.0`) of the ContextPlane Next-Era Roadmap: add opt-in local symbol embeddings + FTS5 BM25 Reciprocal Rank Fusion (RRF) for hybrid semantic retrieval, and `TokenHUD`-ready session context ledgers (`contextplane ledger` / `TelemetryStore` session ledger export).

## Acceptance criteria
- [x] Opt-in local symbol embedding store + FTS5 BM25 Reciprocal Rank Fusion (RRF) hybrid retrieval implemented without requiring external API keys or network calls. verified(test): Semantic tests passed for BM25 and cosine RRF, scoped backfill, cache invalidation and deterministic ranking. Stdio opt-in found removeCredentials for delete credentials.
- [x] `TokenHUD`-ready session context ledger implemented (tracking per-session/per-tool token savings, active artifacts, and JSON/compact export via `contextplane ledger` CLI). verified(test): Ledger tests passed for shared MCP and CLI sessions, cross-cache totals, retained artifacts, and JSON and compact export.
- [x] `tools/list` remains under `900` `o200k_base` tokens and default mode remains zero-network/deterministic. verified(test): Live MCP tools/list measured 872 o200k_base tokens. Default search kept legacy ordering and did not create an embedding table. Local encoder uses SQLite and built-in computation.
- [x] Unit/integration tests cover RRF hybrid retrieval ranking and session context ledger export. verified(test): All four new RRF and ledger tests passed, including live MCP stdio and CLI coverage.
- [x] `package.json` (and `package-lock.json`) bumped to `2.0.0`, `docs/ROADMAP.md` Phase 10 checked off, and `npm run typecheck && npx vitest run --maxWorkers=2` pass. verified(test): Both manifests and server version are 2.0.0. Roadmap Phase 10 is checked. npm run typecheck and npx vitest run --maxWorkers=2 passed (210 tests).

## Steps
- [x] Implement opt-in local symbol embedding + FTS5 BM25 RRF fusion (`src/ast/semantic-search.ts` or `src/store/semantic.ts`). verified: Implemented and verified by the five acceptance criteria above.
- [x] Implement `TokenHUD`-ready session context ledger (`src/store/ledger.ts` + `contextplane ledger` CLI in `src/cli.ts`). verified: Implemented and verified by the five acceptance criteria above.
- [x] Add unit/integration tests for RRF hybrid retrieval and session context ledger. verified: Implemented and verified by the five acceptance criteria above.
- [x] Bump `package.json` / `package-lock.json` to `2.0.0`, check off Phase 10 in `docs/ROADMAP.md`, and run `npm run typecheck && npx vitest run --maxWorkers=2`. verified: Implemented and verified by the five acceptance criteria above.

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

## Progress log

- 2026-12-08 19:35 UTC, Codex (review: block): Independent review reproduced a nested hybrid-search transaction failure and identified missing conceptual recall evidence and rule attribution from the Phase 10 architecture blueprint.
- 2026-12-08 19:41 UTC, Codex (review: pass): Independent review passed: typecheck, 212/212 tests, hybrid semantic RRF, TokenHUD ledger, and 872/900 tools/list tokens verified. [reviewer: codex-v2.0-reviewer]
