# Next-Era Architecture — Context-Gatekeeper-MCP (10-Phase Vision)

> [!NOTE]
> **Thesis:** Through `v1.0.0` (Phases 1–3, PRs #30–#41), `Context-Gatekeeper-MCP` mastered **single-repo CLI output compression** and **Tree-sitter AST navigation** with zero native build dependencies. The next era (`v1.1` → `v2.5`) evolves it into a **Local-First Universal Context Plane**—unifying shell compression, **MCP-to-MCP payload compression**, **graph-ranked code intelligence**, **AST-safe symbol editing**, and **multi-agent shared indexing** while fiercely preserving its `<900`-token default tool budget and KV-cache-safe determinism.

---

## 1. External Research: What Leading Developers & Papers Are Doing (2025–2026)

| Category | Reference Projects & Papers | Core Innovation | Gap / Opportunity for Gatekeeper |
| :--- | :--- | :--- | :--- |
| **CLI Output Proxies** | `rtk-ai/rtk`, `server-commands-rtk`, `@token-disrespector/mcp` | 60–90% shell output compression, disk-backed handles + snippet retrieval | Gatekeeper already leads on Windows zero-native-dep + SQLite FTS5 + delta reruns + 69% RSS disk spill; opportunity is **declarative custom compressor rules** and **MCP progress streaming**. |
| **MCP-to-MCP Compression Proxies** | `atlassian-labs/mcp-compressor`, `ThomasTartrau/mcp-rtk`, `kdpa-llc/mcp-compression-proxy`, `joshrotenberg/mcp-proxy` | Wrap verbose upstream MCP servers (Notion, GitHub, Jira, DOM snapshots); shrink tool schemas (`--shrinkfit`) + cache bulky JSON payloads behind retrieval handles | **Huge untapped surface:** Gatekeeper already owns the FTS5 + cursor-pagination engine—extending it to proxy *other* MCP servers multiplies savings across the whole agent stack. |
| **IDE-Grade & Hybrid AST/LSP MCPs** | `oraios/serena`, `basidiocarp/rhizome`, `theUpsider/lsp-mcp`, `CodeGraphContext` | Combine fast offline Tree-sitter with optional LSP (`gopls`, `rust-analyzer`, `pyright`) or **SCIP** indexes + **symbol-level editing** | Gatekeeper already has atomic snapshots + TS declaration bindings; adding **multi-language bindings**, **optional SCIP/LSP enrichment**, and **hash-verified `edit_symbol`** closes the IDE gap without sacrificing zero-config startup. |
| **Code Graphs, PageRank & Hybrid Search** | `aider` (Personalized PageRank RepoMap), `sdsrss/code-graph-mcp`, `cavenine/ctxpp` | Personalized PageRank over symbol/file graphs, recursive-CTE **call graphs & blast-radius impact analysis**, opt-in BM25 + symbol-vector **RRF** | `repo_map` currently uses flat `inbound_refs + recency`; upgrading to **Personalized PageRank** + **SQLite recursive-CTE impact queries** requires zero new native deps. |
| **Context Engineering & KV-Cache Research** | *The Complexity Trap* (observation masking), *Cache-Aware Prompt Compression (CAPC)*, `headroomlabs-ai/headroom`, **MCP 2026 Spec** | Deterministic observation masking beats LLM summarization; never mutate cached prefixes; MCP `ToolAnnotations`, `notifications/progress`, `structuredContent`, `resources` | Gatekeeper's deterministic outputs are already KV-cache-friendly; adding **MCP 2026 annotations/progress/resources** and **session context-budget telemetry** aligns it with modern agent harnesses. |

---

## 2. Target Architecture: The v2.0 Universal Context Plane

```mermaid
flowchart TB
    Agents["Coding Agents / Swarms\n(Claude Code, Codex, Antigravity, Cursor)"]

    subgraph Core["Context-Gatekeeper Daemon / MCP Server (Node 22+, Zero Native Deps)"]
        MCP["MCP Surface (<900 tok default)\nToolAnnotations + Progress + artifact:// Resources"]
        Proxy["Optional MCP-to-MCP Gateway\n(Schema Shrink + Upstream Payload Spill -> FTS5)"]
        Comp["Shell & Log Compression Engine\n(Built-in + Declarative User Rules + Disk Spill)"]
        Graph["Code Intelligence Graph\n(Atomic Snapshots + PageRank + Call Graph + Impact)"]
        Edit["Hash-Verified Symbol Editor\n(edit_symbol / patch_symbol)"]
        Enrich["Optional Enrichment Adapters\n(SCIP Import / Passive LSP / Local RRF Vectors)"]
        Watch["Event-Driven File Watcher\n(Instant Incremental AST Updates)"]
    end

    DB[("Shared Local SQLite WAL + FTS5\n(Artifacts, Symbols, Call Edges, Net Telemetry)")]

    Agents <-->|"stdio / local IPC"| MCP
    MCP --> Comp
    MCP --> Proxy
    MCP --> Graph
    MCP --> Edit
    Graph <--> Enrich
    Watch --> Graph
    Comp --> DB
    Proxy --> DB
    Graph --> DB
```

### Non-Negotiable Architectural Invariants
1. **Zero-Native Core:** Core install (`npx -y context-gatekeeper-mcp`) MUST stay pure JS/TS + Node 22+ `node:sqlite` + WASM—never require `node-gyp`, Rust, or Python.
2. **Strict Schema Budget:** Default `tools/list` MUST remain `<900` `o200k_base` tokens; advanced/gateway capabilities are opt-in via CLI flags or progressive discovery.
3. **KV-Cache-Safe Determinism:** No volatile timestamps or non-deterministic ordering in tool outputs or schemas.
4. **Honest Net-Cost Accounting:** Every new feature must earn its place via automated token/RSS benchmarks and signed net-cost telemetry.

---

## 3. The 10-Phase Next-Era Roadmap

### Phase 1 (v1.1) — MCP 2026 Protocol Modernization & UX Polish
- **Inspiration:** MCP 2026 specification (`ToolAnnotations`, `notifications/progress`, `resources`).
- **Scope:**
  - Add standard `ToolAnnotations` (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) to all 6 tools so hosts can auto-approve read-only navigation (`repo_map`, `symbol_outline`, `read_symbol`, `find_references`, `fetch_chunk`) without prompting.
  - Emit `notifications/progress` during long `run_compact` executions and initial large-repo indexing.
  - Expose artifacts as MCP Resources (`artifact://art_<id>`) alongside `fetch_chunk`.
  - Keep `tools/list` strictly `<900` tokens (verified by `benchmarks/stdio-bench.ts`).
- **Measurable Gate:** Zero schema-budget regression (`<900` tokens); read-only tools carry accurate annotations; progress events stream cleanly over stdio.

### Phase 2 (v1.2) — Event-Driven File Watching & Shared Local Daemon
- **Inspiration:** `CodeGraphContext` / LSP daemon architecture; multi-agent `/swarm` workflows.
- **Scope:**
  - Replace TTL-based full directory scans with an opt-in lightweight file watcher (`fs.watch` recursive with debounce + `.gitignore` filter) that updates single changed files in `<20ms`.
  - Add an optional **shared local IPC daemon** (`context-gatekeeper-mcp daemon`) so 4–8 parallel subagents/worktrees share one warm WASM parser pool and serialized SQLite writer without lock contention.
- **Measurable Gate:** `<50ms` p95 AST freshness latency after file save; zero `SQLITE_BUSY` errors under 8 concurrent agent clients.

### Phase 3 (v1.3) — Personalized PageRank `repo_map` & Task-Focused Ranking
- **Inspiration:** `aider`'s Personalized PageRank RepoMap.
- **Scope:**
  - Upgrade `repo_map` from flat `inbound_refs + recency` to **Personalized PageRank** over the file/symbol reference graph, seeded by git-modified files, recent commits, or an optional `focus_files[]` parameter.
  - Add token-aware adaptive detail (show full signatures for top-ranked files, compact file-only entries for peripheral files) inside the 12,000-char budget.
- **Measurable Gate:** Higher top-10 recall of task-relevant files on multi-module repo benchmarks with `>=20%` fewer exploratory follow-up calls.

### Phase 4 (v1.4) — Multi-Language Declaration Resolution (C#, Python, Go, Rust)
- **Inspiration:** Building on Gatekeeper's own Phase 3 PR 2 (`typescript-bindings.ts`) and `basidiocarp/rhizome`.
- **Scope:**
  - Generalize `typescript-bindings.ts` into a pluggable `BindingResolver` interface and implement static declaration-identity resolution for **Python** (imports/aliases/relative modules), **Go** (package/file symbols), **Rust** (`use`/`mod`), and **C#** (`using`/namespace/class members).
  - Unify `find_references(file)` and `read_symbol(include_deps)` across all 5 primary languages.
- **Measurable Gate:** `0` false positives and `>=90%` recall on labeled collision corpora per language; `>=30%` token reduction vs. bare-name lookup.

### Phase 5 (v1.5) — SQLite Call Graph & Blast-Radius Impact Analysis
- **Inspiration:** `sdsrss/code-graph-mcp`, `cavenine/ctxpp`, `CodeGraphContext`.
- **Scope:**
  - Add caller→callee edges (`symbol_calls`) populated during AST indexing (no extra external DB—pure SQLite recursive CTEs).
  - Expose compact blast-radius queries (e.g., `find_references(..., depth=2)` or `impact` mode): *"What callers, tests, and entrypoints are affected if I change `symbol` in `file`?"*
  - Map affected source files directly to likely test files so agents run targeted tests instead of full suites.
- **Measurable Gate:** 2-hop impact queries complete in `<50ms` on 500-file repos and cut unnecessary full-suite test runs by `>=40%` on targeted refactor benchmarks.

### Phase 6 (v1.6) — Declarative Extensible Compressor Rules & Structured Log Folding
- **Inspiration:** `rtk-ai/rtk`, `headroomlabs-ai/headroom`.
- **Scope:**
  - Allow repos/users to drop `.context-gatekeeper/rules.json` (declarative regex/head-tail/error-line/JSON-folding rules) so teams can compress internal CLIs (`terraform`, `kubectl`, `docker build`, `gradle`, `maven`, `playwright`, `bazel`) without waiting for core releases.
  - Add built-in **JSON/NDJSON structural folding** (collapsing repetitive arrays of objects into schema + first/last/anomaly rows, inspired by Headroom).
  - Add a `context-gatekeeper-mcp rule test` CLI validator.
- **Measurable Gate:** `>=75%` token reduction on JSON API/log dumps and Docker/Kubernetes/Playwright fixtures with 100% anomaly/error retention.

### Phase 7 (v1.7) — Optional MCP-to-MCP Compression Gateway (`gatekeeper proxy`)
- **Inspiration:** `atlassian-labs/mcp-compressor`, `ThomasTartrau/mcp-rtk`, `joshrotenberg/mcp-proxy`.
- **Scope:**
  - Add an opt-in `context-gatekeeper-mcp proxy --config <file>` mode that sits between the coding agent and verbose upstream MCP servers (GitHub, Notion, Jira, Sentry, Chrome DevTools).
  - Automatically spills oversized upstream MCP responses (`>8,000` chars) into Gatekeeper's SQLite FTS5 store, returning a compact structural summary + `art_...` handle retrievable via `fetch_chunk`.
  - Optional `--shrink-schemas` mode for progressive tool discovery on bloated upstream servers (50+ tools).
- **Measurable Gate:** `>=70%` token reduction on verbose upstream MCP JSON/DOM payloads while keeping 100% verbatim recoverability via `fetch_chunk`.

### Phase 8 (v1.8) — Hash-Verified AST Symbol Editing (`edit_symbol`)
- **Inspiration:** `oraios/serena`, symbol-level refactoring workflows.
- **Scope:**
  - Add an opt-in (or compact 7th-tool) hash-verified symbol replacement primitive (`edit_symbol(file, symbol, replacement, expected_hash)`).
  - Uses Gatekeeper's existing `WorkspaceIndex` + SHA-256 revision check to atomically replace exact symbol byte ranges, immediately re-indexing only the edited file and rejecting stale edits cleanly.
  - Eliminates fragile line-number math and huge full-file rewrites in agent loops.
- **Measurable Gate:** Zero corrupted syntax trees on edit/rename stress tests; `>=50%` fewer output/input tokens on multi-symbol refactors vs. full-file reads/writes.

### Phase 9 (v1.9) — Optional Compiler-Grade Enrichment (SCIP Import & Passive LSP)
- **Inspiration:** `basidiocarp/rhizome`, `theUpsider/lsp-mcp`, `sourcegraph/scip`.
- **Scope:**
  - Add `context-gatekeeper-mcp index --scip <index.scip>` to ingest precomputed SCIP indexes (generated by CI or `scip-typescript` / `scip-go` / `scip-dotnet`) directly into Gatekeeper's SQLite symbol/reference tables.
  - Add an opt-in passive LSP bridge (`--lsp`) that queries already-installed language servers *only* when static Tree-sitter bindings mark a target as ambiguous/dynamic (e.g., interface dispatch, overloaded methods).
- **Measurable Gate:** `>=99%` precision/recall on dynamic/interface-dispatch benchmarks when SCIP/LSP is enabled, with zero overhead when disabled.

### Phase 10 (v2.0) — Opt-In Local Hybrid Semantic Retrieval & Session Context Ledger
- **Inspiration:** `cavenine/ctxpp` (symbol-level RRF), `headroom` session ledgers, *CAPC* KV-cache research.
- **Scope:**
  - Add **opt-in local symbol-level embeddings** (via local Ollama or pure-JS ONNX/Transformers.js—never required for core) fused with existing SQLite FTS5 BM25 via **Reciprocal Rank Fusion (RRF)** for conceptual `repo_map(query)` queries (*"where is retry backoff implemented?"*).
  - Upgrade `stats` into a **Session Context Ledger** that correlates net token savings, cache-friendly determinism, and rule ROI across repos and exports clean JSON/Markdown reports for `TokenHUD` and team dashboards.
- **Measurable Gate:** `>=25%` higher top-5 recall on conceptual (non-exact-identifier) code-search benchmarks when embeddings are enabled; core zero-dep mode remains unaffected.

---

## 4. What NOT to Build (Anti-Bloat Guardrails)

1. **No Mandatory LLM-in-the-Loop Summarization:** *The Complexity Trap* proved deterministic filtering + recoverable storage matches or beats LLM summarization without latency, hallucination, or extra token spend.
2. **No Blind Shell Interception:** Respect Slice 1's measured no-go—never auto-rewrite arbitrary piped/chained/interactive shell commands.
3. **No Mandatory Native Binaries or Cloud Dependencies:** SQLite (`node:sqlite`), WASM Tree-sitter, and local-first privacy are Gatekeeper's superpower on Windows and air-gapped repos.
4. **No Unbounded Tool Proliferation:** Keep default `tools/list` under `900` tokens; gate proxy/LSP/embedding features behind explicit flags or subcommands.
