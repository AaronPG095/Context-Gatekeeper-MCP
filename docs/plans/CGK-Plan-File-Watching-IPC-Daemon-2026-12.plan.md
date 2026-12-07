---
title: Plan - Feature: Event-Driven File Watching & Shared Local Daemon (v1.2)
status: planned
agent: Codex
targetVersion: "1.2"
ticket: local://CGK:CGK-Plan-File-Watching-IPC-Daemon-2026-12
devTicketKey: CGK:CGK-Plan-File-Watching-IPC-Daemon-2026-12
---

## Summary
Implement Phase 2 (`v1.2`) of the ContextPlane Next-Era Roadmap: add opt-in debounced `fs.watch` incremental AST updates (`<50ms` per changed file) and an optional shared local IPC daemon (`contextplane daemon` / `src/daemon/`) for multi-agent/swarm concurrency without SQLite lock contention.

## Acceptance criteria
- [ ] Opt-in debounced `fs.watch` watcher updates changed/deleted files incrementally in `SymbolStore` (`<50ms` per file).
- [ ] Optional shared local IPC daemon (named pipe on Windows / Unix socket on POSIX) serves symbol & artifact queries for concurrent agents.
- [ ] Existing stdio MCP server and CLI continue to work identically when daemon/watch is disabled (default).
- [ ] Unit/integration tests cover incremental `fs.watch` re-indexing and IPC daemon round-trip.
- [ ] `package.json` bumped to `1.2.0`, `docs/ROADMAP.md` Phase 2 checked off, and `npm run typecheck && npm test` pass.

## Steps
- [ ] Add opt-in debounced `fs.watch` incremental AST indexer (`src/store/watcher.ts` or integrated into `SymbolStore`).
- [ ] Add optional shared local IPC daemon (`src/daemon/ipc.ts` + CLI `contextplane daemon` subcommand) with clean shutdown.
- [ ] Wire `--watch` / `CONTEXTPLANE_WATCH` and `--daemon` / `CONTEXTPLANE_DAEMON` opt-in flags cleanly.
- [ ] Add tests for incremental file watching and IPC daemon concurrency.
- [ ] Bump `package.json` to `1.2.0`, check off Phase 2 in `docs/ROADMAP.md`, and run `npm run typecheck && npm test`.

## Risks
- `fs.watch` on Windows can emit duplicate events; debouncing per-path (e.g. 50ms) prevents redundant AST parses.
- Named pipe / Unix socket cleanup on exit must be handled to avoid stale socket files.

## Out of scope
- Phase 3+ features (Personalized PageRank, multi-language BindingResolver, SQLite call graph).

## Context
- `src/store/symbols.ts`
- `src/store/db.ts`
- `src/cli.ts`
- `docs/ROADMAP.md`

## Notes
- Approved by user: "Complete publishing and then ADW loop phases one to five of the roadmap. So V 1.1 to V 1.5 using Codex"
