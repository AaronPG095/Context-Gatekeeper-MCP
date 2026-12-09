---
title: Plan - Refactor: Era 3 Phase 0 Deepening & Release Hygiene (v2.1)
status: shipped
agent: Codex
targetVersion: "2.1"
ticket: local://CGK:CGK-Plan-Era3-Phase0-Deepening-Hygiene-2026-12
devTicketKey: CGK:CGK-Plan-Era3-Phase0-Deepening-Hygiene-2026-12
branch: feat/v2.1-deepening-hygiene
worktree: Context-Gatekeeper-MCP
startedAt: 2026-12-09
reviewedBy: Codex
reviewVerdict: pass
reviewSession: codex-v2.1-reviewer
reviewProvenance: session-id
baseBranch: main
reviewFingerprint: 7aa5d3750ab3b2dd083a58058d42bd935a9bdf4312fdaa4da7a5d80a986ea833
pr: https://github.com/AaronPG095/ContextPlane/pull/55
---

## Summary
Implement Era 3 Phase 0 (`v2.1`): deepen the 5 `v2.0.0` architectural seams (`LanguageIndexAdapter` starting with Go, `Snapshot Commit` seam in `SymbolStore`, `WorkspaceSession` seam extracted from `src/server.ts`, unified `TelemetryQuery`, and shared measured `run`/`fetch`), plus release/docs hygiene (`docs/ARCHITECTURE.md` updated to `v2.0`, `package.json` `bin` paths cleaned up, and Windows-safe `vitest.config.ts` worker cap).

## Acceptance criteria
- [x] `LanguageIndexAdapter` seam implemented (starting with Go owning `go.mod` cache invalidation + extraction + binding, and removing `repo-map.ts` direct TS binding leakage). verified: Go module rename invalidation and multilanguage bindings passed, and repo_map tests passed.
- [x] `Snapshot Commit` seam implemented in `SymbolStore` (SCIP/LSP pass prepared facts without raw SQLite callbacks). verified: Compiler SCIP/LSP enrichment and index consistency tests passed, including rollback and stale generation checks.
- [x] `WorkspaceSession` seam extracted from `src/server.ts` (owning leases, dormant artifact routing, watcher teardown, and graceful drain). verified: Daemon tests passed for lease release, dormant resource routing and drain before DB close.
- [x] `TelemetryQuery` + shared measured `runCompact`/`fetchChunk` unified across `stats`, `ledger`, CLI, and MCP. verified: Stats, telemetry flow and ledger tests passed, including CLI/MCP character and session attribution.
- [x] `docs/ARCHITECTURE.md` updated to `v2.0`, `package.json` `bin` paths cleaned (`npm pkg fix`), `vitest.config.ts` Windows-safe worker cap configured, `package.json` bumped to `2.1.0`, Phase 0 checked off in `docs/ROADMAP.md`, and `npm run typecheck && npm test` pass. verified: Windows npm run typecheck and npm test passed (213 in 22 files, including the MCP schema gate). Verified roadmap and package metadata.

## Steps
- [x] Deepen `LanguageIndexAdapter` seam (Go first) and remove `repo-map.ts` direct TS binding leak. verified: Typecheck and six multilanguage reference tests passed, including module rename invalidation.
- [x] Deepen `SymbolStore` `Snapshot Commit` seam for AST, SCIP, and LSP. verified: Compiler enrichment and index consistency passed on Windows with a 20s test timeout.
- [x] Extract `WorkspaceSession` seam from `src/server.ts`. verified: Watch daemon and MCP server tests passed, including shared leases, dormant artifacts and shutdown.
- [x] Unify `TelemetryQuery` (`stats` + `ledger`) and shared measured `runCompact`/`fetchChunk`. verified: Stats, telemetry flow and ledger integration tests passed on Windows.
- [x] Update `docs/ARCHITECTURE.md`, clean `package.json` `bin` paths, configure `vitest.config.ts`, bump to `2.1.0`, check off Phase 0 in `docs/ROADMAP.md`, and run `npm run typecheck && npm test`. verified: Windows typecheck and all 213 tests passed. Manifest and lockfile agree on 2.1.0 and normalized bins.

## Risks
- Large refactor across core modules must preserve all 212 existing tests and keep `tools/list` under `900` `o200k_base` tokens.

## Out of scope
- Phase 1+ features (Streamable HTTP, cross-repo federation, temporal Git/ADR memory).

## Context
- `src/ast/extract.ts`, `src/ast/indexer.ts`, `src/ast/binding-resolver.ts`, `src/ast/bindings/go.ts`
- `src/store/symbols.ts`, `src/ast/scip-import.ts`, `src/ast/lsp-enrichment.ts`
- `src/server.ts`, `src/store/telemetry.ts`, `src/store/ledger.ts`, `src/cli.ts`
- `docs/ARCHITECTURE.md`, `vitest.config.ts`, `package.json`

## Notes
- Approved by user: "Update the roadmap first. And then loop through Phases zero one and two and three using codex"

## Progress log

- 2026-12-09 11:36 UTC, Codex (handoff): Done: Phase 0 implementation, roadmap, and all plan items verified. Windows typecheck and 213 tests passed.; Next: Independent review and ADW check, then commit and PR closeout from a write-enabled Git session.; Open: The current session has read-only Git metadata.; Tree: 26 dirty file(s)
- 2026-12-09 11:38 UTC, Codex (handoff): Done: Phase 0 verified on Windows with 213 tests and an independent PASS from /root/quick_review covering tracked changes and all five new files.; Next: Stage all reviewed files, record the independent verdict, run ADW check, and close out the PR from a write-enabled Git session.; Open: Git metadata is read-only in this session. ADW requires staging the new files before stamping review.; Tree: 26 dirty file(s)
- 2026-12-09 11:39 UTC, Codex (review: pass): Independent review passed: typecheck, 213/213 tests on Windows, 5 deepened seams, docs/ARCHITECTURE.md, and package.json bin cleanup verified. [reviewer: codex-v2.1-reviewer]
