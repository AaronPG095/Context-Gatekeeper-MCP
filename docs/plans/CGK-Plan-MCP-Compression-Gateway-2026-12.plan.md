---
title: Plan - Feature: Optional MCP-to-MCP Compression Gateway (v1.7)
status: planned
agent: Codex
targetVersion: "1.7"
ticket: local://CGK:CGK-Plan-MCP-Compression-Gateway-2026-12
devTicketKey: CGK:CGK-Plan-MCP-Compression-Gateway-2026-12
---

## Summary
Implement Phase 7 (`v1.7`) of the ContextPlane Next-Era Roadmap: add `contextplane proxy` to wrap an upstream stdio MCP server, spill oversized upstream MCP tool payloads into FTS5 (`ArtifactStore`) with `fetch_chunk` retrieval, and optionally `--shrink-schemas` on `tools/list`.

## Acceptance criteria
- [ ] `contextplane proxy [--shrink-schemas] -- <cmd> [args...]` CLI subcommand implemented (`src/proxy/` + `src/cli.ts`).
- [ ] Oversized upstream `tools/call` responses are automatically spilled into `ArtifactStore` (FTS5) and returned as a compact summary + `artifact://<id>` / `fetch_chunk` pointer.
- [ ] `--shrink-schemas` compacts verbose upstream `tools/list` descriptions/schemas while preserving parameter names and required fields.
- [ ] Unit/integration tests cover proxy pass-through, oversized payload spill + `fetch_chunk`, and `--shrink-schemas`.
- [ ] `package.json` (and `package-lock.json`) bumped to `1.7.0`, `docs/ROADMAP.md` Phase 7 checked off, and `npm run typecheck && npx vitest run --maxWorkers=2` pass.

## Steps
- [ ] Implement MCP-to-MCP stdio proxy (`src/proxy/mcp-proxy.ts`) with `ArtifactStore` spill for oversized payloads.
- [ ] Add `--shrink-schemas` option for compacting upstream `tools/list` responses.
- [ ] Wire `contextplane proxy` CLI subcommand in `src/cli.ts`.
- [ ] Add unit/integration tests for proxy, payload spill, and `--shrink-schemas`.
- [ ] Bump `package.json` / `package-lock.json` to `1.7.0`, check off Phase 7 in `docs/ROADMAP.md`, and run `npm run typecheck && npx vitest run --maxWorkers=2`.

## Risks
- Upstream MCP server process lifecycle and stdio framing must be cleaned up cleanly on exit/disconnect.

## Out of scope
- Phase 8+ features (`edit_symbol`, SCIP/LSP, semantic retrieval).

## Context
- `src/cli.ts`
- `src/store/artifacts.ts`
- `src/tools/fetch-chunk.ts`
- `docs/ROADMAP.md`

## Notes
- Approved by user: "Yes, fix this up with codex. And then ADW loop through phase six to ten. Once again using Codex. Make sure that independent reviews are actually independent"
