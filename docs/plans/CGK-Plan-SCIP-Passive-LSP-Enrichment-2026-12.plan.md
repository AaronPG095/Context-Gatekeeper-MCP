---
title: Plan - Feature: Optional Compiler-Grade Enrichment (SCIP & Passive LSP) (v1.9)
status: planned
agent: Codex
targetVersion: "1.9"
ticket: local://CGK:CGK-Plan-SCIP-Passive-LSP-Enrichment-2026-12
devTicketKey: CGK:CGK-Plan-SCIP-Passive-LSP-Enrichment-2026-12
---

## Summary
Implement Phase 9 (`v1.9`) of the ContextPlane Next-Era Roadmap: add `contextplane index --scip <file>` to import SCIP index data into `SymbolStore` (`symbol_refs` / `symbol_calls`), and opt-in passive `--lsp` fallback for dynamic/ambiguous targets.

## Acceptance criteria
- [ ] `contextplane index --scip <path>` CLI command imports SCIP index symbols/occurrences/relationships into SQLite (`SymbolStore`) with deterministic results.
- [ ] Opt-in passive `--lsp` fallback (`src/ast/lsp-enrichment.ts` or equivalent) resolves dynamic/ambiguous targets when enabled without blocking default AST mode.
- [ ] Unit/integration tests cover SCIP import and passive `--lsp` fallback.
- [ ] `package.json` (and `package-lock.json`) bumped to `1.9.0`, `docs/ROADMAP.md` Phase 9 checked off, and `npm run typecheck && npx vitest run --maxWorkers=2` pass.

## Steps
- [ ] Implement SCIP index importer (`src/ast/scip-import.ts`) and wire `contextplane index --scip <path>` in `src/cli.ts`.
- [ ] Implement opt-in passive `--lsp` fallback (`src/ast/lsp-enrichment.ts`) for dynamic/ambiguous targets.
- [ ] Add unit/integration tests for SCIP import and passive `--lsp` fallback.
- [ ] Bump `package.json` / `package-lock.json` to `1.9.0`, check off Phase 9 in `docs/ROADMAP.md`, and run `npm run typecheck && npx vitest run --maxWorkers=2`.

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
