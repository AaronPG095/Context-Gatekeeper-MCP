---
title: Plan - Feature: v1.0 Selective PreToolUse Hook CI Benchmark and npm Release Prep
ticket: local://CGK:CGK-Plan-v1-0-Selective-PreToolUse-Hook-CI-Benchmark-and-npm-Release-Prep-2026-12
status: in-progress
priority: 
state: 
due: 
appetite: 
version: 
impact: 
dependsOn: 
devTicketKey: CGK:CGK-Plan-v1-0-Selective-PreToolUse-Hook-CI-Benchmark-and-npm-Release-Prep-2026-12
agent: Codex
branch: feat/v1-0-hook-ci-release
worktree: Context-Gatekeeper-MCP
startedAt: 2026-12-06
---
# v1.0 Selective PreToolUse Hook CI Benchmark and npm Release Prep

## Summary

Implement Milestone 3 (`v1.0.0`): a selective opt-in `PreToolUse` hook (`context-gatekeeper-mcp hook pre-tool-use`) for standalone summary-sufficient commands, a GitHub Actions CI benchmark check (`.github/workflows/ci.yml`), and `v1.0.0` npm release preparation (`LICENSE`, `package.json`, `publish.yml`, `README.md`, and `docs/ROADMAP.md`).

## Context

`src/cli.ts` dispatches `run`, `fetch`, `stats`, and MCP stdio. `benchmarks/run.ts` enforces >=60% CLI token reduction and >=80% AST nav token reduction. `npm whoami` currently returns `ENEEDAUTH`, so `v1.0.0` release prep and `.github/workflows/publish.yml` are shipped ready for `npm login` / `NPM_TOKEN` publish.

## Open questions

None

## Acceptance criteria

- [x] AC1: `context-gatekeeper-mcp hook pre-tool-use` rewrites only standalone `dotnet`, `vitest`, `tsc`, and `pytest` commands (passing through pipes, chains, redirects, subshells, non-shell tools, and invalid JSON) with unit tests in `test/hook.test.ts` passing. verified: test/hook.test.ts (5/5) and live CLI execFileSync pipe smoke test passed
- [x] AC2: `.github/workflows/ci.yml` runs `npm ci`, `npm run typecheck`, `npm run build`, `npm test`, and `npm run bench` on Node 22 for PRs and pushes to `main`. verified: Added .github/workflows/ci.yml running typecheck, build, test, and bench on Node 22
- [x] AC3: `v1.0.0` npm release prep (`LICENSE`, `package.json` metadata + `1.0.0`, `.github/workflows/publish.yml`, `README.md` `npx` + hook docs, `docs/ROADMAP.md` updates) passes `npm pack --dry-run` and all local checks. verified: Added LICENSE, package.json 1.0.0 metadata, publish.yml, README.md, ROADMAP.md; npm pack --dry-run (103 files) passed

## Steps

- [x] Implement `src/hook.ts`, wire `hook pre-tool-use` in `src/cli.ts`, and add `test/hook.test.ts` (AC1)
- [ ] Add `.github/workflows/ci.yml` benchmark & test CI workflow (AC2)
- [ ] Add `LICENSE`, `.github/workflows/publish.yml`, `package.json` `1.0.0` metadata, `README.md`, and `docs/ROADMAP.md` updates (AC3)

## Risks

Over-broad hook rewriting could break piped/chained shell commands; mitigated by strict standalone allowlist rejecting `&&`, `||`, `;`, `|`, `>`, `<`, `$(`, backticks, `&`, and newlines.

## Out of scope

Auto-installing hooks into local Claude/Cursor configs or running `npm publish` without user npm authentication.

## Notes

Aaron approved the plan on 2026-12-06: "Approved all as recommended."

## Progress log

<!-- One line per session/review, added with `ticket.mjs log` or `ticket.mjs review` -->
