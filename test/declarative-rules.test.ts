import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { encode } from 'gpt-tokenizer/encoding/o200k_base';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadDeclarativeRules, readDeclarativeRules } from '../src/compress/declarative.js';
import { compressOutput } from '../src/compress/registry.js';
import type { OutputLine } from '../src/store/artifacts.js';

const cliPath = resolve('src/cli.ts');
const rows = Array.from({ length: 60 }, (_, id) => ({ id, level: 'info', event: { message: `task ${id} completed` } }));
const output = (text: string): OutputLine[] => text.split('\n').map((line) => ({ stream: 'stdout', text: line }));
const edgeRule = { name: 'internal', command: '^internal\\s+status$', strategy: { type: 'head-tail', head: 1, tail: 1 } };
const errorRule = { name: 'alerts', command: '^internal\\b', strategy: { type: 'error-lines', pattern: 'alert' } };
const sample = [
  'start', ...Array.from({ length: 30 }, (_, i) => `running task number ${i}`),
  'alert: look here', 'finish',
].join('\n');

describe('project compressor rules', () => {
  let root: string;
  let config: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'contextplane-rules-'));
    mkdirSync(join(root, '.contextplane'));
    config = join(root, '.contextplane', 'rules.json');
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const cli = (args: string[], input = '') => spawnSync(
    process.execPath,
    ['--no-warnings', '--import', 'tsx', cliPath, '--root', root, ...args],
    { encoding: 'utf8', input },
  );

  it('uses the first matching rule and does not apply custom rules to a shell chain', () => {
    writeFileSync(config, '\uFEFF' + JSON.stringify({ rules: [edgeRule, errorRule] }));
    expect(loadDeclarativeRules(root).map((rule) => rule.name)).toEqual(['internal', 'alerts']);
    const result = compressOutput('internal  STATUS', output(sample), 0, root);
    expect(result.rule).toBe('custom:internal');
    expect(result.summary).toContain('L1: start');
    expect(result.summary).toContain('L33: finish');
    expect(result.summary).not.toContain('alert: look here');
    expect(compressOutput('internal status && other', output(sample), 0, root).rule).toBe('generic');
    const filtered = compressOutput('internal run', output(sample), 0, root);
    expect(filtered).toMatchObject({ rule: 'custom:alerts' });
    expect(filtered.summary).toContain('L32: alert: look here');
  });

  it.each([
    ['invalid JSON', '{'],
    ['unknown options', JSON.stringify({ rules: [{ ...edgeRule, script: 'echo bad' }] })],
    ['duplicate names', JSON.stringify({ rules: [edgeRule, edgeRule] })],
    ['unsafe regex', JSON.stringify({ rules: [edgeRule, { ...errorRule, command: '^(a+)+$' }] })],
    ['multiple quantified atoms', JSON.stringify({ rules: [{ ...edgeRule, command: '^a*a*$' }] })],
    ['unanchored quantifier', JSON.stringify({ rules: [{ ...edgeRule, command: 'a+b' }] })],
    ['invalid regex syntax', JSON.stringify({ rules: [{ ...edgeRule, command: '^+a' }] })],
    ['overlong regex', JSON.stringify({ rules: [{ ...edgeRule, command: 'a'.repeat(129) }] })],
    ['overlong file', ' '.repeat(65_537)],
  ])('falls back to the built-in registry for %s', (_description, contents) => {
    writeFileSync(config, contents);
    expect(() => readDeclarativeRules(config)).toThrow();
    expect(loadDeclarativeRules(root)).toEqual([]);
    expect(compressOutput('internal status', output(sample), 0, root).rule).toBe('generic');
  });

  it('falls back for a missing config, stderr, or failed commands', () => {
    expect(loadDeclarativeRules(root)).toEqual([]);
    writeFileSync(config, JSON.stringify({ rules: [edgeRule] }));
    const lines: OutputLine[] = [...output(sample), { stream: 'stderr', text: 'error: failure details' }];
    const diagnostics = compressOutput('internal status', lines, 0, root);
    expect(diagnostics.rule).toBe('generic');
    expect(diagnostics.summary).toContain('error: failure details');
    expect(compressOutput('internal status', output(sample), 1, root).rule).toBe('generic');
  });

  it('can select JSON folding for a command that has a built-in compressor', () => {
    const data = output(JSON.stringify(rows));
    expect(compressOutput('cargo test', data, 0, root).rule).toBe('cargo');
    const rule = { ...edgeRule, command: '^cargo test$', strategy: { type: 'json' } };
    writeFileSync(config, JSON.stringify({ rules: [rule] }));
    expect(compressOutput('cargo test', data, 0, root)).toMatchObject({
      rule: 'custom:internal', summary: expect.stringContaining('Folded JSON array: 60 items'),
    });
  });

  it('applies project rules through CLI run and keeps omitted lines in the artifact', () => {
    const rule = { ...edgeRule, command: '^node\\b' };
    writeFileSync(config, JSON.stringify({ rules: [rule] }));
    writeFileSync(join(root, 'sample.js'), 'for (let i = 0; i < 50; i++) console.log("sample record", i);');
    const run = cli(['--db', join(root, 'artifacts.db'), 'run', 'node', 'sample.js']);
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('rule=custom:internal');
    expect(run.stdout).toContain('48 lines omitted');
    const artifact = /artifact_id=(\S+)/.exec(run.stdout)?.[1];
    expect(artifact).toBeDefined();
    const fetch = cli(['--db', join(root, 'artifacts.db'), 'fetch', artifact!, '--range', '20..20']);
    expect(fetch.status).toBe(0);
    expect(fetch.stdout).toContain('L20: sample record 19');
  });

  it('validates a file and previews a named rule using a sample file or stdin', () => {
    writeFileSync(config, JSON.stringify({ rules: [edgeRule, errorRule] }));
    writeFileSync(join(root, 'sample.txt'), sample);
    expect(cli(['rule', 'test', '.contextplane/rules.json'])).toMatchObject({
      status: 0, stdout: 'Valid rule: custom:internal\nValid rule: custom:alerts\n',
    });
    const preview = cli(['rule', 'test', 'internal', '--input', 'sample.txt']);
    expect(preview.status).toBe(0);
    expect(preview.stdout).toContain('Applied rule: custom:internal');
    expect(preview.stdout).toContain('L33: finish');
    const builtin = cli(['rule', 'test', 'json'], JSON.stringify(rows));
    expect(builtin.status).toBe(0);
    expect(builtin.stdout).toContain('Applied rule: json');
    expect(builtin.stdout).toContain('Folded JSON array: 60 items');
  });

  it('exits nonzero on invalid rule files, unknown names, or missing arguments', () => {
    writeFileSync(config, JSON.stringify({ rules: [edgeRule] }));
    expect(cli(['rule', 'test', 'unknown'])).toMatchObject({ status: 1, stderr: expect.stringContaining('No rules found') });
    expect(cli(['rule', 'test'])).toMatchObject({ status: 1, stderr: expect.stringContaining('Usage:') });
    writeFileSync(config, JSON.stringify({ rules: [{ ...edgeRule, command: '^(a+)+$' }] }));
    expect(cli(['rule', 'test', '.contextplane/rules.json'])).toMatchObject({
      status: 1, stderr: expect.stringContaining('Rule internal: Expected a safe regex'),
    });
  });

  it('uses the supplied command to select a built-in variant or test a project matcher', () => {
    const status = Array.from({ length: 60 }, (_, i) => ` M src/file-${i}.ts`).join('\n');
    expect(cli(['rule', 'test', 'git', '--command', 'git status --short'], status)).toMatchObject({
      status: 0, stdout: expect.stringContaining('[git status]'),
    });
    writeFileSync(config, JSON.stringify({ rules: [edgeRule] }));
    expect(cli(['rule', 'test', 'internal', '--command', 'another-tool'], sample)).toMatchObject({
      status: 0, stdout: 'Valid rule: custom:internal\nCommand did not match this rule.\n',
    });
  });
});

describe('structural JSON folding', () => {
  const withAnomalies = rows.map((row) => {
    if (row.id === 18) return { ...row, level: 'error' };
    if (row.id === 28) return { ...row, event: { message: 0 } };
    return row;
  });

  it.each([
    { format: 'JSON array', raw: JSON.stringify(withAnomalies, null, 2) },
    { format: 'NDJSON', raw: withAnomalies.map((row) => JSON.stringify(row)).join('\n') },
    { format: 'JSON array', raw: JSON.stringify({ kind: 'List', items: withAnomalies }) },
  ])('folds $format into a schema, edge samples and anomalies', ({ format, raw }) => {
    const result = compressOutput('internal', output(raw), 0);
    expect(result.rule).toBe('json');
    expect(result.summary).toContain(`Folded ${format}: 60 items`);
    expect(result.summary).toContain('Schema: {"event":{"message":string}, "id":number, "level":string}');
    for (const [label, index] of [['sample', 0], ['anomaly', 18], ['anomaly', 28], ['sample', 59]] as const) {
      expect(result.summary).toContain(`${label}[${index}]: ${JSON.stringify(withAnomalies[index])}`);
    }
    if (raw.startsWith('{"kind"')) expect(result.summary).toContain('Field "items", metadata: {"kind":"List"}');
    expect(encode(result.summary).length).toBeLessThan(encode(raw).length / 4);
  });

  it('falls back for malformed NDJSON, small collections, stderr and failed runs', () => {
    const raw = withAnomalies.map((row) => JSON.stringify(row)).join('\n');
    expect(compressOutput('internal', output(raw + '\ntruncated JSON'), 0).rule).toBe('generic');
    expect(compressOutput('internal', output(JSON.stringify(rows.slice(0, 3))), 0).rule).toBe('generic');
    const lines: OutputLine[] = [...output(raw), { stream: 'stderr', text: 'error: command warning' }];
    expect(compressOutput('internal', lines, 0).summary).toContain('error: command warning');
    expect(compressOutput('internal', output(raw), 1).rule).toBe('generic');
  });

  it('preserves numeric lexemes when folding NDJSON and avoids lossy JSON array summaries', () => {
    const ndjson = withAnomalies.map((row) => JSON.stringify(row).replace(/"id":\d+/, '"id":9007199254740993'));
    const result = compressOutput('internal', output(ndjson.join('\n')), 0);
    expect(result.rule).toBe('json');
    expect(result.summary).toContain(`anomaly[18]: ${ndjson[18]}`);
    const wrapped = `{"cursor":9007199254740993,"items":[${ndjson.join(',')}]}`;
    for (const json of [`[${ndjson.join(',')}]`, wrapped]) {
      const fallback = compressOutput('internal', output(json), 0);
      expect(fallback.rule).toBe('generic');
      expect(fallback.summary).toContain('9007199254740993');
      expect(fallback.summary).not.toContain('9007199254740992');
    }
  });
});
