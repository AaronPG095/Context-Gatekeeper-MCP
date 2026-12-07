---
title: Plan - Feature: Multi-Language Declaration Resolution (v1.4)
status: shipped
agent: Codex
targetVersion: "1.4"
ticket: local://CGK:CGK-Plan-Multi-Language-Binding-Resolver-2026-12
devTicketKey: CGK:CGK-Plan-Multi-Language-Binding-Resolver-2026-12
branch: feat/v1.4-multi-language-binding-resolver
worktree: Context-Gatekeeper-MCP
startedAt: 2026-12-07
reviewedBy: Codex
reviewVerdict: pass
reviewSession: codex-v1.4-reviewer
baseBranch: main
reviewFingerprint: 74e92a0aa370299d541d58ac9352050cb0a5a9b5d8e038970f77e620de600d5b
pr: https://github.com/AaronPG095/ContextPlane/pull/47
---

## Summary
Implement Phase 4 (`v1.4`) of the ContextPlane Next-Era Roadmap: generalize `src/ast/typescript-bindings.ts` into a pluggable `BindingResolver` interface supporting Python, Go, Rust, and C# alongside TypeScript/JavaScript for `find_references` and import/declaration resolution.

## Acceptance criteria
- [x] Pluggable `BindingResolver` interface/registry implemented (`src/ast/binding-resolver.ts` or equivalent) with TypeScript/JavaScript adapter preserved. verified(test): 11 focused tests passed for the registry, declaration-scoped queries, language adapters, and TypeScript compatibility.
- [x] Resolvers implemented for Python, Go, Rust, and C# (handling imports, aliases, namespaces/modules, and declaration matching). verified(test): 11 focused tests passed for the registry, declaration-scoped queries, language adapters, and TypeScript compatibility.
- [x] `find_references` and `SymbolStore` use the pluggable `BindingResolver` seamlessly. verified(test): 11 focused tests passed for the registry, declaration-scoped queries, language adapters, and TypeScript compatibility.
- [x] Unit/integration tests cover Python, Go, Rust, and C# declaration/reference resolution. verified(test): 11 focused tests passed for the registry, declaration-scoped queries, language adapters, and TypeScript compatibility.
- [x] `package.json` (and `package-lock.json`) bumped to `1.4.0`, `docs/ROADMAP.md` Phase 4 checked off, and `npm run typecheck && npx vitest run --maxWorkers=2` pass. verified(cmd): Typecheck and 163 tests across 16 files passed on v1.4.0 with Phase 4 checked off.

## Steps
- [x] Design and implement pluggable `BindingResolver` interface and registry, migrating `typescript-bindings.ts` as the TS/JS resolver.
- [x] Implement Python, Go, Rust, and C# binding resolvers.
- [x] Wire `BindingResolver` into `SymbolStore` / `find_references`.
- [x] Add multi-language reference resolution tests (Python, Go, Rust, C#).
- [x] Bump `package.json` / `package-lock.json` to `1.4.0`, check off Phase 4 in `docs/ROADMAP.md`, and run `npm run typecheck && npx vitest run --maxWorkers=2`. verified(cmd): Typecheck and 163 tests across 16 files passed on v1.4.0 with Phase 4 checked off.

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

## Progress log

- 2026-12-07 20:05 UTC, Codex (handoff): Done: Phase 4 implementation and verification complete. Full suite passed 163 tests.; Next: Commit and ship Phase 4 from a writable Git session.; Open: none; Tree: 15 dirty file(s)
- 2026-12-07 20:06 UTC, Codex (review: pass): Independent review passed: typecheck, 163/163 tests, Python/Go/Rust/C# BindingResolver verified. [reviewer: codex-v1.4-reviewer]
