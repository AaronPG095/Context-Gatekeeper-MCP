---
title: Plan - Feature: Unify Hook Routing CLI Argument Preservation and Compressor Policy
ticket: local://CGK:CGK-Plan-Unify-Hook-Routing-CLI-Argument-Preservation-and-Compressor-Policy-2026-12
status: planned
priority: 
state: 
due: 
appetite: 
version: 
impact: 
dependsOn: 
blueprint: docs/architecture/CGK-Blueprint-Recursive-Improve-Phase-2026-12.md
devTicketKey: CGK:CGK-Plan-Unify-Hook-Routing-CLI-Argument-Preservation-and-Compressor-Policy-2026-12
agent: Codex
---
# Unify Hook Routing CLI Argument Preservation and Compressor Policy

## Summary

Unify command classification between `src/hook.ts` and `src/compress/registry.ts`, preserve exact CLI arguments in `src/cli.ts` instead of rejoining parsed args into shell text, and verify >=25% token reduction on noisy failure/rerun fixtures with full diagnostic recovery.

## Context

`src/hook.ts` and `src/compress/registry.ts` classify commands independently, and `src/cli.ts:123` rejoins `args.join(' ')` into a shell string. Sharing one policy and preserving exact CLI arguments prevents quoting bugs and ensures hook-rewritten commands hit the expected compressor.

## Open questions

None

## Acceptance criteria

- [ ] AC1: `src/hook.ts` and `src/compress/registry.ts` share a unified command-classification policy (no disagreement on standalone `dotnet`, `vitest`, `tsc`, `pytest` or wrapper/chain rejection).
- [ ] AC2: `src/cli.ts` preserves exact CLI arguments (including quoted/spaced args) when executing `run`.
- [ ] AC3: Shared noisy failure and rerun fixtures return >=25% fewer tokens than baseline, retain required diagnostics inline, and recover omitted evidence via `fetch_chunk` without rerunning.

## Steps

- [ ] Unify command-classification policy between `src/hook.ts` and `src/compress/registry.ts` (AC1)
- [ ] Preserve exact CLI arguments in `src/cli.ts` `run` subcommand (AC2)
- [ ] Add unit & integration tests in `test/hook.test.ts` and `test/compress.test.ts` verifying >=25% token reduction, diagnostic retention, and recovery (AC3)

## Risks

Changing CLI argument handling could break existing `run "cmd arg"` single-string invocations; mitigated by supporting both single-string shell commands and multi-arg invocations cleanly.

## Out of scope

Changing `repo_map`, `read_symbol`, or telemetry schemas (covered in PRs 2–3).

## Notes

Aaron approved the 4-PR phase on 2026-12-06: "Approved implement all."

## Progress log

<!-- One line per session/review, added with `ticket.mjs log` or `ticket.mjs review` -->
