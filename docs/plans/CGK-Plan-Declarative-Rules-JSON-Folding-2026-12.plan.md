---
title: Plan - Feature: Declarative Extensible Compressor Rules & JSON Folding (v1.6)
status: planned
agent: Codex
targetVersion: "1.6"
ticket: local://CGK:CGK-Plan-Declarative-Rules-JSON-Folding-2026-12
devTicketKey: CGK:CGK-Plan-Declarative-Rules-JSON-Folding-2026-12
---

## Summary
Implement Phase 6 (`v1.6`) of the ContextPlane Next-Era Roadmap: support declarative `.contextplane/rules.json` compressor rules, built-in JSON/NDJSON structural folding, and a `contextplane rule test` CLI subcommand.

## Acceptance criteria
- [ ] `.contextplane/rules.json` schema & loader implemented in `src/compress/` with safe validation and fallback.
- [ ] Built-in JSON/NDJSON structural folding compressor rule implemented and registered.
- [ ] `contextplane rule test <rule-or-file>` CLI subcommand implemented to validate and test rules against sample input.
- [ ] Unit/integration tests cover `.contextplane/rules.json` loading, JSON/NDJSON folding, and `rule test` CLI.
- [ ] `package.json` (and `package-lock.json`) bumped to `1.6.0`, `docs/ROADMAP.md` Phase 6 checked off, and `npm run typecheck && npx vitest run --maxWorkers=2` pass.

## Steps
- [ ] Implement `.contextplane/rules.json` declarative rule loader & validator in `src/compress/`.
- [ ] Implement built-in JSON/NDJSON structural folding rule and register it in `src/compress/registry.ts`.
- [ ] Add `contextplane rule test` CLI subcommand in `src/cli.ts`.
- [ ] Add unit/integration tests for declarative rules, JSON/NDJSON folding, and `rule test`.
- [ ] Bump `package.json` / `package-lock.json` to `1.6.0`, check off Phase 6 in `docs/ROADMAP.md`, and run `npm run typecheck && npx vitest run --maxWorkers=2`.

## Risks
- User-supplied regexes in `.contextplane/rules.json` must be validated/bounded to avoid ReDoS or crashes on invalid patterns.

## Out of scope
- Phase 7+ features (`contextplane proxy`, `edit_symbol`, SCIP/LSP, semantic retrieval).

## Context
- `src/compress/registry.ts`
- `src/compress/rules/generic.ts`
- `src/cli.ts`
- `docs/ROADMAP.md`

## Notes
- Approved by user: "Yes, fix this up with codex. And then ADW loop through phase six to ten. Once again using Codex. Make sure that independent reviews are actually independent"
