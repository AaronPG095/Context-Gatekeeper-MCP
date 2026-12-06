---
title: Blueprint: Recursive Improve Phase (v1.0.0)
status: active
plannerModel: codex-medium
created: 2026-12-06
---
# Architecture Blueprint: Recursive Improve Phase (`v1.0.0`)

## Goal & Non-Goals

Harden `context-gatekeeper-mcp` before public `v1.0.0` npm publish across four high-impact PRs: unified hook/CLI/compressor policy, deterministic AST navigation budgets, net-cost telemetry attribution, and installed-tarball + MCP stdio CI gates.

## PR Slice Breakdown

1. **PR 1 — Unify Hook Routing, CLI Argument Preservation & Compressor Policy:** Share one command-classification policy between `src/hook.ts` and `src/compress/registry.ts`, preserve exact CLI arguments in `src/cli.ts`, and verify >=25% token reduction on noisy failure/rerun fixtures with full diagnostic recovery.
2. **PR 2 — Budget Repository Maps & Exact Symbol Reads:** Push `path` filtering into both symbol-search SQL branches in `src/store/symbols.ts`, add `src/tools/response-budget.ts` (12,000-char default budget + exact-line continuation rejecting stale revisions) for `repo_map` and `read_symbol`, and verify >=30% token reduction on large-repo navigation.
3. **PR 3 — Make Local Telemetry Show Net Context Cost:** Reconcile CLI and MCP units in `src/store/telemetry.ts`, `src/server.ts`, and `src/cli.ts`, count raw baseline once per command across `fetch_chunk` follow-ups, report signed net savings, and preserve legacy rows.
4. **PR 4 — Gate npm Publish on the Installed Tarball & MCP Stdio Benchmark:** Add `tsconfig.build.json` (excluding `benchmarks/`), `scripts/smoke-tarball.mjs`, and `benchmarks/stdio-bench.ts` (<900-token schema gate + stdio evidence/token gates) in `.github/workflows/ci.yml` and `.github/workflows/publish.yml`.
