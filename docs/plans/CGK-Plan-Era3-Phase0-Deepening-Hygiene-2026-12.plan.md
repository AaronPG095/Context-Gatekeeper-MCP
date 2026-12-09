---
title: Plan - Refactor: Era 3 Phase 0 Deepening & Release Hygiene (v2.1)
status: planned
agent: Codex
targetVersion: "2.1"
ticket: local://CGK:CGK-Plan-Era3-Phase0-Deepening-Hygiene-2026-12
devTicketKey: CGK:CGK-Plan-Era3-Phase0-Deepening-Hygiene-2026-12
---

## Summary
Implement Era 3 Phase 0 (`v2.1`): deepen the 5 `v2.0.0` architectural seams (`LanguageIndexAdapter` starting with Go, `Snapshot Commit` seam in `SymbolStore`, `WorkspaceSession` seam extracted from `src/server.ts`, unified `TelemetryQuery`, and shared measured `run`/`fetch`), plus release/docs hygiene (`docs/ARCHITECTURE.md` updated to `v2.0`, `package.json` `bin` paths cleaned up, and Windows-safe `vitest.config.ts` worker cap).

## Acceptance criteria
- [ ] `LanguageIndexAdapter` seam implemented (starting with Go owning `go.mod` cache invalidation + extraction + binding, and removing `repo-map.ts` direct TS binding leakage).
- [ ] `Snapshot Commit` seam implemented in `SymbolStore` (SCIP/LSP pass prepared facts without raw SQLite callbacks).
- [ ] `WorkspaceSession` seam extracted from `src/server.ts` (owning leases, dormant artifact routing, watcher teardown, and graceful drain).
- [ ] `TelemetryQuery` + shared measured `runCompact`/`fetchChunk` unified across `stats`, `ledger`, CLI, and MCP.
- [ ] `docs/ARCHITECTURE.md` updated to `v2.0`, `package.json` `bin` paths cleaned (`npm pkg fix`), `vitest.config.ts` Windows-safe worker cap configured, `package.json` bumped to `2.1.0`, Phase 0 checked off in `docs/ROADMAP.md`, and `npm run typecheck && npm test` pass.

## Steps
- [ ] Deepen `LanguageIndexAdapter` seam (Go first) and remove `repo-map.ts` direct TS binding leak.
- [ ] Deepen `SymbolStore` `Snapshot Commit` seam for AST, SCIP, and LSP.
- [ ] Extract `WorkspaceSession` seam from `src/server.ts`.
- [ ] Unify `TelemetryQuery` (`stats` + `ledger`) and shared measured `runCompact`/`fetchChunk`.
- [ ] Update `docs/ARCHITECTURE.md`, clean `package.json` `bin` paths, configure `vitest.config.ts`, bump to `2.1.0`, check off Phase 0 in `docs/ROADMAP.md`, and run `npm run typecheck && npm test`.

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
