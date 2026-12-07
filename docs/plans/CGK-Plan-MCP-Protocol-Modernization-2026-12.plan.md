---
title: Plan - Feature: MCP 2026 Protocol Modernization & UX Polish (v1.1)
status: shipped
agent: Codex
targetVersion: "1.1"
ticket: local://CGK:CGK-Plan-MCP-Protocol-Modernization-2026-12
devTicketKey: CGK:CGK-Plan-MCP-Protocol-Modernization-2026-12
branch: feat/v1.1-mcp-protocol-modernization
worktree: Context-Gatekeeper-MCP
startedAt: 2026-12-07
reviewedBy: Codex
reviewVerdict: pass
reviewSession: /root/reviewer
baseBranch: main
reviewFingerprint: acdc68f1324970c3824e18e1a297b5c65e44475686dfed08df2ac841b46f4bbc
pr: https://github.com/AaronPG095/ContextPlane/pull/44
---

## Summary
Implement Phase 1 (`v1.1`) of the ContextPlane Next-Era Roadmap: add MCP `ToolAnnotations` (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) to all registered tools, emit `notifications/progress` for long-running commands and indexing, and expose `artifact://<id>` MCP Resources while keeping `tools/list` under `900` `o200k_base` tokens.

## Acceptance criteria
- [x] All 6 MCP tools (`run_compact`, `fetch_chunk`, `repo_map`, `symbol_outline`, `read_symbol`, `find_references`) declare accurate `ToolAnnotations`. verified(test): Stdio integration covers all six annotations, token-scoped progress and no-token calls, resource discovery and persisted reads; full tools/list result is 838 o200k_base tokens. ArtifactStore retention test covers listing and eviction.
- [x] `tools/list` serialized schema remains under `900` `o200k_base` tokens. verified(test): Stdio integration covers all six annotations, token-scoped progress and no-token calls, resource discovery and persisted reads; full tools/list result is 838 o200k_base tokens. ArtifactStore retention test covers listing and eviction.
- [x] Long-running `run_compact` / `repo_map` indexing emits `notifications/progress` when a `progressToken` is provided in `_meta`. verified(test): Stdio integration covers all six annotations, token-scoped progress and no-token calls, resource discovery and persisted reads; full tools/list result is 838 o200k_base tokens. ArtifactStore retention test covers listing and eviction.
- [x] `artifact://<id>` MCP Resources (`resources/list` / `resources/read` or resource templates) expose persisted artifacts. verified(test): Stdio integration covers all six annotations, token-scoped progress and no-token calls, resource discovery and persisted reads; full tools/list result is 838 o200k_base tokens. ArtifactStore retention test covers listing and eviction.
- [x] `npm run typecheck`, `npm test`, and `npm run bench` pass. verified(cmd): v1.1.0 package and lockfile, Phase 1 roadmap checked, npm typecheck and all 151 tests passed with VITEST_MAX_WORKERS=2; npm run bench passed.

## Steps
- [x] Add `ToolAnnotations` to all 6 MCP tools in `src/server.ts` and verify `tools/list` token budget (`<900`). verified(test): Stdio integration covers all six annotations, token-scoped progress and no-token calls, resource discovery and persisted reads; full tools/list result is 838 o200k_base tokens. ArtifactStore retention test covers listing and eviction.
- [x] Wire `notifications/progress` support for long-running `run_compact` and `repo_map` indexing when `_meta.progressToken` is present. verified(test): Stdio integration covers all six annotations, token-scoped progress and no-token calls, resource discovery and persisted reads; full tools/list result is 838 o200k_base tokens. ArtifactStore retention test covers listing and eviction.
- [x] Register `artifact://` MCP Resource template/handler in `src/server.ts` backed by `ArtifactStore`. verified(test): Stdio integration covers all six annotations, token-scoped progress and no-token calls, resource discovery and persisted reads; full tools/list result is 838 o200k_base tokens. ArtifactStore retention test covers listing and eviction.
- [x] Add unit/integration tests for `ToolAnnotations`, `notifications/progress`, `artifact://` resources, and `tools/list` token budget. verified(test): Stdio integration covers all six annotations, token-scoped progress and no-token calls, resource discovery and persisted reads; full tools/list result is 838 o200k_base tokens. ArtifactStore retention test covers listing and eviction.
- [x] Bump `package.json` version to `1.1.0`, update `docs/ROADMAP.md` Phase 1 checklist, and run `npm run typecheck && npm test`. verified(cmd): v1.1.0 package and lockfile, Phase 1 roadmap checked, npm typecheck and all 151 tests passed with VITEST_MAX_WORKERS=2; npm run bench passed.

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

## Progress log

- 2026-12-07 19:10 UTC, Codex (review: pass): Independent re-review verified plan fidelity, resource-list notification after persistence, stdio coverage, and clean diff hygiene. No blocking findings. [reviewer: /root/reviewer]
- 2026-12-07 19:10 UTC, Codex (handoff): Done: Implemented v1.1 and checked the roadmap. Typecheck, 151 tests with two Vitest workers, benchmarks, and independent review passed.; Next: Run the ADW completion check, then commit and ship from a session with write access to Git metadata.; Open: none; Tree: 8 dirty file(s)
