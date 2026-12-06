---
title: Plan - Feature: PreToolUse Hook Expansion CGK_HOOK_ALLOWLIST and Hook Test CLI
ticket: local://CGK:CGK-Plan-PreToolUse-Hook-Expansion-CGK-HOOK-ALLOWLIST-and-Hook-Test-CLI-2026-12
status: shipped
priority: 
state: 
due: 
appetite: 
version: 
impact: 
dependsOn: 
devTicketKey: CGK:CGK-Plan-PreToolUse-Hook-Expansion-CGK-HOOK-ALLOWLIST-and-Hook-Test-CLI-2026-12
agent: Codex
branch: feat/p2-pr4-hook-expansion-cli
worktree: Context-Gatekeeper-MCP
startedAt: 2026-12-06
reviewedBy: Gemini
reviewVerdict: pass
reviewSession: 3305ff80-8d5d-478b-a668-63f1ce5bffbb
baseBranch: main
reviewFingerprint: 57d051242f86f8b5e23f7db5d3af6c52e7c56795be9235b13c6d8bbccea30e85
pr: https://github.com/AaronPG095/Context-Gatekeeper-MCP/pull/37
---
# PreToolUse Hook Expansion CGK_HOOK_ALLOWLIST and Hook Test CLI

## Summary

Expand `selectHookRule()` / `src/hook.ts` to rewrite standalone `go`, `node --test`, `cargo`, and `rg`/`git grep` commands, add `CGK_HOOK_ALLOWLIST` env-var override, add `context-gatekeeper-mcp hook test "<command>"` dry-run CLI helper, and update `README.md` + `docs/ROADMAP.md`.

## Context

`src/compress/registry.ts` and `src/hook.ts` currently only allowlist `dotnet`, `vitest`, `tsc`, and `pytest` in `PreToolUse` hooks, even though `go`, `node --test`, `cargo`, and `search` (`rg`/`git grep`) now have dedicated bounded compressors. Users also have no dry-run CLI command to test hook matching without piping JSON.

## Open questions

None

## Acceptance criteria

- [x] AC1: `selectHookRule()` in `src/compress/registry.ts` (used by `src/hook.ts`) also matches standalone `go` (`test`/`build`/`vet`), `node --test`, `cargo` (`test`/`build`/`check`/`clippy`), and `rg`/`git grep`, while still rejecting pipes, chains, redirects, subshells, and already-wrapped commands. verified: selectHookRule() matches standalone go, node --test, cargo, rg, and git grep while rejecting pipes/chains/wrappers
- [x] AC2: `CGK_HOOK_ALLOWLIST` (comma-separated extra command prefixes) is honored for standalone commands, and `context-gatekeeper-mcp hook test "<command>"` prints whether the command would be rewritten (with rule/rewritten command) or passed through. verified: CGK_HOOK_ALLOWLIST and hook test <command...> dry-run CLI implemented in src/hook.ts and src/cli.ts
- [x] AC3: `test/hook.test.ts` covers all new rules, `CGK_HOOK_ALLOWLIST`, and `hook test`; `README.md` and `docs/ROADMAP.md` are updated; `npm run typecheck`, `npm test`, and `npm run bench` pass. verified: 55/55 hook tests, README.md, docs/ROADMAP.md, and npm run typecheck pass

## Steps

- [x] Expand `selectHookRule()` in `src/compress/registry.ts` and add `CGK_HOOK_ALLOWLIST` support in `src/hook.ts` (AC1, AC2)
- [x] Add `hook test "<command>"` CLI subcommand in `src/cli.ts` and `src/hook.ts` (AC2)
- [x] Add unit/CLI tests in `test/hook.test.ts`, update `README.md` + `docs/ROADMAP.md`, and verify `npm run typecheck`, `npm test`, and `npm run bench` (AC3)

## Risks

`CGK_HOOK_ALLOWLIST` could be abused if it bypassed shell-syntax guards; mitigated by still enforcing `DISALLOWED_SHELL_SYNTAX_RE` and `WRAPPED_COMMAND_RE` before checking `CGK_HOOK_ALLOWLIST`.

## Out of scope

Auto-installing hooks into local user configs or running `npm publish` without user npm authentication.

## Notes

Aaron approved Phase 2 on 2026-12-06: "Continue. Slash implement approved"

## Progress log

<!-- One line per session/review, added with `ticket.mjs log` or `ticket.mjs review` -->
- 2026-12-06 22:33 UTC, Gemini (review: pass): Expanded PreToolUse hook (go, node --test, cargo, rg/git grep), CGK_HOOK_ALLOWLIST guards, hook test CLI, and ROADMAP/README updates verified (55/55 hook tests pass). [reviewer: 3305ff80-8d5d-478b-a668-63f1ce5bffbb]
