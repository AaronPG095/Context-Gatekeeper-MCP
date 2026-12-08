---
title: Plan - Feature: Declarative Extensible Compressor Rules & JSON Folding (v1.6)
status: shipped
agent: Codex
targetVersion: "1.6"
ticket: local://CGK:CGK-Plan-Declarative-Rules-JSON-Folding-2026-12
devTicketKey: CGK:CGK-Plan-Declarative-Rules-JSON-Folding-2026-12
branch: feat/v1.6-declarative-rules-json-folding
worktree: Context-Gatekeeper-MCP
startedAt: 2026-12-08
reviewedBy: Codex
reviewVerdict: pass
reviewSession: codex-v1.6-reviewer
reviewProvenance: session-id
baseBranch: main
reviewFingerprint: a7c2dbb7611ae9d5b68a7f7f3e84522451e884101f3b16040033d35ba600190b
pr: https://github.com/AaronPG095/ContextPlane/pull/50
---

## Summary
Implement Phase 6 (`v1.6`) of the ContextPlane Next-Era Roadmap: support declarative `.contextplane/rules.json` compressor rules, built-in JSON/NDJSON structural folding, and a `contextplane rule test` CLI subcommand.

## Acceptance criteria
- [x] `.contextplane/rules.json` schema & loader implemented in `src/compress/` with safe validation and fallback. verified(cmd): npm run build and npm run typecheck && npx vitest run --maxWorkers=2 passed (190 tests), including project-rule fallback, JSON/NDJSON folding, CLI previews and MCP version 1.6.0; manifests and roadmap updated.
- [x] Built-in JSON/NDJSON structural folding compressor rule implemented and registered. verified(cmd): npm run build and npm run typecheck && npx vitest run --maxWorkers=2 passed (190 tests), including project-rule fallback, JSON/NDJSON folding, CLI previews and MCP version 1.6.0; manifests and roadmap updated.
- [x] `contextplane rule test <rule-or-file>` CLI subcommand implemented to validate and test rules against sample input. verified(cmd): npm run build and npm run typecheck && npx vitest run --maxWorkers=2 passed (190 tests), including project-rule fallback, JSON/NDJSON folding, CLI previews and MCP version 1.6.0; manifests and roadmap updated.
- [x] Unit/integration tests cover `.contextplane/rules.json` loading, JSON/NDJSON folding, and `rule test` CLI. verified(cmd): npm run build and npm run typecheck && npx vitest run --maxWorkers=2 passed (190 tests), including project-rule fallback, JSON/NDJSON folding, CLI previews and MCP version 1.6.0; manifests and roadmap updated.
- [x] `package.json` (and `package-lock.json`) bumped to `1.6.0`, `docs/ROADMAP.md` Phase 6 checked off, and `npm run typecheck && npx vitest run --maxWorkers=2` pass. verified(cmd): npm run build and npm run typecheck && npx vitest run --maxWorkers=2 passed (190 tests), including project-rule fallback, JSON/NDJSON folding, CLI previews and MCP version 1.6.0; manifests and roadmap updated.

## Steps
- [x] Implement `.contextplane/rules.json` declarative rule loader & validator in `src/compress/`. verified(cmd): npm run build and npm run typecheck && npx vitest run --maxWorkers=2 passed (190 tests), including project-rule fallback, JSON/NDJSON folding, CLI previews and MCP version 1.6.0; manifests and roadmap updated.
- [x] Implement built-in JSON/NDJSON structural folding rule and register it in `src/compress/registry.ts`. verified(cmd): npm run build and npm run typecheck && npx vitest run --maxWorkers=2 passed (190 tests), including project-rule fallback, JSON/NDJSON folding, CLI previews and MCP version 1.6.0; manifests and roadmap updated.
- [x] Add `contextplane rule test` CLI subcommand in `src/cli.ts`. verified(cmd): npm run build and npm run typecheck && npx vitest run --maxWorkers=2 passed (190 tests), including project-rule fallback, JSON/NDJSON folding, CLI previews and MCP version 1.6.0; manifests and roadmap updated.
- [x] Add unit/integration tests for declarative rules, JSON/NDJSON folding, and `rule test`. verified(cmd): npm run build and npm run typecheck && npx vitest run --maxWorkers=2 passed (190 tests), including project-rule fallback, JSON/NDJSON folding, CLI previews and MCP version 1.6.0; manifests and roadmap updated.
- [x] Bump `package.json` / `package-lock.json` to `1.6.0`, check off Phase 6 in `docs/ROADMAP.md`, and run `npm run typecheck && npx vitest run --maxWorkers=2`. verified(cmd): npm run build and npm run typecheck && npx vitest run --maxWorkers=2 passed (190 tests), including project-rule fallback, JSON/NDJSON folding, CLI previews and MCP version 1.6.0; manifests and roadmap updated.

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

## Progress log

- 2026-12-08 11:46 UTC, Codex (review: pass): Independent review passed: typecheck, 192/192 tests, declarative rules, JSON/NDJSON folding, and rule test CLI verified. [reviewer: codex-v1.6-reviewer]
