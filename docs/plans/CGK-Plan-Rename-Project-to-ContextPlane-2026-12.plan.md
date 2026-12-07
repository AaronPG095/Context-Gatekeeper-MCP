---
title: Plan - Feature: Rename Project to ContextPlane
ticket: local://CGK:CGK-Plan-Rename-Project-to-ContextPlane-2026-12
status: shipped
priority: 
state: 
due: 
appetite: 
version: 
impact: 
dependsOn: 
devTicketKey: CGK:CGK-Plan-Rename-Project-to-ContextPlane-2026-12
agent: Codex
branch: feat/rename-to-contextplane
worktree: Context-Gatekeeper-MCP
startedAt: 2026-12-07
reviewedBy: Gemini
reviewVerdict: pass
reviewSession: f369220a-7d95-4ef9-afd5-0c2c9781df16
baseBranch: main
reviewFingerprint: 0bcb4cfa540bd3401e24985bb08d5d0c9332fecac55d3548cc49ee769c88b553
pr: https://github.com/AaronPG095/Context-Gatekeeper-MCP/pull/43
---
# Rename Project to ContextPlane

## Summary

Rename the package, CLI, MCP server, hooks, and documentation from `Context-Gatekeeper-MCP` (`context-gatekeeper-mcp`) to `ContextPlane` (`contextplane`, with `ctxplane` bin alias) before publishing `v1.0.0` to npm, while keeping backward-compatible `CGK_*` env var and cache-dir fallbacks.

## Context

`contextplane` and `ctxplane` are available on npmjs.org (`E404`). Renaming before `v1.0.0` publish avoids npm deprecation churn and aligns the brand with the 10-phase Universal Context Plane architecture.

## Open questions

None

## Acceptance criteria

- [x] AC1: `package.json` uses `"name": "contextplane"`, `"bin": { "contextplane": "./dist/src/cli.js", "ctxplane": "./dist/src/cli.js" }`, and updated repo URLs; `src/server.ts`, `src/cli.ts`, `src/hook.ts`, and `src/compress/registry.ts` use `contextplane` while keeping backward-compatible `CGK_CACHE_DIR` / `CGK_HOOK_ALLOWLIST` and legacy `context-gatekeeper-mcp` wrapper detection. verified: package.json, server, CLI, hook, registry, and DB/env fallbacks updated to contextplane/ctxplane with CGK_* compatibility
- [x] AC2: `README.md`, `docs/ARCHITECTURE.md`, `docs/ROADMAP.md` (with the rename checked off and npm release updated to `npx -y contextplane`), and `AGENTS.md` reflect `ContextPlane` (`contextplane`). verified: README.md, docs/ARCHITECTURE.md, docs/ROADMAP.md, and AGENTS.md updated to ContextPlane (contextplane)
- [x] AC3: `npm run typecheck`, `npm run build`, `npm test`, `npm run bench`, and `node scripts/smoke-tarball.mjs` all pass for `contextplane@1.0.0`. verified: typecheck, build, 13/13 test files (151/151 tests), npm run bench, and smoke-tarball.mjs (contextplane@1.0.0) passed

## Steps

- [x] Update package manifest, lockfile, server, CLI, hook, registry, and DB/env fallbacks to `contextplane` / `ctxplane` (AC1)
- [x] Update tests, benchmarks, `README.md`, `docs/ARCHITECTURE.md`, `docs/ROADMAP.md`, and `AGENTS.md` (AC2)
- [x] Verify `npm run typecheck`, `npm run build`, `npm test`, `npm run bench`, and `node scripts/smoke-tarball.mjs` (AC3)

## Risks

Existing local `CGK_CACHE_DIR`, `CGK_HOOK_ALLOWLIST`, or `~/.cache/context-gatekeeper` telemetry DBs could be orphaned if not supported as fallbacks; mitigated by honoring both `CONTEXTPLANE_*` and `CGK_*` env vars and keeping legacy wrapper detection.

## Out of scope

Renaming the GitHub repository itself or editing local user MCP configs outside this workspace (reported as follow-up steps after merge).

## Notes

Aaron approved on 2026-12-07: "Okay, let's rename to contextplane", "Add to roadmap as well and then continue", "Use codex for all."

## Progress log

<!-- One line per session/review, added with `ticket.mjs log` or `ticket.mjs review` -->
- 2026-12-07 15:27 UTC, Gemini (review: pass): Renamed project to ContextPlane (contextplane / ctxplane) with backward-compatible CGK_* env/cache/wrapper fallbacks (151/151 tests, bench, and smoke-tarball passed). [reviewer: f369220a-7d95-4ef9-afd5-0c2c9781df16]
