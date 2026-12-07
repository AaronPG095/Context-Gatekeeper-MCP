---
title: Plan - Feature: MCP 2026 Protocol Modernization & UX Polish (v1.1)
status: planned
agent: Codex
targetVersion: "1.1"
ticket: local://CGK:CGK-Plan-MCP-Protocol-Modernization-2026-12
devTicketKey: CGK:CGK-Plan-MCP-Protocol-Modernization-2026-12
---

## Summary
Implement Phase 1 (`v1.1`) of the ContextPlane Next-Era Roadmap: add MCP `ToolAnnotations` (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) to all registered tools, emit `notifications/progress` for long-running commands and indexing, and expose `artifact://<id>` MCP Resources while keeping `tools/list` under `900` `o200k_base` tokens.

## Acceptance criteria
- [ ] All 6 MCP tools (`run_compact`, `fetch_chunk`, `repo_map`, `symbol_outline`, `read_symbol`, `find_references`) declare accurate `ToolAnnotations`.
- [ ] `tools/list` serialized schema remains under `900` `o200k_base` tokens.
- [ ] Long-running `run_compact` / `repo_map` indexing emits `notifications/progress` when a `progressToken` is provided in `_meta`.
- [ ] `artifact://<id>` MCP Resources (`resources/list` / `resources/read` or resource templates) expose persisted artifacts.
- [ ] `npm run typecheck`, `npm test`, and `npm run bench` pass.

## Steps
- [ ] Add `ToolAnnotations` to all 6 MCP tools in `src/server.ts` and verify `tools/list` token budget (`<900`).
- [ ] Wire `notifications/progress` support for long-running `run_compact` and `repo_map` indexing when `_meta.progressToken` is present.
- [ ] Register `artifact://` MCP Resource template/handler in `src/server.ts` backed by `ArtifactStore`.
- [ ] Add unit/integration tests for `ToolAnnotations`, `notifications/progress`, `artifact://` resources, and `tools/list` token budget.
- [ ] Bump `package.json` version to `1.1.0`, update `docs/ROADMAP.md` Phase 1 checklist, and run `npm run typecheck && npm test`.

## Risks
- Adding `ToolAnnotations` or resource metadata could push `tools/list` over the 900-token budget if descriptions are verbose; keep annotations concise and verified by test.
- Progress notifications must be no-ops when `_meta.progressToken` is absent.

## Out of scope
- Phase 2+ features (`fs.watch`, IPC daemon, Personalized PageRank, multi-language BindingResolver, SQLite call graph).

## Context
- `src/server.ts`
- `src/store/artifacts.ts`
- `docs/ROADMAP.md`

## Notes
- Approved by user: "Complete publishing and then ADW loop phases one to five of the roadmap. So V 1.1 to V 1.5 using Codex"
