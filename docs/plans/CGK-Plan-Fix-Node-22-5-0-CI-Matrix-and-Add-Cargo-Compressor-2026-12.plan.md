---
title: Plan - Feature: Fix Node 22.5.0 CI Matrix and Add Cargo Compressor
ticket: local://CGK:CGK-Plan-Fix-Node-22-5-0-CI-Matrix-and-Add-Cargo-Compressor-2026-12
status: planned
priority: 
state: 
due: 
appetite: 
version: 
impact: 
dependsOn: 
devTicketKey: CGK:CGK-Plan-Fix-Node-22-5-0-CI-Matrix-and-Add-Cargo-Compressor-2026-12
agent: Codex
---
# Fix Node 22.5.0 CI Matrix and Add Cargo Compressor

## Summary

Fix the Node `22.5.0` CI failure (`vitest@5.1.2` / `@rolldown/binding-wasm32-wasi`) by running `typecheck`, `build`, and `smoke-tarball` on `22.5.0` while running `npm test` on `node 22`, and add a dedicated `cargo` compressor (`src/compress/rules/cargo.ts`) wired into `selectRule()` and `test/compress.test.ts`.

## Context

CI run `47696963719` failed on `windows-latest` and `ubuntu-latest` (`22.5.0`) during `npm test` because `vitest@5.1.2` / `rolldown` requires `@rolldown/binding-wasm32-wasi`. Meanwhile, Rust WASM indexing was added in `v0.8.0`, but `cargo test`/`build`/`check`/`clippy` still fall back to `generic`.

## Open questions

None

## Acceptance criteria

- [ ] AC1: `.github/workflows/ci.yml` runs `typecheck`, `build`, and `node scripts/smoke-tarball.mjs` on `22.5.0` and full `npm test` + `npm run bench` + `smoke-tarball` on `node 22` (Linux + Windows).
- [ ] AC2: `src/compress/rules/cargo.ts` compresses `cargo test`, `cargo build`, `cargo check`, and `cargo clippy` output, stripping `Compiling`/`Downloading`/`Fresh` noise while preserving `error[...]` / `warning:` / `FAILED` / `test result:` diagnostics.
- [ ] AC3: `src/compress/registry.ts` routes `cargo` commands to `compressCargo`, and `test/compress.test.ts` verifies both passing and failing `cargo` outputs.

## Steps

- [ ] Update `.github/workflows/ci.yml` so `22.5.0` runs `typecheck`, `build`, and `smoke-tarball` while `node 22` runs the full suite (AC1)
- [ ] Create `src/compress/rules/cargo.ts` and wire `cargo` into `src/compress/registry.ts` (AC2, AC3)
- [ ] Add `cargo` unit tests in `test/compress.test.ts` and verify `npm run typecheck` and `npm test` (AC3)

## Risks

`cargo` outputs vary between `cargo test` and `cargo clippy`; mitigated by keeping `error[`/`warning:`/`test result:`/`FAILED` lines intact and falling back cleanly when no structured lines match.

## Out of scope

Expanding `benchmarks/fixtures.ts` (covered in Phase 2 PR 2) or `src/hook.ts` (covered in Phase 2 PR 4).

## Notes

Aaron approved Phase 2 on 2026-12-06: "Continue. Slash implement approved"

## Progress log

<!-- One line per session/review, added with `ticket.mjs log` or `ticket.mjs review` -->
