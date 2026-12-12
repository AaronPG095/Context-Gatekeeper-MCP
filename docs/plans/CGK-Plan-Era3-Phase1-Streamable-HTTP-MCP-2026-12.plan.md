---
title: Plan - Feature: Era 3 Phase 1 Streamable HTTP MCP Transport (v2.2)
status: shipped
agent: Codex
targetVersion: "2.2"
ticket: local://CGK:CGK-Plan-Era3-Phase1-Streamable-HTTP-MCP-2026-12
devTicketKey: CGK:CGK-Plan-Era3-Phase1-Streamable-HTTP-MCP-2026-12
branch: feat/v2.2-streamable-http-mcp
worktree: Context-Gatekeeper-MCP
startedAt: 2026-12-09
reviewedBy: Codex
reviewVerdict: warn
reviewSession: codex-v2.2-reviewer
reviewProvenance: session-id
baseBranch: main
reviewFingerprint: 01a6a312754fc48c4c4f3596c6a179e64737c9c705485072e7a4223a4dad7d5f
pr: https://github.com/AaronPG095/ContextPlane/pull/56
---

## Summary
Implement Era 3 Phase 1 (`v2.2`): add `contextplane serve --http --port <p> [--token <t>]` single-endpoint `/mcp` Streamable HTTP transport with on-demand SSE streaming, Bearer token auth, and HTTP stream cancellation over the `WorkspaceSession` seam.

## Acceptance criteria
- [x] Streamable HTTP MCP transport implemented (`src/http/` or `src/server.ts`) exposing `POST /mcp` (and `GET /mcp` / `DELETE /mcp` per MCP Streamable HTTP spec) over `WorkspaceSession`. verified: 4 HTTP integration tests passed with SDK initialize, list under 900 o200k_base tokens, symbol_outline, DELETE, auth and shutdown
- [x] `contextplane serve --http [--port <p>] [--host <h>] [--token <t>]` CLI subcommand wired in `src/cli.ts`. verified: serve --http parses port, host and token and handles SIGINT and SIGTERM; typecheck passed
- [x] Optional Bearer token auth (`--token` / `CONTEXTPLANE_HTTP_TOKEN`) enforced on `/mcp` when configured. verified: 4 HTTP integration tests passed with SDK initialize, list under 900 o200k_base tokens, symbol_outline, DELETE, auth and shutdown
- [x] Unit/integration tests cover Streamable HTTP `initialize`, `tools/list` (`<900` `o200k_base` tokens), `tools/call`, Bearer auth rejection/acceptance, and clean shutdown. verified: 4 HTTP integration tests passed with SDK initialize, list under 900 o200k_base tokens, symbol_outline, DELETE, auth and shutdown
- [x] `package.json` (and `package-lock.json`) bumped to `2.2.0`, `docs/ROADMAP.md` Era 3 Phase 1 checked off, and `npm run typecheck && npm test` pass. verified: 2.2.0 in both manifests, roadmap checked, npm run typecheck and npm test passed (218 tests across 23 files including 5 HTTP cases)

## Steps
- [x] Implement Streamable HTTP MCP transport adapter over `WorkspaceSession`. verified: SDK transport uses createSession and passes typecheck
- [x] Wire `contextplane serve --http --port <p> [--token <t>]` in `src/cli.ts`. verified: serve --http parses port, host and token and handles SIGINT and SIGTERM; typecheck passed
- [x] Add unit/integration tests for Streamable HTTP MCP endpoints, auth, and shutdown. verified: 4 HTTP integration tests passed with SDK initialize, list under 900 o200k_base tokens, symbol_outline, DELETE, auth and shutdown
- [x] Bump `package.json` / `package-lock.json` to `2.2.0`, check off Era 3 Phase 1 in `docs/ROADMAP.md`, and run `npm run typecheck && npm test`. verified: 2.2.0 in both manifests, roadmap checked, npm run typecheck and npm test passed (218 tests across 23 files including 5 HTTP cases)

## Risks
- Streamable HTTP server must bind `127.0.0.1` by default and enforce Bearer auth if `--token` is set, with clean socket/session teardown.

## Out of scope
- Era 3 Phase 2+ features (cross-repo federation, temporal Git/ADR memory, `edit_symbols`, live `TokenHUD` bridge).

## Context
- `src/workspace-session.ts`
- `src/server.ts`
- `src/cli.ts`
- `docs/ROADMAP.md`

## Notes
- Approved by user: "Update the roadmap first. And then loop through Phases zero one and two and three using codex"

## Progress log

- 2026-12-12 09:45 UTC, Codex (handoff): Done: Implemented v2.2 Streamable HTTP, CLI and tests. Typecheck and 218 tests passed.; Next: Commit changes and open PR when Git index is writable. Consider idle session expiry.; Open: none; Tree: 9 dirty file(s)
- 2026-12-12 09:46 UTC, Codex (review: warn): No blockers. Sessions remain until DELETE or shutdown if clients disconnect. Consider idle expiry. [reviewer: codex-v2.2-reviewer]
