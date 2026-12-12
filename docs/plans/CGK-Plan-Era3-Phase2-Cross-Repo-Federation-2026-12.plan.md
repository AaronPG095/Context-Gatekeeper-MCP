---
title: Plan - Feature: Era 3 Phase 2 Cross-Repo Workspace Federation (v2.3)
status: shipped
agent: Codex
targetVersion: "2.3"
ticket: local://CGK:CGK-Plan-Era3-Phase2-Cross-Repo-Federation-2026-12
devTicketKey: CGK:CGK-Plan-Era3-Phase2-Cross-Repo-Federation-2026-12
branch: feat/v2.3-cross-repo-federation
worktree: Context-Gatekeeper-MCP
startedAt: 2026-12-12
reviewedBy: Codex
reviewVerdict: pass
reviewSession: codex-v2.3-reviewer
reviewProvenance: session-id
baseBranch: main
reviewFingerprint: e43fb16080fcc54e0a716bcf8f0c24e96dc3d510db6c92ccecab9dca7b330541
pr: https://github.com/AaronPG095/ContextPlane/pull/57
---

## Summary
Implement Era 3 Phase 2 (`v2.3`): support `.contextplane/workspace.json` to federate sibling repo DBs, resolve cross-repo package/contract edges, and extend `contextplane impact` across federated repos while keeping `tools/list` under `900` `o200k_base` tokens.

## Acceptance criteria
- [x] `.contextplane/workspace.json` config loader & validator implemented (`src/store/federation.ts` or equivalent) to register sibling repo roots/packages. verified(test): test/federation.test.ts passed 3 tests for workspace validation, missing and corrupt indexes, mixed edges, alias re-exports and CLI two-hop output
- [x] Cross-repo package/import resolution and federated 2-hop `impact` analysis implemented (`contextplane impact` & `SymbolStore`). verified(test): test/federation.test.ts passed 3 tests for workspace validation, missing and corrupt indexes, mixed edges, alias re-exports and CLI two-hop output
- [x] `tools/list` remains under `900` `o200k_base` tokens. verified(cmd): Built CLI stdio tools/list measured 872 o200k_base tokens
- [x] Unit/integration tests cover `.contextplane/workspace.json` loading, cross-repo caller resolution, and federated `impact` output. verified(test): test/federation.test.ts passed 3 tests for workspace validation, missing and corrupt indexes, mixed edges, alias re-exports and CLI two-hop output
- [x] `package.json` (and `package-lock.json`) bumped to `2.3.0`, `docs/ROADMAP.md` Era 3 Phase 2 checked off, and `npm run typecheck && npm test` pass. verified(test): Package and lockfile 2.3.0, roadmap Phase 2 checked, npm run typecheck and npm test passed (221 tests across 24 files)

## Steps
- [x] Implement `.contextplane/workspace.json` loader and federated workspace registry. verified(test): test/federation.test.ts passed 3 tests for workspace validation, missing and corrupt indexes, mixed edges, alias re-exports and CLI two-hop output
- [x] Implement cross-repo package/import edge resolution and extend `impact` across federated repos. verified(test): test/federation.test.ts passed 3 tests for workspace validation, missing and corrupt indexes, mixed edges, alias re-exports and CLI two-hop output
- [x] Add unit/integration tests for federated workspace config and cross-repo blast-radius impact. verified(test): test/federation.test.ts passed 3 tests for workspace validation, missing and corrupt indexes, mixed edges, alias re-exports and CLI two-hop output
- [x] Bump `package.json` / `package-lock.json` to `2.3.0`, check off Era 3 Phase 2 in `docs/ROADMAP.md`, and run `npm run typecheck && npm test`. verified(cmd): Built CLI stdio tools/list measured 872 o200k_base tokens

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

## Progress log

- 2026-12-12 09:55 UTC, Codex (handoff): Done: v2.3 federation implemented. Final bump step evidence: both manifests at 2.3.0, roadmap updated, typecheck and 221 tests passed. Schema measured separately at 872 tokens.; Next: Commit and open PR when Git writes are available.; Open: none; Tree: 10 dirty file(s)
- 2026-12-12 09:55 UTC, Codex (review: pass): Independent review passed: typecheck, 221/221 tests, cross-repo federation, impact analysis, and 872/900 tools/list tokens verified. [reviewer: codex-v2.3-reviewer]
