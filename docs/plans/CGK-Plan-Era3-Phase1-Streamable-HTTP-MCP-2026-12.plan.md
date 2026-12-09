---
title: Plan - Feature: Era 3 Phase 1 Streamable HTTP MCP Transport (v2.2)
status: planned
agent: Codex
targetVersion: "2.2"
ticket: local://CGK:CGK-Plan-Era3-Phase1-Streamable-HTTP-MCP-2026-12
devTicketKey: CGK:CGK-Plan-Era3-Phase1-Streamable-HTTP-MCP-2026-12
---

## Summary
Implement Era 3 Phase 1 (`v2.2`): add `contextplane serve --http --port <p> [--token <t>]` single-endpoint `/mcp` Streamable HTTP transport with on-demand SSE streaming, Bearer token auth, and HTTP stream cancellation over the `WorkspaceSession` seam.

## Acceptance criteria
- [ ] Streamable HTTP MCP transport implemented (`src/http/` or `src/server.ts`) exposing `POST /mcp` (and `GET /mcp` / `DELETE /mcp` per MCP Streamable HTTP spec) over `WorkspaceSession`.
- [ ] `contextplane serve --http [--port <p>] [--host <h>] [--token <t>]` CLI subcommand wired in `src/cli.ts`.
- [ ] Optional Bearer token auth (`--token` / `CONTEXTPLANE_HTTP_TOKEN`) enforced on `/mcp` when configured.
- [ ] Unit/integration tests cover Streamable HTTP `initialize`, `tools/list` (`<900` `o200k_base` tokens), `tools/call`, Bearer auth rejection/acceptance, and clean shutdown.
- [ ] `package.json` (and `package-lock.json`) bumped to `2.2.0`, `docs/ROADMAP.md` Era 3 Phase 1 checked off, and `npm run typecheck && npm test` pass.

## Steps
- [ ] Implement Streamable HTTP MCP transport adapter over `WorkspaceSession`.
- [ ] Wire `contextplane serve --http --port <p> [--token <t>]` in `src/cli.ts`.
- [ ] Add unit/integration tests for Streamable HTTP MCP endpoints, auth, and shutdown.
- [ ] Bump `package.json` / `package-lock.json` to `2.2.0`, check off Era 3 Phase 1 in `docs/ROADMAP.md`, and run `npm run typecheck && npm test`.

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
