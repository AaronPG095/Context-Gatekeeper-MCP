---
title: Plan - Feature: Optional MCP-to-MCP Compression Gateway (v1.7)
status: shipped
agent: Codex
targetVersion: "1.7"
ticket: local://CGK:CGK-Plan-MCP-Compression-Gateway-2026-12
devTicketKey: CGK:CGK-Plan-MCP-Compression-Gateway-2026-12
branch: feat/v1.7-mcp-compression-gateway
worktree: Context-Gatekeeper-MCP
startedAt: 2026-12-08
reviewedBy: Codex
reviewVerdict: pass
reviewSession: codex-v1.7-reviewer
reviewProvenance: session-id
baseBranch: main
reviewFingerprint: f9d94ebfb345b00e40e8c29ce8069d0201c2d8f4d699af4e843f157904c171d7
pr: https://github.com/AaronPG095/ContextPlane/pull/51
---

## Summary
Implement Phase 7 (`v1.7`) of the ContextPlane Next-Era Roadmap: add `contextplane proxy` to wrap an upstream stdio MCP server, spill oversized upstream MCP tool payloads into FTS5 (`ArtifactStore`) with `fetch_chunk` retrieval, and optionally `--shrink-schemas` on `tools/list`.

## Acceptance criteria
- [x] `contextplane proxy [--shrink-schemas] -- <cmd> [args...]` CLI subcommand implemented (`src/proxy/` + `src/cli.ts`). verified(test): mcp-proxy.test.ts passes 4 tests for CLI stdio pass-through, complete cursor recovery and FTS5 search, and opt-in nested schema compaction.
- [x] Oversized upstream `tools/call` responses are automatically spilled into `ArtifactStore` (FTS5) and returned as a compact summary + `artifact://<id>` / `fetch_chunk` pointer. verified(test): mcp-proxy.test.ts passes 4 tests for CLI stdio pass-through, complete cursor recovery and FTS5 search, and opt-in nested schema compaction.
- [x] `--shrink-schemas` compacts verbose upstream `tools/list` descriptions/schemas while preserving parameter names and required fields. verified(test): mcp-proxy.test.ts passes 4 tests for CLI stdio pass-through, complete cursor recovery and FTS5 search, and opt-in nested schema compaction.
- [x] Unit/integration tests cover proxy pass-through, oversized payload spill + `fetch_chunk`, and `--shrink-schemas`. verified(test): mcp-proxy.test.ts passes 4 tests for CLI stdio pass-through, complete cursor recovery and FTS5 search, and opt-in nested schema compaction.
- [x] `package.json` (and `package-lock.json`) bumped to `1.7.0`, `docs/ROADMAP.md` Phase 7 checked off, and `npm run typecheck && npx vitest run --maxWorkers=2` pass. verified(cmd): Both package manifests are 1.7.0 and Phase 7 is checked on the roadmap. npm run typecheck and npx vitest run --maxWorkers=2 passed (196 tests across 18 files).

## Steps
- [x] Implement MCP-to-MCP stdio proxy (`src/proxy/mcp-proxy.ts`) with `ArtifactStore` spill for oversized payloads.
- [x] Add `--shrink-schemas` option for compacting upstream `tools/list` responses.
- [x] Wire `contextplane proxy` CLI subcommand in `src/cli.ts`.
- [x] Add unit/integration tests for proxy, payload spill, and `--shrink-schemas`.
- [x] Bump `package.json` / `package-lock.json` to `1.7.0`, check off Phase 7 in `docs/ROADMAP.md`, and run `npm run typecheck && npx vitest run --maxWorkers=2`.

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

## Progress log

- 2026-12-08 18:51 UTC, Codex (review: pass): Independent review passed: build, typecheck, 196/196 tests, contextplane proxy, FTS5 spill, and --shrink-schemas verified. [reviewer: codex-v1.7-reviewer]
