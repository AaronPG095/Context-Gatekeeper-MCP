---
title: Plan - Feature: Rename Project to ContextPlane
ticket: local://CGK:CGK-Plan-Rename-Project-to-ContextPlane-2026-12
status: planned
priority: 
state: 
due: 
appetite: 
version: 
impact: 
dependsOn: 
devTicketKey: CGK:CGK-Plan-Rename-Project-to-ContextPlane-2026-12
agent: Codex
---
# Rename Project to ContextPlane

## Summary

Rename the package, CLI, MCP server, hooks, and documentation from `Context-Gatekeeper-MCP` (`context-gatekeeper-mcp`) to `ContextPlane` (`contextplane`, with `ctxplane` bin alias) before publishing `v1.0.0` to npm, while keeping backward-compatible `CGK_*` env var and cache-dir fallbacks.

## Context

`contextplane` and `ctxplane` are available on npmjs.org (`E404`). Renaming before `v1.0.0` publish avoids npm deprecation churn and aligns the brand with the 10-phase Universal Context Plane architecture.

## Open questions

None

## Acceptance criteria

- [ ] AC1: `package.json` uses `"name": "contextplane"`, `"bin": { "contextplane": "./dist/src/cli.js", "ctxplane": "./dist/src/cli.js" }`, and updated repo URLs; `src/server.ts`, `src/cli.ts`, `src/hook.ts`, and `src/compress/registry.ts` use `contextplane` while keeping backward-compatible `CGK_CACHE_DIR` / `CGK_HOOK_ALLOWLIST` and legacy `context-gatekeeper-mcp` wrapper detection.
- [ ] AC2: `README.md`, `docs/ARCHITECTURE.md`, `docs/ROADMAP.md` (with the rename checked off and npm release updated to `npx -y contextplane`), and `AGENTS.md` reflect `ContextPlane` (`contextplane`).
- [ ] AC3: `npm run typecheck`, `npm run build`, `npm test`, `npm run bench`, and `node scripts/smoke-tarball.mjs` all pass for `contextplane@1.0.0`.

## Steps

- [ ] Update package manifest, lockfile, server, CLI, hook, registry, and DB/env fallbacks to `contextplane` / `ctxplane` (AC1)
- [ ] Update tests, benchmarks, `README.md`, `docs/ARCHITECTURE.md`, `docs/ROADMAP.md`, and `AGENTS.md` (AC2)
- [ ] Verify `npm run typecheck`, `npm run build`, `npm test`, `npm run bench`, and `node scripts/smoke-tarball.mjs` (AC3)

## Risks

Existing local `CGK_CACHE_DIR`, `CGK_HOOK_ALLOWLIST`, or `~/.cache/context-gatekeeper` telemetry DBs could be orphaned if not supported as fallbacks; mitigated by honoring both `CONTEXTPLANE_*` and `CGK_*` env vars and keeping legacy wrapper detection.

## Out of scope

Renaming the GitHub repository itself or editing local user MCP configs outside this workspace (reported as follow-up steps after merge).

## Notes

Aaron approved on 2026-12-07: "Okay, let's rename to contextplane", "Add to roadmap as well and then continue", "Use codex for all."

## Progress log

<!-- One line per session/review, added with `ticket.mjs log` or `ticket.mjs review` -->
