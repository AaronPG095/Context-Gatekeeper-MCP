# Roadmap — Context-Gatekeeper-MCP

Prioritized token-efficiency improvements beyond **v0.1.1**.

---

## Shipped (`v0.2.0` – `v0.6.0`)

- **v0.2.0:** Delta-only re-runs (`run_compact` `delta`), batched `read_symbol` (`symbols[]`), `inbound_refs`-ranked `repo_map` (`limit`), Python & Markdown indexing.
- **v0.3.0 / v0.3.1:** 1-hop dependency context (`include_deps`), `symbols_fts` search (`repo_map(query)`), `tsc` / `eslint` / `biome` / `pytest` compressors, JSON array folding.
- **v0.4.0 / v0.4.1:** 100% local SQLite `tool_events` telemetry across all 6 tools, `stats [--all] [--days <n>] [--json] [--prune]` CLI, and `CGK_CACHE_DIR` test isolation.
- **v0.5.0:** Workspace-attributed `run_compact` & `fetch_chunk` telemetry, `EBUSY`-safe `stats --prune`, zero-bloat short-output pass-through in `generic`, quote- & chain-aware `selectRule()`, `fetch_chunk` `max_lines` safety cap (`120`), and multi-file `git diff` inline budget (`80` lines).
- **v0.6.0:** First-response exact-evidence retrieval (`run_compact` `query`), Windows/Codex `selectRule()` & `compressGit()` matching (`npm.cmd test`, `node .../tsc`, `git --no-pager` / `-C` / `-c`), and zero-inflation guard on clean short `exitCode === 0` outputs.

---

## Next 3 Milestones (`v0.7.0` – `v1.0.0`)

### Milestone 1 (`v0.7.0`) — Real-Workload Compressor Polish & Slice 3 Re-Measurement
- **Dedicated `node --test` (TAP) & `go test` / `go vet` rules:** Fold passing subtests/packages while surfacing failures and totals.
- **Tighter `git diff` inline char cap (`2,400` chars) & `gh run view --log` timestamp stripping:** Curb the heaviest real-world calls without losing diagnostics.
- **Codex Blueprint Slice 3 re-measurement:** Re-run paired Codex trials on `v0.6.0`/`v0.7.0` using `run_compact(..., query)` across summary-sufficient and exact-evidence tasks.

### Milestone 2 (`v0.8.0`) — Smarter AST Navigation & Broader Coverage
- **Git-recency + `inbound_refs` ranking in `repo_map`:** Blend `inbound_refs` with `git log -n 20` so actively edited files surface first.
- **Additional zero-native-dep grammars:** PowerShell, Go, and Rust (`tree-sitter-wasms`), plus lightweight XAML element/handler outlining for WinUI repos.
- **Docstring/comment indexing in `symbols_fts`:** Enable intent-based `repo_map(query)` lookups.

### Milestone 3 (`v0.9.0` / `v1.0.0`) — Selective Hooks, Self-Auditing Stats & npm Release
- **Selective opt-in `PreToolUse` hook:** Auto-route *only* proven summary-sufficient commands (`dotnet`, `vitest`, `tsc`, `pytest`), respecting Slice 1's no-go on blind interception.
- **Actionable `stats --suggestions` & CI benchmark check:** Surface top `generic` fallbacks and guard against token regressions.
- **Public `v1.0.0` npm release:** Publish `context-gatekeeper-mcp` for zero-clone `npx -y context-gatekeeper-mcp` usage.

---

## Workflow & Prompt-Cache Principles

- **Deterministic Outputs:** Keep `AGENTS.md`, tool schemas (`546` `o200k_base` tokens), and `repo_map` output strictly deterministic (no volatile timestamps) to maximize LLM prompt-cache hit rates.
- **Compact Plain-Text Tool Formats:** Return terse line-oriented output (`file:L5 | snippet`) rather than indented JSON.
- **Model Tiering & Milestone Compaction:** Isolate noisy audits/reviews in lighter-model subagents and use `ticket.mjs handoff` + `/compact` between milestones.
