---
title: Plan - Feature: v1.0 Pre-Publish Security Version Sync and Telemetry Polish
ticket: local://CGK:CGK-Plan-v1-0-Pre-Publish-Security-Version-Sync-and-Telemetry-Polish-2026-12
status: shipped
priority: 
state: 
due: 
appetite: 
version: 
impact: 
dependsOn: 
devTicketKey: CGK:CGK-Plan-v1-0-Pre-Publish-Security-Version-Sync-and-Telemetry-Polish-2026-12
agent: Codex
branch: fix/v1-0-prepublish-polish
worktree: Context-Gatekeeper-MCP
startedAt: 2026-12-06
reviewedBy: Gemini
reviewVerdict: pass
reviewSession: 06e5452d-05c6-4701-b2c4-061742c96f3e
baseBranch: main
reviewFingerprint: 0760d73bfa76a139ed5d17aeea426bdf68c9b4042337efccfda783d5e64d00f6
pr: https://github.com/AaronPG095/Context-Gatekeeper-MCP/pull/29
---
# v1.0 Pre-Publish Security Version Sync and Telemetry Polish

## Summary

Resolve the critical `cross-spawn` npm audit advisory, sync the MCP server version dynamically from `package.json`, unwrap PowerShell/cmd wrappers and env assignments in `selectRule()`, and cap `Inflated Artifacts` in `stats --suggestions` before publishing `v1.0.0`.

## Context

`npm audit` reports 1 critical `cross-spawn` vulnerability; `src/server.ts:149` hardcodes `version: '0.9.0'`; `stats --suggestions` showed `$env:PATH = ...; go test` and `powershell -Command "...; dotnet build"` falling back to `generic`, and `formatStatsSuggestions()` printed ~40 KB of uncapped `Inflated Artifacts`.

## Open questions

None

## Acceptance criteria

- [x] AC1: `npm audit` reports `found 0 vulnerabilities` after `npm audit fix`. verified: npm audit reports found 0 vulnerabilities after npm audit fix
- [x] AC2: `src/server.ts` reads the MCP server version dynamically from `package.json` (`1.0.0`). verified: src/server.ts reads version dynamically from package.json via readPackageVersion()
- [x] AC3: `selectRule()` unwraps `powershell -Command`, `cmd /c`, and leading `$env:`/`set`/`export`/`Stop-Process`/`Start-Sleep` glue so `go` and `dotnet` rules match; `formatStatsSuggestions()` caps `Inflated Artifacts` at 10 items with `(+N more)`. verified: selectRule() unwraps PowerShell/cmd/env glue (21/21 compress tests); formatStatsSuggestions() caps at 10 + (+N more) (7/7 telemetry tests)

## Steps

- [x] Run `npm audit fix` and verify 0 vulnerabilities (AC1)
- [x] Read MCP server version dynamically from `package.json` in `src/server.ts` and cap `Inflated Artifacts` in `src/store/telemetry.ts` + `test/telemetry.test.ts` (AC2, AC3) verified(cmd): Implemented both fixes and added the 12-item formatter unit test; npm run typecheck passed.
- [x] Unwrap PowerShell/cmd wrappers and env assignments in `src/compress/registry.ts` + `test/compress.test.ts` (AC3)

## Risks

`npm audit fix` could alter lockfile dependencies; verified by running full `npm test` and `npm run bench`.

## Out of scope

Running `npm publish` without user npm authentication.

## Notes

Aaron approved the plan on 2026-12-06: "Proceed as you recommend."

## Progress log

<!-- One line per session/review, added with `ticket.mjs log` or `ticket.mjs review` -->
- 2026-12-06 18:44 UTC, Codex (handoff): Done: Implemented package version lookup and the 10-row telemetry display cap, added the 12-row formatter test, and passed npm run typecheck.; Next: Resume the remaining release plan steps and run the test suite when authorized.; Open: none; Tree: 5 dirty file(s)
- 2026-12-06 18:48 UTC, Gemini (review: pass): Audit fix (0 vulnerabilities), dynamic server version, shell unwrapping, and capped suggestions verified; 53/53 tests pass. [reviewer: 06e5452d-05c6-4701-b2c4-061742c96f3e]
