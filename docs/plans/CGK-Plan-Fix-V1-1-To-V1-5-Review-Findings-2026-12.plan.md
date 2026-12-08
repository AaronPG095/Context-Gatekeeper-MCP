---
title: Plan - Bug: Fix v1.1-v1.5 Independent Review Findings
status: planned
agent: Codex
targetVersion: "1.5.1"
ticket: local://CGK:CGK-Plan-Fix-V1-1-To-V1-5-Review-Findings-2026-12
devTicketKey: CGK:CGK-Plan-Fix-V1-1-To-V1-5-Review-Findings-2026-12
---

## Summary
Resolve the blocking and non-blocking findings identified in the independent Codex review of PRs #44-#48 (`v1.1`–`v1.5`):
1. Resolve direct static-method calls (`Service.update`) in `src/ast/typescript-bindings.ts` so `impact` / `symbol_calls` captures class static-method callers.
2. Cap/budget `artifact://` `resources/read` in `src/server.ts` so large captures do not spike memory or stall the daemon.
3. Add workspace/watcher cleanup on client disconnect or idle eviction in `src/server.ts`.
4. Use resolved targets in the PageRank graph (`src/store/symbols.ts`) instead of bare-name joins where resolved targets exist.
5. Support resolved non-TS aliases in `read_symbol(include_deps)` (`src/store/symbols.ts`).

## Acceptance criteria
- [ ] `Service.update` static-method calls appear in `impact` / `symbol_calls` results (verified by test).
- [ ] `artifact://` `resources/read` enforces a safe byte/line cap with truncation notice (verified by test).
- [ ] Watcher/workspace resources can be closed/cleaned up on disconnect/shutdown.
- [ ] PageRank graph uses resolved targets when available, and `read_symbol(include_deps)` resolves non-TS aliases.
- [ ] `npm run typecheck && npx vitest run --maxWorkers=2` pass.

## Steps
- [ ] Fix `Service.update` static-method call resolution in `src/ast/typescript-bindings.ts`.
- [ ] Add bounded reading / response budgeting to `artifact://` `resources/read` in `src/server.ts`.
- [ ] Add watcher/workspace cleanup, PageRank resolved-target edges, and `read_symbol(include_deps)` non-TS alias support.
- [ ] Add regression tests for all fixes and run `npm run typecheck && npx vitest run --maxWorkers=2`.

## Risks
- Changing `typescript-bindings.ts` member resolution must not introduce false positives on unrelated methods.

## Out of scope
- Phase 6–10 features (`v1.6`–`v2.0`).

## Context
- `src/ast/typescript-bindings.ts`
- `src/server.ts`
- `src/store/symbols.ts`

## Notes
- Approved by user: "Yes, fix this up with codex. And then ADW loop through phase six to ten. Once again using Codex. Make sure that independent reviews are actually independent"
