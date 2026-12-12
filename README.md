# ContextPlane

A local-first **MCP server + CLI proxy** for coding agents (**Claude Code**, **OpenAI Codex**, **Google Antigravity / Gemini**, and **Cursor**) that cuts token burn by **89–97%** on verbose tool outputs and multi-file code exploration—without sacrificing accuracy.

- **Zero native build dependencies on Windows:** Use the latest Node.js 22 release with built-in SQLite FTS5 support. Source indexing uses `web-tree-sitter` (WASM).
- **v3.0.0:** Live session context budgets and a loopback JSON/SSE feed for TokenHUD, with a prompt-cache input stability signal.
- The eight-tool `tools/list` payload stays under **900 `o200k_base` tokens**.

---

## MCP tools

| Tool | Purpose | Key Inputs |
| :--- | :--- | :--- |
| `run_compact` | Execute command, strip ANSI/noise, index raw output in SQLite FTS5, return compact summary (or delta on repeat runs, optionally with inline `query` matches) + `artifact_id` | `command`, `cwd?`, `timeout_ms?`, `delta?`, `query?` |
| `fetch_chunk` | Retrieve exact output from an artifact by FTS5 query, inclusive line range, or the first 50 lines | `artifact_id`, `query?`, `line_range?`, `context_lines?`, `max_lines?`, `cursor?` |
| `repo_map` | Compact overview of indexed files and exported symbols ranked with Personalized PageRank, or FTS5 symbol search via `query` | `path?`, `depth?`, `limit?`, `query?`, `root?`, `focus_files?` |
| `symbol_outline` | Symbols, signatures, and line ranges in source order. Defaults to 80 symbols and supports case-insensitive substring filtering. | `file`, `root?`, `limit?`, `query?` |
| `read_symbol` | Source lines and SHA-256 hashes for one or more symbols, optionally with 1-hop callee signatures | `file`, `symbol?`, `symbols?`, `include_deps?`, `cursor?`, `root?` |
| `edit_symbol` | Atomically replace one AST declaration and refresh its file in the index | `file`, `symbol`, `expected_hash`, `replacement`, `root?` |
| `edit_symbols` | Validate and apply multiple hash-verified declaration edits with per-file atomic replacement; optionally verify and attempt rollback on failure | `edits`, `verify_command?`, `root?` |
| `find_references` | Indexed call sites and type references | `symbol`, `file?`, `limit?`, `root?` |

Pass the repository-relative declaration `file` for static matches in TypeScript/TSX, Python, Go, Rust, and C#. Scoped resolution follows static imports and aliases and skips ambiguous targets. Omitting `file` or selecting a language without scoped resolution uses name-only matching. TypeScript and TSX also follow relative re-exports and use the same resolved declarations for `read_symbol(include_deps: true)`.

`repo_map` and `read_symbol` return up to 12,000 characters, including omission and continuation notices. For a continued symbol read, repeat the same arguments with the returned `cursor`. If the source changes, start again with a fresh read. A source line larger than one page continues as exact text on the next page.

For `edit_symbol`, copy `hash` from the target symbol's `read_symbol` header into `expected_hash` and pass the new declaration text in `replacement`. The span follows the indexed AST node, so surrounding text such as indentation before a method or an `export` outside a declaration stays in place. Edits require a Tree-sitter AST span. Markdown, PowerShell, and XAML symbols have line-based outlines.

For `edit_symbols`, pass `edits` as an array of `{ file, symbol, expected_hash, replacement }` objects. Each hash must match the current declaration returned by `read_symbol`. Each touched file is replaced atomically, and the index is refreshed for those files. If applying the batch or `verify_command` fails, ContextPlane attempts to roll back its file changes while preserving intervening concurrent edits. If rollback is incomplete, the error lists affected paths. This does not undo other side effects from the verifier command. Writable sessions expose the tool; read-only sessions omit it.

The CLI accepts the same edit objects in a JSON file (`expected_hash` uses snake case):

```powershell
contextplane --root <workspace> edit-symbols edits.json --verify "npm test"
```

The verification command runs from the workspace root with a 120-second default timeout. A nonzero exit or timeout triggers a rollback attempt for files changed by ContextPlane; other command side effects are outside that rollback.

Pass repo-relative paths in `focus_files` to rank a map around the files relevant to your task. When omitted, ranking starts from indexed Git working-tree changes. If none are indexed, it looks at the last 20 commits. If no seeds match indexed files, every indexed file is an equal starting point.

---

## Quickstart

### Zero-Clone (`npx`)
```powershell
npx -y contextplane
```

The installed package provides both `contextplane` and `ctxplane` as CLI commands.

### Local Clone
```powershell
git clone https://github.com/AaronPG095/ContextPlane.git
cd ContextPlane
npm install
npm run build
```

### Package verification

`npm run build` emits runtime code from `src/` into `dist/src/`. `npm run typecheck` also covers benchmarks.

Run `npm run bench` after building to exercise the MCP server over stdio. The gate checks that `tools/list` stays under 900 `o200k_base` tokens, preserves diagnostics and exact evidence, and cuts token counts by at least 60% on the failure fixture and 40% on the noisy query and long-line fixtures, including follow-up requests and responses.
It also checks for at least 40% lower peak Node RSS on a 64 MiB mixed-stream command capture, comparing bounded capture with in-memory buffering in separate processes.

Run `node scripts/smoke-tarball.mjs` after building to pack and install the npm package in a temporary directory. It checks CLI exit codes, the MCP handshake and package version, WASM symbol indexing, and exact output recovery with `fetch_chunk`. Pass an output directory to retain `verified.tgz` and its SHA-256 checksum. The publish workflow checks that checksum and publishes the smoke-tested tarball.

CI checks the build on Linux and Windows with Node 22.5.0 and current Node 22. Tests, benchmarks, and the tarball smoke test use current Node 22 on both platforms because Node 22.5.0 lacks FTS5 and falls below Vitest's supported range.

### Streamable HTTP

Run `contextplane serve --http` for `http://127.0.0.1:3000/mcp`. Use `--port` and `--host` to change the listener. Put workspace options before `--http`, for example `contextplane serve --root ./project --http --port 8080`.

Set `CONTEXTPLANE_HTTP_TOKEN` or pass `--token <value>` (takes precedence) to require `Authorization: Bearer <value>` on every request. Prefer the environment variable to keep secrets out of process listings. Clients can run commands and edit files. Keep the listener on loopback or use authentication and a trusted TLS proxy for remote access. Stop with Ctrl+C.

### Watch mode and shared MCP queries

Use `contextplane --watch --root <workspace>` or set `CONTEXTPLANE_WATCH=1` to update the file-backed AST index as files change. ContextPlane builds the initial snapshot and refreshes changed paths in a background worker.

Start a shared daemon in one terminal and point each agent's MCP stdio command at it.

```sh
contextplane daemon --watch --root <workspace>
contextplane --daemon --root <workspace>
```

`CONTEXTPLANE_DAEMON=1` also enables the stdio relay. Use the same `--root` and, if specified, `--db` on both commands. The daemon keeps one workspace index across clients and serves symbol and artifact queries over an authenticated Windows named pipe or Unix socket. Use the ordinary `contextplane run` command to capture artifacts for the daemon to read. Press Ctrl+C in the daemon terminal to close its connections and release the endpoint.

After a forced termination on POSIX, the socket file can remain. If startup reports `EADDRINUSE`, confirm the previous daemon has exited before removing the socket at the path printed in the error.

### CLI Proxy Mode
```powershell
node --no-warnings dist/src/cli.js run "dotnet build MyApp.sln"
node --no-warnings dist/src/cli.js fetch art_1a2b3c4d --query CS1002 --context 3
```

`fetch_chunk` and `run_compact` with a query cap response text at 12,000 UTF-16 code units, including headers and any cursor. Query results place exact matching lines (marked `*`) before surrounding context (two lines on either side by default). Ranges default to 120 lines per page. `max_lines` (CLI `--max-lines`) sets a per-page line limit within the character budget.

When a response ends with a cursor, call `fetch_chunk` again with the same artifact and selection arguments plus `cursor` (CLI `--cursor`). For a cursor from `run_compact`, pass its artifact ID and query to `fetch_chunk` to continue without rerunning the command. An evicted artifact returns an explicit error.

To reassemble exact evidence, start after the header on MCP fetch pages and after the `[matches …]` line in a `run_compact` response. Strip the continuation footer, including its initial newline, and concatenate the evidence fragments directly. For CLI output, also remove the final newline added by the CLI. An oversized line can span pages and has its numbered prefix only on the first fragment.

### MCP Compression Gateway

```powershell
contextplane proxy -- node ./upstream-server.mjs
contextplane proxy --shrink-schemas -- node ./upstream-server.mjs
```

Configure your MCP client to launch `contextplane` with these arguments to wrap an existing stdio MCP server. Arguments after `--` are passed to the upstream process. Optional global `--root` and `--db` flags go before `proxy`.

Tool results over 12,000 UTF-16 code units are stored as JSON in the local SQLite FTS5 artifact store. The gateway returns a preview and an `artifact://` pointer. Call its `fetch_chunk` tool with the artifact ID to search or page through the result during that session. You can also use `contextplane fetch` with the same database. If the upstream already provides `fetch_chunk`, the gateway lists that tool as `contextplane_upstream_fetch_chunk`.

`--shrink-schemas` shortens tool and schema descriptions while keeping parameter names, required fields, and validation rules.

### Call graph impact

```powershell
contextplane --root . impact src/service.ts Service.update
```

Pass the declaration's repository-relative path and symbol name. Use the qualified name to disambiguate members. The JSON result lists callers with their source locations and shortest distance from the declaration, up to two incoming call hops. It also lists test files reached within those hops, including calls inside file-level test callbacks.

The graph uses statically resolved calls in TypeScript, JavaScript, Python, Go, Rust, and C#. Dynamic dispatch and unresolved calls can leave gaps. Test files are recognized by conventional locations such as `tests/` or `__tests__/` and names such as `*.test.ts`, `*.spec.js`, `test_*.py`, and `*_test.go`.

#### Cross-repo impact

Run `contextplane --root ../app index` in advance for each sibling. In the repository
that owns the declaration, create `.contextplane/workspace.json` with sibling paths
relative to the repository root.

```json
{
  "repos": [
    { "root": ".", "package": "@example/lib", "entry": "src/index.ts" },
    "../app"
  ]
}
```

The current repo is included automatically. Package names default to `package.json`
names. For JS/TS imports, the resolver tries the configured entry or the first
available `source`, `module`, or `main` field, then `src/index` and `index`.
Package subpaths are looked up at the repo root and under `src/`. Use an explicit
entry for packages with custom exports. Duplicate package names are ambiguous.

Run the same `impact` command to see sibling paths such as `../app/src/main.ts`.
The two-hop limit applies across all repos together. Sibling indexes are read
from the default cache without reindexing. Missing or incompatible indexes are
skipped. Rerun `index` in changed siblings to refresh stale results.

### Compiler-backed indexing

```bash
contextplane --root . index --scip ./index.scip
contextplane --root . index --lsp -- /path/to/language-server --stdio
```

`--scip` accepts a SCIP protobuf index or its protobuf JSON representation (`.json`) for the current checkout. Importing again replaces the previous SCIP data in the workspace SQLite index. ContextPlane uses SCIP occurrence targets for references and adds call edges where the AST identifies the occurrence as a call.

`--lsp` starts the explicitly supplied, already installed server via stdio. It queries unresolved AST sites for definitions and records a result when it identifies a single declaration in the workspace index. The session is bounded to five seconds and 256 requests for definitions. The index keeps its AST results if the language server is unavailable or returns ambiguous locations. Run the command again after source changes to refresh the compiler data. Use the same `--root` and `--db` when querying the index.

### Hybrid symbol search

Set `CONTEXTPLANE_SEMANTIC=1` in the stdio server or shared daemon environment to enable hybrid `repo_map` queries. The first query in a path scope caches local embeddings of indexed symbol names, signatures, and docstrings. The encoder splits identifiers and groups common code-search synonyms, so a query such as `delete credentials` can surface `removeCredentials`. The ranking combines cosine similarity and SQLite FTS5 BM25 with Reciprocal Rank Fusion. This lightweight encoder needs no model download, API key, or network access. The default continues to use the existing FTS5 symbol search.

### Session context ledger

`contextplane ledger` shows the latest recorded session for the selected repository as compact Markdown. Use `--session <id>` to select a session, `--all` to include caches from other repositories, or `--json` for the versioned export. Both formats show session, tool, and compressor-rule totals, estimated token savings (UTF-16 characters divided by four), and retained artifacts touched by those tools. Use the export alongside TokenHUD measurements to compare ContextPlane's estimated savings with observed usage.

Each MCP connection gets a session ID. Set `CONTEXTPLANE_SESSION_ID` in a stdio server, CLI `run` or `fetch`, and the ledger reader to correlate multiple processes under a known ID. Shared-daemon connections each get a generated ID. For a known session spanning workspaces, run `contextplane ledger --session <id> --all --json`.

#### Live budget snapshot

Pass a positive safe-integer token limit to compare the selected session's estimated returned tokens with an allowance. Without `--budget`, the existing one-shot Markdown and `--json` ledger output is unchanged.

```powershell
contextplane ledger --budget 32000 --json
contextplane ledger --budget 32000 --serve 0
```

Use `--json` for a versioned JSON budget snapshot with `schemaVersion: 1`: `sessionId`, `estimatedReturnedTokens`, `limit`, `remaining` (never below zero), `threshold` (`null`, `80`, or `100` for the highest crossed percentage), `advisoryAction` (`continue`, `approaching_limit`, or `limit_reached`), `promptCacheFingerprint`, and `promptCacheStable`. Without `--json`, the one-shot budget command prints readable text. `estimatedReturnedTokens` is the current ledger total for returned session output, estimated from telemetry's UTF-16 character counts divided by four; it does not count the full model prompt or report observed context load. Thresholds are advisory: `approaching_limit` starts at 80%, and `limit_reached` starts at 100%.

The cache signal is deliberately narrow: ContextPlane SHA-256 fingerprints the selected workspace's regular `AGENTS.md` contents (or a fixed sentinel for a missing, non-regular, or symlink path) and reports whether that fingerprint matches its first snapshot. It does not expose the path, contents, or timestamps. It is not a provider prompt-cache key and does not measure cache hits. `false` means the current fingerprint differs from the first snapshot; `true` means it matches that snapshot, including if a change was later reverted. A one-shot call has no earlier snapshot to compare, so its stability flag only reflects that initial read.

`--serve <port>` serves the same versioned snapshot at `GET /budget` and as `event: budget` messages at `GET /events`. SSE sends an initial snapshot and later snapshots when ledger data changes. One shared poller checks once per second only while SSE clients are connected; slow clients are disconnected. Use port `0` to choose an available port; the actual loopback URL is printed to stderr. For example, with the server running at the printed port, a TokenHUD producer can read the JSON snapshot with `GET http://127.0.0.1:<port>/budget` or subscribe to `GET http://127.0.0.1:<port>/events`; parse each SSE `data:` value as the same snapshot object. The service binds only to `127.0.0.1`, rejects requests with an `Origin` header, sends no CORS headers, and accepts only GET requests to those two paths. The feed includes aggregate estimates, a session ID, and the workspace-file fingerprint, but not source text or workspace paths. Keep the port local to trusted desktop software.

### Command capture limits

The CLI `run` command and MCP `run_compact` keep up to 1 MiB of normalized output or 8,192 lines in memory, whichever threshold is reached first. Larger captures spill to the OS temporary directory. They return a sampled summary with original line numbers, while `fetch_chunk` can retrieve all stored lines. The artifact becomes available after its lines and search index commit together.

### Project Compressor Rules

Put `.contextplane/rules.json` in the command's working directory (`--root` for CLI runs or `cwd` for MCP `run_compact`). The first matching rule applies to standalone commands. Rule names use lowercase letters, digits and hyphens, and must start with a letter. Applied project rules appear as `custom:<name>` in run results and telemetry.

```json
{
  "rules": [
    { "name": "build-preview", "command": "^internal-build\\b", "strategy": { "type": "head-tail", "head": 4, "tail": 4 } },
    { "name": "deploy-alerts", "command": "^internal-deploy\\b", "strategy": { "type": "error-lines", "pattern": "error" } },
    { "name": "inventory-json", "command": "^internal-inventory\\b", "strategy": { "type": "json" } }
  ]
}
```

- `head-tail` keeps the first and last lines. Each count defaults to 5 and accepts 0–25.
- `error-lines` keeps lines matching `pattern`, with their original line numbers.
- `json` folds repetitive JSON arrays, including a single array field in a JSON object, and NDJSON objects. It keeps the common schema, first and last records, and records with schema differences or recognizable diagnostic fields. JSON arrays fall back if formatting a summary would rewrite a number. The built-in `json` rule also tries this strategy when no command-specific compressor matches.

Patterns are case-insensitive regular expressions limited to 128 characters. They support literals, `^`, `$`, `.`, standard boundary and shorthand escapes such as `\b` and `\s`, and escaped punctuation. One `*`, `+`, or `?` is allowed in a pattern that starts with `^`. Groups, alternation, character classes, and backreferences are rejected. Commands and lines longer than 4,096 characters are outside the corresponding pattern limits.

Missing or invalid configs, including files over 64 KiB or with more than 32 rules, fall back to built-in compression. The same fallback applies when a custom rule cannot shorten the output, the command fails, or stderr is present. Captures that spill to disk use the sampled summary described above. Use `fetch_chunk` to retrieve omitted output.

```bash
contextplane rule test .contextplane/rules.json
contextplane rule test build-preview --input build-output.txt
cat records.ndjson | contextplane rule test json
```

`rule test` validates a named built-in or project rule, or all rules in a JSON file. With sample input, it reports which compressor actually applied and prints the summary. Use `--command "git status --short"` to preview a command-specific variant or check whether a project rule matches a command. Paths are relative to the selected root, and validation errors exit nonzero.

A capture can accept up to **128 MiB of combined stdout and stderr**, **1 MiB per line**, and **1,000,000 lines**. The byte limits apply before ANSI and carriage-return normalization. The total includes newline bytes, and the per-line limit counts bytes between LFs on each stream. Exceeding any limit stops capture, reports an error, and discards the temporary output without publishing a partial artifact.

---

## Drop-In MCP Client Configs (Windows / PowerShell-Safe)

Use `npx -y contextplane` (once published to npm) or replace `<path-to-contextplane>` with your clone path.

### Selective Opt-In `PreToolUse` Hook
This hook auto-routes standalone `dotnet build/test/restore/publish`, `vitest`, `tsc`, `pytest`, `go test/build/vet`, `node --test`, `cargo test/build/check/clippy`, `rg`, and `git grep` commands. It passes through commands with pipes, chains, redirects, subshells, or newlines, as well as commands already wrapped by `contextplane`, `ctxplane`, or the legacy `context-gatekeeper-mcp`.

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash|Shell|RunCommand",
        "hooks": [
          {
            "type": "command",
            "command": "contextplane hook pre-tool-use"
          }
        ]
      }
    ]
  }
}
```

Set `CONTEXTPLANE_HOOK_ALLOWLIST` in the hook's environment to add comma-separated command prefixes, such as `npm test,git status`. If it is unset, the hook reads `CGK_HOOK_ALLOWLIST`. Prefixes are case-insensitive and end at a whitespace boundary or the end of the command. The same standalone and wrapper checks apply to extra prefixes.

Preview the decision and see the compressor rule and rewritten command before enabling a hook. Pass shell expressions as a single quoted argument to preview the original text.

```powershell
contextplane hook test go test ./...
contextplane hook test 'rg pattern | head'
```

### Antigravity / Gemini (`~/.gemini/config/mcp_config.json`)
```json
{
  "mcpServers": {
    "contextplane": {
      "command": "node",
      "args": [
        "--no-warnings",
        "<path-to-contextplane>/dist/src/cli.js"
      ]
    }
  }
}
```

### Claude Code (`~/.claude.json` or `.mcp.json`)
```json
{
  "mcpServers": {
    "contextplane": {
      "command": "node",
      "args": [
        "--no-warnings",
        "<path-to-contextplane>/dist/src/cli.js"
      ]
    }
  }
}
```

### OpenAI Codex (`~/.codex/config.toml`)
```toml
[mcp_servers.contextplane]
command = "node"
args = ["--no-warnings", "<path-to-contextplane>/dist/src/cli.js"]
```

### Cursor (`.cursor/mcp.json`)
```json
{
  "mcpServers": {
    "contextplane": {
      "command": "node",
      "args": [
        "--no-warnings",
        "<path-to-contextplane>/dist/src/cli.js"
      ]
    }
  }
}
```

---

## Measured Token Savings (`gpt-tokenizer` `o200k_base`)

Run `npm run bench` to reproduce synthetic benchmarks, or inspect real-world usage across your repos with:

```powershell
node dist/src/cli.js stats --all --days 7
node dist/src/cli.js stats --suggestions --days 7
node dist/src/cli.js stats --prune
```

Set `CONTEXTPLANE_CACHE_DIR` to override the cache directory. A missing or blank value falls back to `CGK_CACHE_DIR` and then to the existing `context-gatekeeper` folder in your OS user cache.

Telemetry counts characters as UTF-16 code units (JavaScript string length). The raw command baseline counts each stored output line plus one LF. Response counts include the full MCP text payload or CLI stdout, including formatting and any trailing newline. Each `run_compact` artifact contributes its raw baseline once. Every `fetch_chunk` response adds to that artifact's rule total and contributes zero additional baseline. Time filters select events by their own timestamps, so a period can include follow-up costs from runs outside the period.

Stats estimate one token per four characters. Negative net savings show that the responses exceeded the baseline. Legacy events remain in the totals and are identified as `legacy_mixed` because older versions mixed byte and character baselines and clamped them to at least the response length.

`stats --suggestions` scans all cached databases by default. It shows the five generic commands with the most cumulative summary bytes, artifacts whose summaries are larger than their raw output in bytes, and the five tool calls that returned the most characters. Add `--json` for JSON output.

Use `--rule <name>` to filter rule rows, heavy calls, and suggestions by compressor rule. Use `--limit <n>` to cap repository rows and the rows in each suggestion section. Overall totals cover all selected databases and calls in the time window.

| Scenario | Raw Tokens | ContextPlane Tokens | Reduction | Diagnostics |
| :--- | ---: | ---: | ---: | :---: |
| `dotnet build` (verbose + 2 errors + 20 warnings) | 5,126 | 248 | **95.2%** | PASS |
| `vitest run` (176 passing + 2 failing) | 3,274 | 125 | **96.2%** | PASS |
| `git diff` (lockfile noise + source hunk) | 5,899 | 105 | **98.2%** | PASS |
| AST Navigation (6-file TS + C# `repo_map` → `symbol_outline` → `read_symbol`) | 5,560 | 608 | **89.1%** | PASS |

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the full architecture, SQLite schema, and `TokenHUD` cross-check methodology.
