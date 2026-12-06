---
title: Plan - Feature: Fix Node 22.5.0 CI Matrix and Add Cargo Compressor
ticket: local://CGK:CGK-Plan-Fix-Node-22-5-0-CI-Matrix-and-Add-Cargo-Compressor-2026-12
status: shipped
priority: 
state: 
due: 
appetite: 
version: 
impact: 
dependsOn: 
devTicketKey: CGK:CGK-Plan-Fix-Node-22-5-0-CI-Matrix-and-Add-Cargo-Compressor-2026-12
agent: Codex
branch: feat/p2-pr1-ci-matrix-cargo-compressor
worktree: Context-Gatekeeper-MCP
startedAt: 2026-12-06
reviewedBy: Gemini
reviewVerdict: pass
reviewSession: 8476058d-a82c-4178-8d6c-10e82beb0b48
baseBranch: main
reviewFingerprint: f02157ea0f576023edfb874d26eb95d906233730b56d2399c69f31f55c40a56f
pr: https://github.com/AaronPG095/Context-Gatekeeper-MCP/pull/34
---
# Fix Node 22.5.0 CI Matrix and Add Cargo Compressor

## Summary

Fix the Node `22.5.0` CI failure (`vitest@5.1.2` / `@rolldown/binding-wasm32-wasi`) by running `typecheck`, `build`, and `smoke-tarball` on `22.5.0` while running `npm test` on `node 22`, and add a dedicated `cargo` compressor (`src/compress/rules/cargo.ts`) wired into `selectRule()` and `test/compress.test.ts`.

## Context

CI run `47696963719` failed on `windows-latest` and `ubuntu-latest` (`22.5.0`) during `npm test` because `vitest@5.1.2` / `rolldown` requires `@rolldown/binding-wasm32-wasi`. Meanwhile, Rust WASM indexing was added in `v0.8.0`, but `cargo test`/`build`/`check`/`clippy` still fall back to `generic`.

## Open questions

None

## Acceptance criteria

- [x] AC1: `.github/workflows/ci.yml` runs `typecheck`, `build`, and `node scripts/smoke-tarball.mjs` on `22.5.0` and full `npm test` + `npm run bench` + `smoke-tarball` on `node 22` (Linux + Windows). verified(inspect): Inspected both node conditions and unconditional typecheck, build, and smoke commands in the OS matrix
- [x] AC2: `src/compress/rules/cargo.ts` compresses `cargo test`, `cargo build`, `cargo check`, and `cargo clippy` output, stripping `Compiling`/`Downloading`/`Fresh` noise while preserving `error[...]` / `warning:` / `FAILED` / `test result:` diagnostics. verified: src/compress/rules/cargo.ts strips Compiling/Downloading/Fresh/Finished noise while preserving diagnostics
- [x] AC3: `src/compress/registry.ts` routes `cargo` commands to `compressCargo`, and `test/compress.test.ts` verifies both passing and failing `cargo` outputs. verified: src/compress/registry.ts routes cargo commands and 28/28 compress tests pass

## Steps

- [x] Update `.github/workflows/ci.yml` so `22.5.0` runs `typecheck`, `build`, and `smoke-tarball` while `node 22` runs the full suite (AC1)
- [x] Create `src/compress/rules/cargo.ts` and wire `cargo` into `src/compress/registry.ts` (AC2, AC3)
- [x] Add `cargo` unit tests in `test/compress.test.ts` and verify `npm run typecheck` and `npm test` (AC3)

## Risks

`cargo` outputs vary between `cargo test` and `cargo clippy`; mitigated by keeping `error[`/`warning:`/`test result:`/`FAILED` lines intact and falling back cleanly when no structured lines match.

## Out of scope

Expanding `benchmarks/fixtures.ts` (covered in Phase 2 PR 2) or `src/hook.ts` (covered in Phase 2 PR 4).

## Notes

Aaron approved Phase 2 on 2026-12-06: "Continue. Slash implement approved"

## Progress log

<!-- One line per session/review, added with `ticket.mjs log` or `ticket.mjs review` -->
- 2026-12-06 22:13 UTC, Gemini (review: pass): CI matrix fix (22.5.0 typecheck/build; 22 test/bench/smoke-tarball) and cargo compressor verified (84/84 tests pass). [reviewer: 8476058d-a82c-4178-8d6c-10e82beb0b48]
