---
title: Plan - Feature: Gate npm Publish on Installed Tarball and MCP Stdio Benchmark
ticket: local://CGK:CGK-Plan-Gate-npm-Publish-on-Installed-Tarball-and-MCP-Stdio-Benchmark-2026-12
status: shipped
priority: 
state: 
due: 
appetite: 
version: 
impact: 
dependsOn: 
blueprint: docs/architecture/CGK-Blueprint-Recursive-Improve-Phase-2026-12.md
devTicketKey: CGK:CGK-Plan-Gate-npm-Publish-on-Installed-Tarball-and-MCP-Stdio-Benchmark-2026-12
agent: Codex
branch: feat/pr4-tarball-smoke-stdio-bench
worktree: Context-Gatekeeper-MCP
startedAt: 2026-12-06
reviewedBy: Gemini
reviewVerdict: pass
reviewSession: c76f0984-c8d4-4b84-8f28-9e90280b64db
baseBranch: main
reviewFingerprint: cf4b96d769a2d02238c3a7c61de72374dd85d9334bd33b9dc2737c1b9b45aa9b
pr: https://github.com/AaronPG095/Context-Gatekeeper-MCP/pull/33
---
# Gate npm Publish on Installed Tarball and MCP Stdio Benchmark

## Summary

Add `tsconfig.build.json` (excluding `benchmarks/` from `dist/`), `scripts/smoke-tarball.mjs` (isolated tarball install + CLI exit codes + MCP init/version + WASM indexing + `run_compact` -> `fetch_chunk`), and `benchmarks/stdio-bench.ts` (<900-token schema gate + stdio evidence/token gates) to `.github/workflows/ci.yml` and `.github/workflows/publish.yml`.

## Context

CI currently tests the checkout on Linux, and `benchmarks/run.ts` calls the registry directly rather than through MCP stdio. Testing the installed tarball catches broken entry points, runtime dependencies, WASM lookup, and response overhead before users hit them via `npx`.

## Open questions

None

## Acceptance criteria

- [x] AC1: `tsconfig.build.json` excludes `benchmarks/` from `dist/` and `npm pack` produces a clean tarball with no benchmark build output. verified: tsconfig.build.json excludes benchmarks/ from dist/; npm run build and npm pack verified clean
- [x] AC2: `scripts/smoke-tarball.mjs` installs the packed tarball into an isolated temp directory and verifies CLI exit codes, MCP initialization & version, WASM indexing, and `run_compact` -> `fetch_chunk` recovery. verified: node scripts/smoke-tarball.mjs passed for context-gatekeeper-mcp@1.0.0
- [x] AC3: `benchmarks/stdio-bench.ts` enforces the <900-token `tools/list` schema gate and MCP stdio evidence/token gates; `.github/workflows/ci.yml` and `.github/workflows/publish.yml` run both gates (and `publish.yml` publishes the verified tarball). verified: benchmarks/stdio-bench.ts (685-token schema, 85.2-87.8% stdio reduction) and ci.yml/publish.yml verified

## Steps

- [x] Add `tsconfig.build.json` and update `package.json` `build` / `prepublishOnly` scripts (AC1)
- [x] Create `scripts/smoke-tarball.mjs` and `benchmarks/stdio-bench.ts`, and wire into `benchmarks/run.ts` (AC2, AC3)
- [x] Update `.github/workflows/ci.yml` (Linux + Windows, Node `22.5.0` & `22`), `.github/workflows/publish.yml`, `README.md`, and `docs/ROADMAP.md` (AC1, AC2, AC3)

## Risks

Running `npm test` or `benchmarks/run.ts` after `build` changes could fail if `tsconfig.build.json` omits files needed by `tsx` or `vitest`; mitigated by keeping `tsconfig.json` for `typecheck` and testing both `npm test`, `npm run bench`, and `node scripts/smoke-tarball.mjs`.

## Out of scope

Running `npm publish` without user npm authentication.

## Notes

Aaron approved the 4-PR phase on 2026-12-06: "Approved implement all."

## Progress log

<!-- One line per session/review, added with `ticket.mjs log` or `ticket.mjs review` -->
- 2026-12-06 20:19 UTC, Gemini (review: pass): Tarball smoke test, stdio benchmark (685-token schema, 85.2-87.8% reduction), Linux+Windows CI matrix, and SHA-256 publish gate verified (79/79 tests pass). [reviewer: c76f0984-c8d4-4b84-8f28-9e90280b64db]
