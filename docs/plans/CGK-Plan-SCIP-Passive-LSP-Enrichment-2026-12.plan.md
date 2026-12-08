---
title: Plan - Feature: Optional Compiler-Grade Enrichment (SCIP & Passive LSP) (v1.9)
status: shipped
agent: Codex
targetVersion: "1.9"
ticket: local://CGK:CGK-Plan-SCIP-Passive-LSP-Enrichment-2026-12
devTicketKey: CGK:CGK-Plan-SCIP-Passive-LSP-Enrichment-2026-12
branch: feat/v1.9-scip-passive-lsp
worktree: Context-Gatekeeper-MCP
startedAt: 2026-12-08
reviewedBy: Codex
reviewVerdict: pass
reviewSession: codex-v1.9-reviewer
reviewProvenance: session-id
baseBranch: main
reviewFingerprint: 897de988e09500ec0a528ac81441b0b29c0eceac434e584feeaa2b8b0c2bdb54
pr: https://github.com/AaronPG095/ContextPlane/pull/53
---

## Summary
Implement Phase 9 (`v1.9`) of the ContextPlane Next-Era Roadmap: add `contextplane index --scip <file>` to import SCIP index data into `SymbolStore` (`symbol_refs` / `symbol_calls`), and opt-in passive `--lsp` fallback for dynamic/ambiguous targets.

## Acceptance criteria
- [x] `contextplane index --scip <path>` CLI command imports SCIP index symbols/occurrences/relationships into SQLite (`SymbolStore`) with deterministic results. verified(test): Compiler enrichment fixtures cover SCIP protobuf, JSON, relationship and call lookups, repeat imports, and stdio definition fallback. Release is 1.9.0. npm run typecheck and npx vitest run --maxWorkers=2 passed (203 tests).
- [x] Opt-in passive `--lsp` fallback (`src/ast/lsp-enrichment.ts` or equivalent) resolves dynamic/ambiguous targets when enabled without blocking default AST mode. verified(test): Compiler enrichment fixtures cover SCIP protobuf, JSON, relationship and call lookups, repeat imports, and stdio definition fallback. Release is 1.9.0. npm run typecheck and npx vitest run --maxWorkers=2 passed (203 tests).
- [x] Unit/integration tests cover SCIP import and passive `--lsp` fallback. verified(test): Compiler enrichment fixtures cover SCIP protobuf, JSON, relationship and call lookups, repeat imports, and stdio definition fallback. Release is 1.9.0. npm run typecheck and npx vitest run --maxWorkers=2 passed (203 tests).
- [x] `package.json` (and `package-lock.json`) bumped to `1.9.0`, `docs/ROADMAP.md` Phase 9 checked off, and `npm run typecheck && npx vitest run --maxWorkers=2` pass. verified(test): Compiler enrichment fixtures cover SCIP protobuf, JSON, relationship and call lookups, repeat imports, and stdio definition fallback. Release is 1.9.0. npm run typecheck and npx vitest run --maxWorkers=2 passed (203 tests).

## Steps
- [x] Implement SCIP index importer (`src/ast/scip-import.ts`) and wire `contextplane index --scip <path>` in `src/cli.ts`. verified(test): Compiler enrichment tests passed for protobuf and JSON SCIP import, repeat imports, and mocked stdio definition fallback.
- [x] Implement opt-in passive `--lsp` fallback (`src/ast/lsp-enrichment.ts`) for dynamic/ambiguous targets. verified(test): Compiler enrichment tests passed for protobuf and JSON SCIP import, repeat imports, and mocked stdio definition fallback.
- [x] Add unit/integration tests for SCIP import and passive `--lsp` fallback. verified(test): Compiler enrichment tests passed for protobuf and JSON SCIP import, repeat imports, and mocked stdio definition fallback.
- [x] Bump `package.json` / `package-lock.json` to `1.9.0`, check off Phase 9 in `docs/ROADMAP.md`, and run `npm run typecheck && npx vitest run --maxWorkers=2`. verified(test): Compiler enrichment fixtures cover SCIP protobuf, JSON, relationship and call lookups, repeat imports, and stdio definition fallback. Release is 1.9.0. npm run typecheck and npx vitest run --maxWorkers=2 passed (203 tests).

## Risks
- SCIP protobuf/JSON fixtures and LSP stdio servers must be cleanly mocked/tested without requiring external language servers to be installed in CI.

## Out of scope
- Phase 10 features (hybrid semantic retrieval & session context ledger).

## Context
- `src/cli.ts`
- `src/store/symbols.ts`
- `src/ast/binding-resolver.ts`
- `docs/ROADMAP.md`

## Notes
- Approved by user: "Yes, fix this up with codex. And then ADW loop through phase six to ten. Once again using Codex. Make sure that independent reviews are actually independent"

## Progress log

- 2026-12-08 19:20 UTC, Codex (review: block): Initial independent review reproduced competing SCIP and AST call targets and identified unbounded POSIX shutdown and a JavaScript reference compatibility regression. Fixes and re-review follow.
- 2026-12-08 19:24 UTC, Codex (review: pass): Independent review passed: build, typecheck, 206/206 tests, SCIP import, and passive --lsp fallback verified. [reviewer: codex-v1.9-reviewer]
