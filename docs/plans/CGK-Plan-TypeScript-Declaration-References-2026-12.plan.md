---
title: Plan - Feature: TypeScript Declaration References
ticket: local://CGK:CGK-Plan-TypeScript-Declaration-References-2026-12
status: planned
priority: 
state: 
due: 
appetite: 
version: 
impact: 
dependsOn: 
blueprint: docs/architecture/CGK-Blueprint-Recursive-Improve-Phase-3-2026-12.md
devTicketKey: CGK:CGK-Plan-TypeScript-Declaration-References-2026-12
agent: Codex
---
# TypeScript Declaration References

## Summary

Add `src/ast/typescript-bindings.ts` to resolve TypeScript/TSX references to declaration identity for `find_references` (with optional declaration `file`) and `read_symbol(include_deps)`, while preserving name-only lookup for other languages and callers without `file`.

## Context

`src/store/symbols.ts:316` currently joins references by bare symbol name, causing false positives across same-name exports, import aliases, and lexical shadowing. Resolving TS/TSX bindings to declaration identity eliminates collisions and reduces navigation tokens.

## Open questions

None

## Acceptance criteria

- [ ] AC1: `find_references` accepts an optional declaration `file` and resolves supported TS/TSX references (same-name exports, import aliases, relative re-exports, lexical shadowing, target renames) with 0 false positives and >=95% recall.
- [ ] AC2: `read_symbol(include_deps)` uses resolved declaration identities for TS/TSX dependencies while preserving name-only lookup for other languages and callers without `file`.
- [ ] AC3: `test/typescript-references.test.ts` and `benchmarks/nav-bench.ts` verify >=30% fewer end-to-end tokens on the collision corpus with 100% required targets recovered, and `npm run typecheck` + `npm test` pass.

## Steps

- [ ] Create `src/ast/typescript-bindings.ts` and integrate declaration-identity resolution into `src/ast/extract.ts`, `src/ast/indexer.ts`, `src/store/db.ts`, and `src/store/symbols.ts` (AC1, AC2)
- [ ] Wire optional declaration `file` into `src/tools/find-references.ts`, `src/server.ts`, and `README.md` (AC1, AC2)
- [ ] Add `test/typescript-references.test.ts` and collision benchmark in `benchmarks/nav-bench.ts` + `benchmarks/run.ts`, and verify `npm run typecheck`, `npm test`, and `npm run bench` (AC3)

## Risks

Dynamic or ambiguous targets must stay unresolved in declaration-scoped results rather than guessing; mitigated by explicit resolution rules and negative test cases.

## Out of scope

Bounded-memory command capture (Phase 3 PR 3) and artifact pagination (Phase 3 PR 4).

## Notes

Aaron approved Phase 3 on 2026-12-07: "Plan approved."

## Progress log

<!-- One line per session/review, added with `ticket.mjs log` or `ticket.mjs review` -->
