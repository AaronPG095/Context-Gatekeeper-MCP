---
title: Blueprint: Recursive Improve Phase 3 (v1.0.0)
status: active
plannerModel: codex-medium
created: 2026-12-07
---
# Architecture Blueprint: Recursive Improve Phase 3 (`v1.0.0`)

## Goal & Non-Goals

Architectural hardening of Context-Gatekeeper-MCP across four PRs: consistent AST snapshots, TypeScript declaration-level reference resolution, bounded-memory large-command capture, and paginated artifact evidence retrieval.

## PR Slice Breakdown

1. **PR 1 — Consistent AST Snapshots:** Atomic snapshot refreshes, concurrent-refresh protection, targeted refresh on line-shifting edits inside TTL (even with preserved mtime), and stale cursor rejection (`src/ast/workspace-index.ts`, `test/index-consistency.test.ts`).
2. **PR 2 — Resolve TypeScript References to Declarations:** Declaration-identity resolution for TS/TSX `find_references` (with optional declaration `file`) and `read_symbol(include_deps)` (`src/ast/typescript-bindings.ts`, `test/typescript-references.test.ts`).
3. **PR 3 — Bound Memory During Large Command Capture:** Spill large captures to disk, batch FTS5 writes, publish artifact only after ingestion completes, >=40% lower peak Node RSS (`src/compress/capture.ts`, `test/large-output.test.ts`, `benchmarks/capture-bench.ts`).
4. **PR 4 — Budget and Paginate Exact Artifact Evidence:** Shared 12,000-char response budget and MCP `cursor` / CLI `--cursor` pagination across `fetch_chunk` and `run_compact(query)` (`test/artifact-pagination.test.ts`).
