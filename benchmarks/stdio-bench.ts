import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { encode } from 'gpt-tokenizer/encoding/o200k_base';

const SCHEMA_TOKEN_LIMIT = 900;
const MIN_STDIO_REDUCTION_PCT = 60;
const CLI_PATH = fileURLToPath(new URL('../dist/src/cli.js', import.meta.url));

export async function runStdioBenchmark(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'cgk-stdio-bench-'));
  const client = new Client({ name: 'cgk-stdio-bench', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [CLI_PATH, '--root', dir, '--db', join(dir, 'bench.db')],
    cwd: dir,
    env: process.env as Record<string, string>,
  });

  async function measureTool(name: string, args: Record<string, unknown>) {
    const request = { name, arguments: args };
    const result = await client.callTool(request);
    assert.ok(!result.isError, `${name}: ${JSON.stringify(result.content)}`);
    const content = result.content as Array<{ type: string; text?: string }>;
    const text = content[0]?.text;
    assert.ok(content[0]?.type === 'text' && text, `${name} must return text`);
    return { text, tokens: encode(JSON.stringify(request)).length + encode(JSON.stringify(result)).length };
  }

  try {
    await client.connect(transport);
    const listing = await client.listTools();
    assert.equal(listing.nextCursor, undefined, 'tools/list schema gate requires the complete tool list');
    const schemaTokens = encode(JSON.stringify(listing.tools)).length;
    assert.ok(schemaTokens < SCHEMA_TOKEN_LIMIT, `tools/list: ${schemaTokens} tokens must be below ${SCHEMA_TOKEN_LIMIT}`);
    console.log(`MCP stdio tools/list | ${schemaTokens} tokens | PASS\n`);

    const diagnostic = 'error CGK403: fixture build did not complete';
    const recoveryLine = 'recoverBuildMarker resolved expected output directory';
    writeFileSync(join(dir, 'emit.cjs'), `
for (let line = 1; line <= 240; line++) {
  if (line === 85) console.log(${JSON.stringify(recoveryLine)});
  else if (line === 175) console.log(${JSON.stringify(diagnostic)});
  else console.log("compiling fixture project " + line + " for the release target");
}
process.exitCode = 1;
`);
    const command = 'node emit.cjs';
    const raw = spawnSync(process.execPath, ['emit.cjs'], { cwd: dir, encoding: 'utf8', timeout: 30_000 });
    if (raw.error) throw raw.error;
    assert.equal(raw.status, 1, raw.stderr);
    assert.ok(raw.stdout.includes(diagnostic) && raw.stdout.includes(recoveryLine), 'raw fixture evidence is missing');
    const rawTokens = encode(command).length + encode(raw.stdout.replace(/\r\n/g, '\n')).length;

    const summary = await measureTool('run_compact', { command });
    const artifact = summary.text.match(/^artifact_id=(art_[0-9a-f]{8}) exit=1\b/);
    assert.ok(artifact, summary.text);
    assert.ok(summary.text.includes(diagnostic), `compact summary lost the failure diagnostic:\n${summary.text}`);
    assert.ok(!summary.text.includes(recoveryLine), 'fixture must exercise evidence recovery');

    const recovered = await measureTool('fetch_chunk', {
      artifact_id: artifact[1], query: 'recoverBuildMarker', context_lines: 0,
    });
    assert.ok(recovered.text.includes(`*L85: ${recoveryLine}`), 'fetch_chunk lost the original line');

    const queried = await measureTool('run_compact', { command, query: 'recoverBuildMarker' });
    assert.match(queried.text, /^artifact_id=art_[0-9a-f]{8} exit=1\b/);
    assert.ok(queried.text.includes(recoveryLine), 'run_compact query lost the original evidence');

    for (const [scenario, tokens] of [
      ['Failure summary', summary.tokens],
      ['Failure summary + fetch_chunk', summary.tokens + recovered.tokens],
      ['First-response exact evidence', queried.tokens],
    ] as const) {
      const reduction = (1 - tokens / rawTokens) * 100;
      assert.ok(reduction >= MIN_STDIO_REDUCTION_PCT,
        `${scenario}: ${rawTokens} -> ${tokens} tokens (${reduction.toFixed(1)}% < ${MIN_STDIO_REDUCTION_PCT}%)`);
      console.log(`MCP stdio ${scenario} | ${rawTokens} -> ${tokens} tokens | ${reduction.toFixed(1)}% | PASS`);
    }
  } finally {
    try {
      await transport.close();
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}
