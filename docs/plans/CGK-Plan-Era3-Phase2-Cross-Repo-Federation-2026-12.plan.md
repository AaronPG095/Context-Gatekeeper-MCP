---
title: Plan - Feature: Era 3 Phase 2 Cross-Repo Workspace Federation (v2.3)
status: planned
agent: Codex
targetVersion: "2.3"
ticket: local://CGK:CGK-Plan-Era3-Phase2-Cross-Repo-Federation-2026-12
devTicketKey: CGK:CGK-Plan-Era3-Phase2-Cross-Repo-Federation-2026-12
---

## Summary
Implement Era 3 Phase 2 (`v2.3`): support `.contextplane/workspace.json` to federate sibling repo DBs, resolve cross-repo package/contract edges, and extend `contextplane impact` across federated repos while keeping `tools/list` under `900` `o200k_base` tokens.

## Acceptance criteria
- [ ] `.contextplane/workspace.json` config loader & validator implemented (`src/store/federation.ts` or equivalent) to register sibling repo roots/packages.
- [ ] Cross-repo package/import resolution and federated 2-hop `impact` analysis implemented (`contextplane impact` & `SymbolStore`).
- [ ] `tools/list` remains under `900` `o200k_base` tokens.
- [ ] Unit/integration tests cover `.contextplane/workspace.json` loading, cross-repo caller resolution, and federated `impact` output.
- [ ] `package.json` (and `package-lock.json`) bumped to `2.3.0`, `docs/ROADMAP.md` Era 3 Phase 2 checked off, and `npm run typecheck && npm test` pass.

## Steps
- [ ] Implement `.contextplane/workspace.json` loader and federated workspace registry.
- [ ] Implement cross-repo package/import edge resolution and extend `impact` across federated repos.
- [ ] Add unit/integration tests for federated workspace config and cross-repo blast-radius impact.
- [ ] Bump `package.json` / `package-lock.json` to `2.3.0`, check off Era 3 Phase 2 in `docs/ROADMAP.md`, and run `npm run typecheck && npm test`.

## Risks
- Sibling repo DBs may be missing or stale; federation must degrade gracefully without failing single-repo queries.

## Out of scope
- Era 3 Phase 3+ features (temporal Git/ADR memory, `edit_symbols`, live `TokenHUD` bridge).

## Context
- `src/store/symbols.ts`
- `src/cli.ts`
- `src/workspace-session.ts`
- `docs/ROADMAP.md`

## Notes
- Approved by user: "Update the roadmap first. And then loop through Phases zero one and two and three using codex"
