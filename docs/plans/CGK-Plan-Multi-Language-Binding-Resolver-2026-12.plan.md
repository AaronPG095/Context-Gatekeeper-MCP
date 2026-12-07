---
title: Plan - Feature: Multi-Language Declaration Resolution (v1.4)
status: planned
agent: Codex
targetVersion: "1.4"
ticket: local://CGK:CGK-Plan-Multi-Language-Binding-Resolver-2026-12
devTicketKey: CGK:CGK-Plan-Multi-Language-Binding-Resolver-2026-12
---

## Summary
Implement Phase 4 (`v1.4`) of the ContextPlane Next-Era Roadmap: generalize `src/ast/typescript-bindings.ts` into a pluggable `BindingResolver` interface supporting Python, Go, Rust, and C# alongside TypeScript/JavaScript for `find_references` and import/declaration resolution.

## Acceptance criteria
- [ ] Pluggable `BindingResolver` interface/registry implemented (`src/ast/binding-resolver.ts` or equivalent) with TypeScript/JavaScript adapter preserved.
- [ ] Resolvers implemented for Python, Go, Rust, and C# (handling imports, aliases, namespaces/modules, and declaration matching).
- [ ] `find_references` and `SymbolStore` use the pluggable `BindingResolver` seamlessly.
- [ ] Unit/integration tests cover Python, Go, Rust, and C# declaration/reference resolution.
- [ ] `package.json` (and `package-lock.json`) bumped to `1.4.0`, `docs/ROADMAP.md` Phase 4 checked off, and `npm run typecheck && npx vitest run --maxWorkers=2` pass.

## Steps
- [ ] Design and implement pluggable `BindingResolver` interface and registry, migrating `typescript-bindings.ts` as the TS/JS resolver.
- [ ] Implement Python, Go, Rust, and C# binding resolvers.
- [ ] Wire `BindingResolver` into `SymbolStore` / `find_references`.
- [ ] Add multi-language reference resolution tests (Python, Go, Rust, C#).
- [ ] Bump `package.json` / `package-lock.json` to `1.4.0`, check off Phase 4 in `docs/ROADMAP.md`, and run `npm run typecheck && npx vitest run --maxWorkers=2`.

## Risks
- Cross-language import/namespace conventions differ (e.g. Python relative imports, Go package paths, Rust `use crate::`, C# `using` namespaces); keep resolvers focused on static declaration/import matching without false positives.

## Out of scope
- Phase 5+ features (SQLite `symbol_calls` call graph & blast-radius impact analysis).

## Context
- `src/ast/typescript-bindings.ts`
- `src/store/symbols.ts`
- `src/tools/find-references.ts`
- `docs/ROADMAP.md`

## Notes
- Approved by user: "Complete publishing and then ADW loop phases one to five of the roadmap. So V 1.1 to V 1.5 using Codex"
