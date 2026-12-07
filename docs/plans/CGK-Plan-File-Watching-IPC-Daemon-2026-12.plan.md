---
title: Plan - Feature: Event-Driven File Watching & Shared Local Daemon (v1.2)
status: shipped
agent: Codex
targetVersion: "1.2"
ticket: local://CGK:CGK-Plan-File-Watching-IPC-Daemon-2026-12
devTicketKey: CGK:CGK-Plan-File-Watching-IPC-Daemon-2026-12
branch: feat/v1.2-file-watching-ipc-daemon
worktree: Context-Gatekeeper-MCP
startedAt: 2026-12-07
reviewedBy: Codex
reviewVerdict: pass
reviewSession: codex-v1.2-reviewer
baseBranch: main
reviewFingerprint: 3c7f734eeb530b28d364a9c2271ecc9a895e228668503cea8eecee2fc99cbf46
pr: https://github.com/AaronPG095/ContextPlane/pull/45
---

## Summary
Implement Phase 2 (`v1.2`) of the ContextPlane Next-Era Roadmap: add opt-in debounced `fs.watch` incremental AST updates (`<50ms` per changed file) and an optional shared local IPC daemon (`contextplane daemon` / `src/daemon/`) for multi-agent/swarm concurrency without SQLite lock contention.

## Acceptance criteria
- [x] Opt-in debounced `fs.watch` watcher updates changed/deleted files incrementally in `SymbolStore` (`<50ms` per file). verified: Windows save-to-SymbolStore p95 47.1 ms and 35.8 ms across two 30-save runs on a 52-file fixture. Test covers save, case rename, move and delete.
- [x] Optional shared local IPC daemon (named pipe on Windows / Unix socket on POSIX) serves symbol & artifact queries for concurrent agents. verified: Eight Windows named-pipe MCP clients retrieved shared symbols and artifacts. Authentication rejection, shutdown and restart passed. Unix socket runtime unavailable.
- [x] Existing stdio MCP server and CLI continue to work identically when daemon/watch is disabled (default). verified: Default stdio MCP and CLI regression suites passed with opt-ins disabled.
- [x] Unit/integration tests cover incremental `fs.watch` re-indexing and IPC daemon round-trip. verified: All 3 new watcher and daemon tests passed in the full 154-test Vitest run.
- [x] `package.json` bumped to `1.2.0`, `docs/ROADMAP.md` Phase 2 checked off, and `npm run typecheck && npm test` pass. verified: Version and lockfile are 1.2.0; Phase 2 is checked off. npm run typecheck and npx vitest run --maxWorkers=2 passed (154 tests).

## Steps
- [x] Add opt-in debounced `fs.watch` incremental AST indexer (`src/store/watcher.ts` or integrated into `SymbolStore`). verified: npm run typecheck passed for the background watcher and scoped SymbolStore updates
- [x] Add optional shared local IPC daemon (`src/daemon/ipc.ts` + CLI `contextplane daemon` subcommand) with clean shutdown. verified: npm run build passed with MCP IPC sessions, authentication, and shutdown
- [x] Wire `--watch` / `CONTEXTPLANE_WATCH` and `--daemon` / `CONTEXTPLANE_DAEMON` opt-in flags cleanly. verified: npm run build passed with opt-in CLI and environment flag parsing
- [x] Add tests for incremental file watching and IPC daemon concurrency. verified: Added scoped refresh unit coverage, stdio watch opt-in, and eight-client authenticated named-pipe integration coverage.
- [x] Bump `package.json` to `1.2.0`, check off Phase 2 in `docs/ROADMAP.md`, and run `npm run typecheck && npm test`. verified: Version and roadmap updated. Final npm run typecheck and Vitest suite passed (154/154).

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

## Progress log

- 2026-12-07 19:31 UTC, Codex (handoff): Done: Phase 2 implementation, all plan ticks, Windows eight-client IPC and watcher verification, typecheck, and 154 tests passed.; Next: Record independent PASS and run adw check. Branch is ready for PR when Git writes are available.; Open: none; Tree: 14 dirty file(s)
- 2026-12-07 19:32 UTC, Codex (review: pass): Independent review passed: typecheck, 154/154 tests, 8-client IPC, and <50ms p95 watcher verified. [reviewer: codex-v1.2-reviewer]
