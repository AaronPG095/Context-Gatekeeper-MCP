---
title: Plan - Feature: v0.7 Real-Workload Compressors and Git Diff Char Cap
ticket: local://CGK:CGK-Plan-v0-7-Real-Workload-Compressors-and-Git-Diff-Char-Cap-2026-12
status: shipped
priority: 
state: 
due: 
appetite: M
version: 
impact: 
dependsOn: 
devTicketKey: CGK:CGK-Plan-v0-7-Real-Workload-Compressors-and-Git-Diff-Char-Cap-2026-12
agent: Gemini
branch: feat/v0-7-real-workload-compressors
worktree: Context-Gatekeeper-MCP
startedAt: 2026-12-03
reviewedBy: Gemini
reviewVerdict: pass
reviewSession: 3b79178a-b6ad-4623-af50-ddac00e59b2f
baseBranch: main
reviewFingerprint: 17b20028bcc5807b7603122e073cd3f449170155a6e581b0db29b954fa346ef7
pr: https://github.com/AaronPG095/Context-Gatekeeper-MCP/pull/22
---
# v0.7 Real-Workload Compressors and Git Diff Char Cap

## Summary

Ship `v0.7.0` targeting the top real-workload token leaks observed in local cache DBs: dedicated `node --test` (TAP) and `go test`/`go vet`/`go build` compressors, a `2,400`-char inline budget + `200`-char line cap on `git diff`, and GitHub Actions `job\tstep\tISO-timestamp` prefix stripping in `generic`.

## Context

- Live cache DB inspection showed `node --test scripts/ticket.test.mjs` (`23,138` bytes) and `go vet ./...; go test -v ./...` (`14,289` bytes) falling through to `generic`, `git diff` emitting `6,407–9,591` bytes, and `gh run view --log` (`19,701` bytes) carrying repetitive ISO timestamp prefixes.

## Open questions

None

## Acceptance criteria

- [x] AC1: `src/compress/rules/node-test.ts` (`'node-test'`) folds passing TAP subtests/YAML metadata while preserving `not ok` failures, diagnostic lines, and `# tests`/`# pass`/`# fail` totals; matched by `selectRule()` on `node ... --test`. verified: Implemented src/compress/rules/node-test.ts and verified in test/compress.test.ts
- [x] AC2: `src/compress/rules/go.ts` (`'go'`) folds `=== RUN`/`=== PAUSE`/`=== CONT`/`--- PASS:` lines while preserving `--- FAIL:`, compiler/vet diagnostics, panics, and `ok`/`FAIL` package summaries; matched by `selectRule()` on `go test|vet|build`. verified: Implemented src/compress/rules/go.ts and verified in test/compress.test.ts
- [x] AC3: `src/compress/rules/git.ts` enforces `MAX_TOTAL_INLINE_DIFF_CHARS = 2_400` and `MAX_INLINE_LINE_CHARS = 200` on inline diff hunks (preserving `L<start>-L<end>` pointers and existing benchmark pass), and `src/compress/rules/generic.ts` strips repetitive GitHub Actions `job\tstep\tISO-timestamp ` prefixes when present. verified: Verified 2400-char git diff cap, 200-char line cap, and GH Actions prefix stripping in test/compress.test.ts
- [x] AC4: `RULE_HEADER_RE` in `src/tools/run-compact.ts` includes `node-test|go`, `package.json`/`src/server.ts`/`docs/ROADMAP.md` are updated to `0.7.0`, tests in `test/compress.test.ts` cover AC1–AC3, and `typecheck`, `build`, `npm test`, and `npm run bench` all pass. verified: npm run typecheck, npm run build, npm test (7/7 files, 31/31 tests), and npm run bench (96.7% / 89.1%) all passed

## Steps

- [x] Add `src/compress/rules/node-test.ts` and `src/compress/rules/go.ts` and wire them into `src/compress/registry.ts` and `src/tools/run-compact.ts`. (AC1, AC2, AC4) verified: Added node-test.ts, go.ts, wired registry.ts and RULE_HEADER_RE in run-compact.ts
- [x] Add `MAX_TOTAL_INLINE_DIFF_CHARS = 2_400` / `MAX_INLINE_LINE_CHARS = 200` to `src/compress/rules/git.ts` and `GH_ACTIONS_PREFIX_RE` stripping to `src/compress/rules/generic.ts`. (AC3) verified: Updated git.ts and generic.ts
- [x] Update `package.json`, `src/server.ts`, and `docs/ROADMAP.md` for `v0.7.0`. (AC4) verified: Updated package.json, src/server.ts, and docs/ROADMAP.md to 0.7.0
- [x] Add tests in `test/compress.test.ts`; run `typecheck`, `build`, `npm test`, `npm run bench`, `adw pack`, independent review, and ship `v0.7.0`. (AC1, AC2, AC3, AC4) verified: Added tests in test/compress.test.ts; 31/31 tests and bench passed

## Risks

`node-test` or `go` regexes in `selectRule()` could conflict with existing `vitest`/`tsc` rules; mitigated by matching `node ... --test` and `go (test|vet|build)` specifically and running all 30 existing tests.

## Out of scope

Codex Blueprint Slice 3 paired trials (tracked separately for Codex/Antigravity evaluation on `v0.7.0`).

## Notes

User approved ("Agreed.").

## Progress log

<!-- One line per session/review, added with `ticket.mjs log` or `ticket.mjs review` -->
- 2026-12-03 08:37 UTC, Gemini (review: pass): v0.7.0 AC1-AC4 verified: node-test/go rules, git diff 2400-char/200-char caps, GH Actions prefix stripping, 31/31 tests and bench pass. [reviewer: 3b79178a-b6ad-4623-af50-ddac00e59b2f]
