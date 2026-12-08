---
title: Plan - Bug: Fix v1.1-v1.5 Independent Review Findings
status: shipped
agent: Codex
targetVersion: "1.5.1"
ticket: local://CGK:CGK-Plan-Fix-V1-1-To-V1-5-Review-Findings-2026-12
devTicketKey: CGK:CGK-Plan-Fix-V1-1-To-V1-5-Review-Findings-2026-12
branch: fix/v1.1-v1.5-review-findings
worktree: Context-Gatekeeper-MCP
startedAt: 2026-12-08
reviewedBy: Codex
reviewVerdict: pass
reviewSession: /root/reviewer
reviewProvenance: session-id
baseBranch: main
reviewFingerprint: ac45c2b3d3b4b514e96cb4fa3f315d32075154281ea0aa87038c8f3085f2ff43
pr: https://github.com/AaronPG095/ContextPlane/pull/49
---

## Summary
Resolve the blocking and non-blocking findings identified in the independent Codex review of PRs #44-#48 (`v1.1`–`v1.5`):
1. Resolve direct static-method calls (`Service.update`) in `src/ast/typescript-bindings.ts` so `impact` / `symbol_calls` captures class static-method callers.
2. Cap/budget `artifact://` `resources/read` in `src/server.ts` so large captures do not spike memory or stall the daemon.
3. Add workspace/watcher cleanup on client disconnect or idle eviction in `src/server.ts`.
4. Use resolved targets in the PageRank graph (`src/store/symbols.ts`) instead of bare-name joins where resolved targets exist.
5. Support resolved non-TS aliases in `read_symbol(include_deps)` (`src/store/symbols.ts`).

## Acceptance criteria
- [x] `Service.update` static-method calls appear in `impact` / `symbol_calls` results (verified by test). verified(test): Call graph regression verifies local, aliased import and namespace callers and rejects instance and shadowed members.
- [x] `artifact://` `resources/read` enforces a safe byte/line cap with truncation notice (verified by test). verified(test): MCP preview regression verifies 64 KiB and 500-line caps, UTF-8 boundaries and fetch_chunk continuation.
- [x] Watcher/workspace resources can be closed/cleaned up on disconnect/shutdown. verified(test): Watcher regression verifies shared-session release, workspace reopen and primary disconnect shutdown.
- [x] PageRank graph uses resolved targets when available, and `read_symbol(include_deps)` resolves non-TS aliases. verified(test): Navigation regression verifies JavaScript graph edges and aliased one-hop dependencies against colliding exports.
- [x] `npm run typecheck && npx vitest run --maxWorkers=2` pass. verified(cmd): npm run typecheck and npx vitest run --maxWorkers=2 passed with 171 tests in 16 files.

## Steps
- [x] Fix `Service.update` static-method call resolution in `src/ast/typescript-bindings.ts`.
- [x] Add bounded reading / response budgeting to `artifact://` `resources/read` in `src/server.ts`.
- [x] Add watcher/workspace cleanup, PageRank resolved-target edges, and `read_symbol(include_deps)` non-TS alias support.
- [x] Add regression tests for all fixes and run `npm run typecheck && npx vitest run --maxWorkers=2`.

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

## Progress log

- 2026-12-08 11:31 UTC, Codex (review: pass): Independent re-review reproduced artifact discovery after eviction and bounded modern and legacy 32 MiB reads. Test integrity passed. [reviewer: /root/reviewer]
- 2026-12-08 11:32 UTC, Codex (handoff): Done: Implemented all five fixes. Typecheck and all 171 tests passed. Independent re-review passed.; Next: Commit and ship from a session with writable Git metadata.; Open: This session has read-only Git metadata.; Tree: 14 dirty file(s)
