# Architecture — ContextPlane v3.0

This describes the current feature set through v3.0 and the internal boundaries consolidated since v2.1.

## System Overview

```mermaid
flowchart LR
    Agent["Coding Agent\n(Claude Code / Codex / Antigravity / Cursor)"]
    Agent <-->|"MCP stdio (8 tools)"| Server["MCP server"]
    Agent <-->|"Local IPC via relay"| Daemon["Shared daemon"]
    Daemon --> Server
    Server --> Session["Workspace sessions and leases"]
    CLI["CLI"] -->|"run / fetch"| Artifacts["Measured artifact operations"]
    Session -->|"run_compact / fetch_chunk"| Artifacts
    Session --> Indexer["Workspace index and language adapters"]
    CLI -->|"index"| Indexer
    Indexer --> Store["SymbolStore snapshot commit"]
    CLI -->|"stats / ledger"| Query["TelemetryQuery"]
    Artifacts --> DB[("Per-workspace SQLite cache\nWAL + FTS5")]
    Store --> DB
    Query --> DB
```

### Workspace and transport lifecycle

The stdio server and shared daemon use the same MCP handlers. Each protocol session leases the workspaces it accesses. The last lease release drains in-flight requests and stops the secondary workspace’s watcher before closing its database. Artifact listing and resource previews can use short-lived read-only connections to dormant workspaces. The default workspace stays open for the lifetime of the server. With watching enabled, a background worker builds the first snapshot and reconciles filesystem changes.

The CLI also supports a stdio proxy for upstream MCP servers. The proxy uses its own upstream and downstream transports and stores oversized tool results as fetchable artifacts.

### Navigation and enrichment

The indexer prepares file hashes, symbols, and references before committing a workspace snapshot. Language index adapters supply binding extraction and resolution. Go also supplies declaration extraction and a cache key based on the nearest `go.mod` module path. Updates to a module manifest trigger re-evaluation of dependent Go files. Repo-map ranking consumes resolved import edges and symbol reference edges.

`SymbolStore` owns the generation check and atomic commit. SCIP import prepares definitions, references, and relationships for the indexed checkout. The store matches those facts to AST declarations, replaces the prior SCIP overlay, and updates call edges. Passive LSP supplies definition targets for unresolved sites. The store accepts unambiguous targets from the same index generation and checks their indexed file hashes.

Symbol search defaults to SQLite FTS5. With `CONTEXTPLANE_SEMANTIC=1`, path-scoped search combines BM25 and cosine rankings through Reciprocal Rank Fusion. The encoder uses indexed names, signatures, and docstrings and runs locally.

### Transactional symbol edits

Writable MCP sessions expose `edit_symbol` for one declaration and `edit_symbols` for a batch; read-only sessions omit both mutation tools. Each edit supplies a workspace-relative `file`, `symbol`, `expected_hash`, and replacement declaration. The server validates every hash against the indexed declaration before writing and rejects duplicate or overlapping spans. Each touched file is replaced atomically and then refreshed in the index; the whole multi-file batch is not a single atomic filesystem operation. If applying the batch or the optional `verify_command` fails, ContextPlane attempts to roll back its file changes while preserving intervening concurrent edits, then refreshes the touched files in the index. If rollback is incomplete, the error names the affected paths. Rollback does not undo other side effects from the verifier command, which runs from the workspace root. The CLI provides the same batch operation as `contextplane [--root <dir>] [--db <path>] edit-symbols <edits.json> [--verify <command>]`.

### Usage reporting and live budgets

CLI and MCP share command execution, artifact retrieval, and measurement. Events record a session ID, UTF-16 character counts, and artifact attribution where available. `stats` aggregates events across selected caches. `ledger` selects a session and reports totals by tool and compressor rule together with retained artifacts. Both reports estimate tokens as UTF-16 characters divided by four.

The optional `ledger --budget <tokens>` snapshot requires a positive safe-integer limit. It uses the selected session's estimated returned-output total, reports a remaining allowance clamped at zero, and provides advisory states at 80% and 100%. The estimate is based on ContextPlane telemetry (UTF-16 characters divided by four), not the full model prompt or provider-observed context usage. The v1 snapshot also includes a SHA-256 fingerprint of the workspace-root `AGENTS.md` contents (or a fixed sentinel for a missing, non-regular, or symlink path); it does not expose the path, contents, or timestamps. `promptCacheStable` reports whether this fingerprint matches its first snapshot. This is only a signal for that one prompt input. A `false` value means the current fingerprint differs from the first snapshot; `true` means it matches, including if a change was later reverted. A one-shot call has no earlier snapshot to compare, so its stability flag only reflects that initial read. It neither models the provider's cache key nor reports cache hits.

`ledger --budget <tokens> --serve <port>` exposes the versioned snapshot over loopback: `GET /budget` returns JSON, and `GET /events` streams `event: budget` messages whose `data` is that same JSON. SSE clients receive an initial snapshot and updates when ledger data changes. A shared one-second poller exists only while clients are connected; slow clients are disconnected. The service binds to `127.0.0.1`, accepts GET on those routes, rejects requests carrying `Origin`, and sends no CORS headers. The feed contains aggregate token estimates, session ID, and the input fingerprint; it does not transmit source text or workspace paths. The existing one-shot `ledger [--session <id>] [--all] [--json]` behavior remains available when `--budget` is omitted.

---

## Zero-Native Windows Design

- **SQLite FTS5 (`node:sqlite`):** Uses Node 22+'s built-in `DatabaseSync` in `WAL` mode (`synchronous = NORMAL`, `foreign_keys = ON`, `busy_timeout = 5000`). No `node-gyp` or Visual Studio C++ Build Tools required.
- **Tree-sitter (`web-tree-sitter` and `tree-sitter-wasms`):** Loads prebuilt WASM grammars for TypeScript, TSX, JavaScript, C#, Python, Go, and Rust. Lightweight scanners handle Markdown, PowerShell, and XAML. The extractor releases each syntax tree, and the index refresh or watcher releases its parsers.
- **PowerShell-safe Execution:** On Windows, `run_compact` executes commands via `powershell.exe -NoProfile -NonInteractive -Command` with `windowsHide: true`, line-buffered ANSI/CR stripping, and `taskkill /T /F` timeout cleanup.

---

## SQLite Schema (`%LOCALAPPDATA%/context-gatekeeper/<repo-hash>.db`)

SQLite databases are stored in the OS user cache directory (`%LOCALAPPDATA%\context-gatekeeper\<hash>.db` on Windows, `~/.cache/context-gatekeeper/<hash>.db` on POSIX) so target repositories never get untracked files.

`CONTEXTPLANE_CACHE_DIR` overrides the cache location, with `CGK_CACHE_DIR` as a fallback. The default directory retains its original name so existing artifacts and telemetry remain available.

### 1. Scratch Artifact & FTS5 Store
- `artifacts (id, command, cwd, exit_code, duration_ms, raw_bytes, raw_lines, summary_bytes, summary_text, created_at)`
- `artifact_lines (id, artifact_id, line_no, stream, text)`
- `artifact_lines_fts USING fts5(text, artifact_id UNINDEXED, line_no UNINDEXED, tokenize='unicode61 tokenchars ''_.-/''')` — synchronized via `AFTER INSERT` / `AFTER DELETE` triggers; omits `:` from `tokenchars` so colon-suffixed error codes (`TS2345:`, `CS1002:`) match cleanly.

### 2. Incremental AST Symbol & Reference Store
- `files (id, rel_path, lang, sha256, mtime_ms, line_count, indexed_at)`
- `symbols (id, file_id, name, qualified_name, kind, signature, is_exported, start_line, end_line, parent_id)`
- `symbols_fts USING fts5(name, qualified_name, signature)` — synchronized via triggers for fast `repo_map(query)` concept jumps.
- `symbol_refs (id, file_id, symbol_name, line_no, col_no, snippet)`

Incremental indexing reuses AST facts when the file hash, AST version, and any language cache key match. It respects `.gitignore` and default ignores and prunes deleted files inside the snapshot commit. SCIP overlays and LSP targets live alongside AST references, and the effective reference view feeds the derived call graph.

### 3. Telemetry and Session Ledger

`tool_events` stores tool names, targets, timing, baselines, returned characters, and optional session and artifact IDs. The `meta` table associates a cache with its workspace. The ledger joins events to retained artifacts in the selected caches.

---

## Measured Benchmarks (`gpt-tokenizer` `o200k_base`)

### Tool-Schema Overhead
- The serialized `tools/list` response stays below **900 `o200k_base` tokens** across all eight tools.

### Output Compression (`npm run bench`)
| Scenario | Raw Tokens | Compressed Tokens | Reduction | Diagnostics |
| :--- | ---: | ---: | ---: | :---: |
| `dotnet build` (verbose + 2 errors + 20 warnings) | 5,126 | 248 | **95.2%** | PASS |
| `vitest run` (176 passing + 2 failing) | 3,274 | 125 | **96.2%** | PASS |
| `git diff` (lockfile noise + source hunk) | 5,899 | 105 | **98.2%** | PASS |
| **Total** | **14,299** | **478** | **96.7%** | **PASS** |

### AST Navigation (`npm run bench`)
| Scenario | Raw Full-File Tokens | AST Nav Tokens | Reduction | Status |
| :--- | ---: | ---: | ---: | :---: |
| 6-file TS + C# `repo_map` → `symbol_outline` → `read_symbol` | 5,560 | 608 | **89.1%** | PASS |

---

## Cross-Checking with `TokenHUD`

To verify real-world session savings alongside `TokenHUD`:
1. Run a baseline exploration/build/test session without `contextplane` and record `TokenHUD` input/tool-result token totals.
2. Enable `contextplane` in your client's MCP config, repeat the same task using `run_compact` / `fetch_chunk` and `repo_map` → `symbol_outline` → `read_symbol`, and compare `TokenHUD` tool-output + file-read tokens against the `o200k_base` benchmark baseline.

### TokenHUD budget producer contract

Start a local producer with `contextplane ledger --budget 32000 --serve 0`, read its bound URL from stderr, then consume either endpoint:

```text
GET http://127.0.0.1:<port>/budget
GET http://127.0.0.1:<port>/events
```

The JSON response and each SSE `data:` payload use this v1 contract:

```json
{
  "schemaVersion": 1,
  "sessionId": "session-id-or-null",
  "estimatedReturnedTokens": 1200,
  "limit": 32000,
  "remaining": 30800,
  "threshold": null,
  "advisoryAction": "continue",
  "promptCacheFingerprint": "64-character-sha256-hex-digest",
  "promptCacheStable": true
}
```

`threshold` is `null`, `80`, or `100`; `advisoryAction` is `continue`, `approaching_limit`, or `limit_reached`. Consumers should tolerate session IDs becoming `null` when no session has been recorded. Treat all budget and cache fields as estimates and signals for display, not provider usage or cache-hit facts.
