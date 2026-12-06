---
title: Plan - Feature: v1.0 Pre-Publish Security Version Sync and Telemetry Polish
ticket: local://CGK:CGK-Plan-v1-0-Pre-Publish-Security-Version-Sync-and-Telemetry-Polish-2026-12
status: planned
priority: 
state: 
due: 
appetite: 
version: 
impact: 
dependsOn: 
devTicketKey: CGK:CGK-Plan-v1-0-Pre-Publish-Security-Version-Sync-and-Telemetry-Polish-2026-12
agent: Codex
---
# v1.0 Pre-Publish Security Version Sync and Telemetry Polish

## Summary

Resolve the critical `cross-spawn` npm audit advisory, sync the MCP server version dynamically from `package.json`, unwrap PowerShell/cmd wrappers and env assignments in `selectRule()`, and cap `Inflated Artifacts` in `stats --suggestions` before publishing `v1.0.0`.

## Context

`npm audit` reports 1 critical `cross-spawn` vulnerability; `src/server.ts:149` hardcodes `version: '0.9.0'`; `stats --suggestions` showed `$env:PATH = ...; go test` and `powershell -Command "...; dotnet build"` falling back to `generic`, and `formatStatsSuggestions()` printed ~40 KB of uncapped `Inflated Artifacts`.

## Open questions

None

## Acceptance criteria

- [ ] AC1: `npm audit` reports `found 0 vulnerabilities` after `npm audit fix`.
- [ ] AC2: `src/server.ts` reads the MCP server version dynamically from `package.json` (`1.0.0`).
- [ ] AC3: `selectRule()` unwraps `powershell -Command`, `cmd /c`, and leading `$env:`/`set`/`export`/`Stop-Process`/`Start-Sleep` glue so `go` and `dotnet` rules match; `formatStatsSuggestions()` caps `Inflated Artifacts` at 10 items with `(+N more)`.

## Steps

- [ ] Run `npm audit fix` and verify 0 vulnerabilities (AC1)
- [ ] Read MCP server version dynamically from `package.json` in `src/server.ts` and cap `Inflated Artifacts` in `src/store/telemetry.ts` + `test/telemetry.test.ts` (AC2, AC3)
- [ ] Unwrap PowerShell/cmd wrappers and env assignments in `src/compress/registry.ts` + `test/compress.test.ts` (AC3)

## Risks

`npm audit fix` could alter lockfile dependencies; verified by running full `npm test` and `npm run bench`.

## Out of scope

Running `npm publish` without user npm authentication.

## Notes

Aaron approved the plan on 2026-12-06: "Proceed as you recommend."

## Progress log

<!-- One line per session/review, added with `ticket.mjs log` or `ticket.mjs review` -->
