# Roadmap — ContextPlane

Prioritized token-efficiency improvements beyond **v0.1.1**.

---

## Implemented (`v0.2.0` – `v0.9.0`)

- [x] **v0.2.0:** Delta-only re-runs (`run_compact` `delta`), batched `read_symbol` (`symbols[]`), `inbound_refs`-ranked `repo_map` (`limit`), Python & Markdown indexing.
- [x] **v0.3.0 / v0.3.1:** 1-hop dependency context (`include_deps`), `symbols_fts` search (`repo_map(query)`), `tsc` / `eslint` / `biome` / `pytest` compressors, JSON array folding.
- [x] **v0.4.0 / v0.4.1:** 100% local SQLite `tool_events` telemetry across all 6 tools, `stats [--all] [--days <n>] [--json] [--prune]` CLI, and `CGK_CACHE_DIR` test isolation.
- [x] **v0.5.0:** Workspace-attributed `run_compact` & `fetch_chunk` telemetry, `EBUSY`-safe `stats --prune`, zero-bloat short-output pass-through in `generic`, quote- & chain-aware `selectRule()`, `fetch_chunk` `max_lines` safety cap (`120`), and multi-file `git diff` inline budget (`80` lines).
- [x] **v0.6.0:** First-response exact-evidence retrieval (`run_compact` `query`), Windows/Codex `selectRule()` & `compressGit()` matching (`npm.cmd test`, `node .../tsc`, `git --no-pager` / `-C` / `-c`), and zero-inflation guard on clean short `exitCode === 0` outputs.
- [x] **v0.7.0:** Dedicated `node --test` (TAP) and `go test`/`go vet`/`go build` rules, `git diff` `2,400`-char inline budget + `200`-char line cap, and GitHub Actions timestamp-prefix stripping in `generic`.
- [x] **v0.8.0:** Git recency and inbound-reference ranking for truncated `repo_map` results, Go and Rust WASM indexing, lightweight PowerShell and XAML outlines, and docstring search via `repo_map(query)`.
- [x] **v0.9.0:** Dedicated search compression, an 8,000-character non-inflation guard, bounded symbol outlines and line ranges, and `stats --suggestions`.

---

## Remaining Milestones

### Milestone 1 (`v0.7.x` / `v0.9.0`) — Codex Blueprint Slice 3 Re-Measurement
- [x] **Codex Blueprint Slice 3 re-measurement:** Re-ran `v0.9.0` live MCP stdio vs. raw shell across summary-sufficient and `run_compact(..., query)` exact-evidence tasks (92.6%–99.8% token reduction, 0 recovery round-trips; nested Codex CLI trials blocked by sandbox).

### Milestone 3 (`v0.9.0` / `v1.0.0`) — Selective Hooks, Self-Auditing Stats & npm Release
- [x] **Selective opt-in `PreToolUse` hook:** Auto-route *only* proven summary-sufficient commands (`dotnet`, `vitest`, `tsc`, `pytest`), respecting Slice 1's no-go on blind interception (`contextplane hook pre-tool-use`).
- [x] **CI benchmark check:** Guard against token regressions over MCP stdio and verify that the npm tarball works after installation on Linux and Windows.
- [x] **Recursive Improve Phase** ([blueprint](architecture/CGK-Blueprint-Recursive-Improve-Phase-2026-12.md))
  - [x] PR 1 unified hook routing and compressor selection, and preserved CLI arguments.
  - [x] PR 2 bounded repository maps and exact symbol reads.
  - [x] PR 3 recorded net context cost and counted the raw-output baseline once across recovery calls.
  - [x] PR 4 added the installed-tarball and MCP stdio release gates.
- [x] **Rename to ContextPlane (`contextplane`):** Renamed package, CLI (`contextplane` / `ctxplane`), MCP server, hooks, and docs with backward-compatible `CGK_*` env fallbacks.
- [ ] **Public `v1.0.0` npm release:** Publish `contextplane` for zero-clone `npx -y contextplane` usage (`v1.0.0` release prep & `.github/workflows/publish.yml` merged; awaiting `npm login` / `NPM_TOKEN` publish).

### Phase 2 — Follow-up Improvements

- [x] PR 1 fixed the Node 22.5.0 CI matrix and added the Cargo compressor.
- [x] PR 2 expanded CI benchmark coverage to nine of ten compressors.
- [x] PR 3 added worktree-aware stats and the `--rule` and `--limit` filters.
- [x] PR 4 expanded the PreToolUse hook, added `CGK_HOOK_ALLOWLIST`, and added the `hook test` dry run.

### Phase 3 — Consistent Indexing and Exact Artifact Evidence

- [x] PR 1 made AST snapshot refreshes atomic and rejects stale symbol cursors.
- [x] PR 2 resolves TypeScript references to their declarations.
- [x] PR 3 bounds memory during command capture and commits artifacts after ingestion.
- [x] PR 4 budgets and paginates exact artifact evidence across MCP and CLI.

---

## Next-Era Roadmap (`v1.1` → `v2.0`) — Universal Context Plane

See architecture blueprint: [Next-Era Architecture](architecture/CGK-Blueprint-Next-Era-Architecture-v1.1-to-v2.0.md).

- [x] **Phase 1 (`v1.1`) — MCP 2026 Protocol Modernization & UX Polish:** Add `ToolAnnotations` (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`), `notifications/progress` for long runs/indexing, and `artifact://` MCP Resources while keeping `tools/list` `<900` tokens.
- [x] **Phase 2 (`v1.2`) — Event-Driven File Watching & Shared Local Daemon:** Add opt-in debounced `fs.watch` incremental AST updates (`<50ms`) and an optional shared local IPC daemon for multi-agent/swarm concurrency.
- [x] **Phase 3 (`v1.3`) — Personalized PageRank `repo_map` & Task-Focused Ranking:** Upgrade `repo_map` to Personalized PageRank over the file/symbol graph seeded by git changes or `focus_files[]`.
- [x] **Phase 4 (`v1.4`) — Multi-Language Declaration Resolution:** Generalize `typescript-bindings.ts` into a pluggable `BindingResolver` for Python, Go, Rust, and C#.
- [x] **Phase 5 (`v1.5`) — SQLite Call Graph & Blast-Radius Impact Analysis:** Add `symbol_calls` edges and recursive-CTE 2-hop impact + targeted-test mapping.
- [x] **Phase 6 (`v1.6`) — Declarative Extensible Compressor Rules & JSON Folding:** Support `.contextplane/rules.json`, built-in JSON/NDJSON structural folding, and `rule test` CLI.
- [x] **Phase 7 (`v1.7`) — Optional MCP-to-MCP Compression Gateway:** Add `contextplane proxy` to spill oversized upstream MCP payloads into FTS5 + optional `--shrink-schemas`.
- [x] **Phase 8 (`v1.8`) — Hash-Verified AST Symbol Editing (`edit_symbol`):** Add hash-verified symbol replacement primitive with immediate single-file re-indexing.
- [x] **Phase 9 (`v1.9`) — Optional Compiler-Grade Enrichment (SCIP & Passive LSP):** Add `index --scip` import and opt-in passive `--lsp` fallback for dynamic/ambiguous targets.
- [x] **Phase 10 (`v2.0`) — Opt-In Hybrid Semantic Retrieval & Session Context Ledger:** Add optional local symbol embeddings + FTS5 BM25 RRF fusion and `TokenHUD`-ready session ledgers.

---

## Era 3 — Federated, Network-Capable & Temporally-Aware Context Plane (`v2.1` → `v3.0`)

- [x] **Phase 0 (`v2.1`) — Post-`v2.0` Architectural Deepening & Release Hygiene:** Consolidate `LanguageIndexAdapter` (Go first), `Snapshot Commit` seam, `WorkspaceSession` seam, unified `TelemetryQuery`, and shared measured `run`/`fetch`; update `docs/ARCHITECTURE.md` to `v2.0`, fix `package.json` `bin` paths, and configure Windows-safe Vitest concurrency.
- [ ] **Phase 1 (`v2.2`) — Streamable HTTP MCP Transport & Remote Daemon:** Add `contextplane serve --http --port <p> [--token <t>]` single-endpoint `/mcp` Streamable HTTP transport with on-demand SSE streaming and Bearer auth over `WorkspaceSession`.
- [ ] **Phase 2 (`v2.3`) — Cross-Repo Workspace Federation & Polyrepo Blast Radius:** Support `.contextplane/workspace.json` to federate sibling repo DBs, resolve cross-repo package/contract edges, and extend `impact` across federated repos.
- [ ] **Phase 3 (`v2.4`) — Temporal Git & Architectural Memory Layer:** Incrementally index git churn, co-change coupling, and links to `CONTEXT.md` / `docs/adr/` / `docs/lessons.md`, surfacing compact risk/ADR tags in `repo_map` and `read_symbol`.
- [ ] **Phase 4 (`v2.5`) — Transactional Multi-Symbol Refactoring & Edit-Verify Loop:** Add hash-verified batch `edit_symbols` with optional `--verify "<cmd>"` and automatic rollback on failure.
- [ ] **Phase 5 (`v3.0`) — Live Context Budget Controller & TokenHUD Bridge:** Upgrade `contextplane ledger` into a live context budget controller with prompt-cache stability checks and JSON/SSE feed for `TokenHUD`.

---

## Workflow & Prompt-Cache Principles

- **Deterministic Outputs:** Keep `AGENTS.md`, tool schemas (under `900` `o200k_base` tokens), and `repo_map` output strictly deterministic (no volatile timestamps) to maximize LLM prompt-cache hit rates.
- **Compact Plain-Text Tool Formats:** Return terse line-oriented output (`file:L5 | snippet`) rather than indented JSON.
- **Model Tiering & Milestone Compaction:** Isolate noisy audits/reviews in lighter-model subagents and use `ticket.mjs handoff` + `/compact` between milestones.
