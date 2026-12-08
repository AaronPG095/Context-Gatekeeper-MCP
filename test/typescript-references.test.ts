import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { indexFile, indexWorkspace } from '../src/ast/indexer.js';
import { createGatekeeperServer } from '../src/server.js';
import { openDatabase } from '../src/store/db.js';
import { SymbolStore } from '../src/store/symbols.js';
import { findReferences } from '../src/tools/find-references.js';
import { readSymbol, readSymbols } from '../src/tools/read-symbol.js';

describe('TypeScript declaration references', () => {
  let root: string;
  let db: ReturnType<typeof openDatabase>;
  let store: SymbolStore;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'cgk-ts-references-'));
    db = openDatabase(':memory:');
    store = new SymbolStore(db);
  });

  afterEach(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });

  function write(files: Record<string, string>) {
    for (const [file, source] of Object.entries(files)) {
      const path = join(root, file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, source);
    }
  }

  const refs = (file: string, symbol: string) => store.findReferences(symbol, 100, file)
    .map((ref) => `${ref.rel_path}:L${ref.line_no}`);

  it('recovers static sites across colliding exports, aliases, barrels and lexical scopes', async () => {
    const files = {
      'a.ts': [
        'export function render() {}',
        'export interface Shape {}',
        'export default class Widget {}',
        'export const Panel = () => null;',
        'export function home() { render(); } // a.ts#render',
      ].join('\n'),
      'b.ts': 'export function render() {}\nexport interface Shape {}',
      'barrel/index.ts': [
        'export { render as display, default as View, Panel } from "../a.js";',
        'export type { Shape as Figure } from "../a.js";',
      ].join('\n'),
      'public.ts': 'export * from "./barrel";\nexport * from "./cycle";',
      'cycle.ts': 'export * from "./public";',
      'ambiguous.ts': 'export * from "./a";\nexport * from "./b";',
      'explicit.ts': 'export * from "./ambiguous";\nexport { render } from "./a";',
      'local-export.ts': 'import { render as local } from "./a";\nexport { local as draw };',
      'consumer.tsx': [
        'import { render } from "./a";',
        'import WidgetDefault from "./a";',
        'import { render as renderOther, Shape as OtherShape } from "./b";',
        'import { display, View, Panel, type Figure } from "./public";',
        'import { draw } from "./local-export";',
        'import * as library from "./a";',
        'import * as other from "./b";',
        'import { render as ambiguousCall } from "./ambiguous";',
        'import { render as explicitCall } from "./explicit";',
        'import { render as external } from "package";',
        'export function usage(arg: unknown, otherArg: unknown) {',
        '  render(); // a.ts#render',
        '  renderOther(); // b.ts#render',
        '  display(); // a.ts#render',
        '  draw(); // a.ts#render',
        '  library.render(); // a.ts#render',
        '  other.render(); // b.ts#render',
        '  new WidgetDefault(); // a.ts#Widget',
        '  new View(); // a.ts#Widget',
        '  const shape: library.Shape = arg; // a.ts#Shape',
        '  const replacement: other.Shape = otherArg; // b.ts#Shape',
        '  type RenderValue = typeof render; // a.ts#render',
        '  const element = <Panel />; // a.ts#Panel',
        '  const qualified = <library.Panel />; // a.ts#Panel',
        '  explicitCall(); // a.ts#render',
        '  ambiguousCall();',
        '  external();',
        '  library["render"]();',
        '  const dynamic = library;',
        '  dynamic.render();',
        '  const object = { render() {} };',
        '  object.render();',
        '  { render(); const render = () => {}; }',
        '  try {} catch ({ render }) { render(); }',
        '  for (const render of []) { render(); }',
        '  ((render) => render())(() => {});',
        '  function shadow({ render }: { render: () => void }) { render(); }',
        '  function varShadow() { render(); if (true) { var render = () => {}; } }',
        '  function namespaceShadow(library: any) { library.render(); }',
        '  function generic<Figure>(shape: Figure) {}',
        '  function dual<render>() { render(); } // a.ts#render',
        '  return element;',
        '}',
        'export class Child extends View {} // a.ts#Widget',
        'export function localScope() {',
        '  function render() {}',
        '  render(); // consumer.tsx#localScope.render',
        '}',
        'export function typed(arg: Figure) {} // a.ts#Shape',
        'export function otherTyped(arg: OtherShape) {} // b.ts#Shape',
      ].join('\n'),
      'plain.py': 'def demo():\n    render()',
      'plain.js': 'render();',
    };
    write(files);
    await indexWorkspace(store, root);

    const expected = new Map<string, string[]>();
    for (const [file, source] of Object.entries(files)) {
      for (const [index, line] of source.split('\n').entries()) {
        const key = line.split(' // ')[1];
        if (key) expected.set(key, [...(expected.get(key) ?? []), `${file}:L${index + 1}`]);
      }
    }
    let recovered = 0;
    let required = 0;
    const falsePositives: string[] = [];
    for (const [key, sites] of expected) {
      const [file, symbol] = key.split('#');
      const actual = refs(file, symbol);
      required += sites.length;
      recovered += sites.filter((site) => actual.includes(site)).length;
      const unmatched = [...sites];
      for (const site of actual) {
        const match = unmatched.indexOf(site);
        if (match < 0) falsePositives.push(`${key} at ${site}`);
        else unmatched.splice(match, 1);
      }
      expect(sites.filter((site) => !actual.includes(site)), key).toEqual([]);
    }
    expect(falsePositives).toEqual([]);
    expect(recovered / required).toBeGreaterThanOrEqual(0.95);
    expect(refs('ambiguous.ts', 'render')).toEqual([]);
    expect(findReferences(store, { symbol: 'render' }).content).toContain('plain.py:L2');
    expect(findReferences(store, { symbol: 'render' }).content).toContain('plain.js:L1');
    expect(findReferences(store, { file: 'missing.ts', symbol: 'render' }).count).toBe(0);
    expect(findReferences(store, { file: './a.ts', symbol: 'render', limit: 1 }).count).toBe(1);
  });

  it('updates unchanged callers when a target is renamed, retargeted or pruned', async () => {
    write({
      'target.ts': 'function previous() {}\nexport { previous as publicName };',
      'decoy.ts': 'export function previous() {}',
      'barrel.ts': 'export { publicName as renamedImport } from "./target.js";',
      'caller.ts': 'import { renamedImport as local } from "./barrel";\nexport function run() { local(); }',
    });
    await indexWorkspace(store, root);
    expect(refs('target.ts', 'previous')).toEqual(['caller.ts:L2']);
    expect(refs('decoy.ts', 'previous')).toEqual([]);

    write({ 'target.ts': '\nfunction current() {}\nexport { current as publicName };' });
    await indexFile(store, root, 'target.ts');
    expect(refs('target.ts', 'previous')).toEqual([]);
    expect(refs('target.ts', 'current')).toEqual(['caller.ts:L2']);
    expect(refs('decoy.ts', 'previous')).toEqual([]);

    renameSync(join(root, 'target.ts'), join(root, 'relocated.ts'));
    await indexWorkspace(store, root);
    expect(refs('relocated.ts', 'current')).toEqual([]);
    write({ 'barrel.ts': 'export { publicName as renamedImport } from "./relocated.js";' });
    expect(await indexWorkspace(store, root)).toMatchObject({ indexed: 1, skipped: 3 });
    expect(refs('relocated.ts', 'current')).toEqual(['caller.ts:L2']);
    expect((await indexWorkspace(store, root)).indexed).toBe(0);
    expect(refs('relocated.ts', 'current')).toEqual(['caller.ts:L2']);
  });

  it('resolves namespace re-exports and respects function and static-block var boundaries', async () => {
    write({
      'core.ts': [
        'export function* paint() {}',
        'export interface Palette {}',
        'export declare function factory(): Palette;',
        'export default class {}',
      ].join('\n'),
      'barrel.ts': 'export * as api from "./core";',
      'public.ts': 'export * as layer from "./barrel";',
      'caller.ts': [
        'import { paint, factory } from "./core";',
        'import { layer } from "./public";',
        'layer.api.paint();',
        'new layer.api.default();',
        'function demo(input = paint()) { var paint = () => {}; paint(); }',
        'class Scoped { static { var paint = () => {}; paint(); } }',
        'paint();',
        String.raw`{ const p\u0061int = () => {}; paint(); }`,
        String.raw`p\u{61}int();`,
        'factory();',
        'type Choice = layer.api.Palette;',
      ].join('\n'),
    });
    await indexWorkspace(store, root);
    expect(refs('core.ts', 'paint')).toEqual([
      'caller.ts:L3', 'caller.ts:L5', 'caller.ts:L7', 'caller.ts:L9',
    ]);
    expect(refs('core.ts', 'default')).toEqual(['caller.ts:L4']);
    expect(refs('core.ts', 'factory')).toEqual(['caller.ts:L10']);
    expect(refs('core.ts', 'Palette')).toEqual(['caller.ts:L11', 'core.ts:L3']);
  });

  it('uses declaration identity and source spans for dependencies and preserves non-TS lookup', async () => {
    write({
      'a.ts': 'export function Shared() {}\nexport interface Form {}',
      'b.ts': 'export function Shared() {}\nexport interface Form {}',
      'call.ts': [
        'import { Shared as first, Form as Input } from "./a";',
        'import { Shared, Form } from "./b";',
        'export function left(input: Input) { first(); } export function right(input: Form) { Shared(); }',
      ].join('\n'),
      'svc.cs': 'public class Worker {\n  public void Run() {}\n}',
      'use.cs': 'public class Runner {\n  public void Execute() { new Worker(); }\n}',
    });
    await indexWorkspace(store, root);
    const input = { rootDir: root, file: 'call.ts', includeDeps: true };
    const dependencies = (symbol: string) =>
      readSymbols(store, { ...input, symbols: [symbol] }).dependencies.map((dep) => dep.rel_path);
    expect(dependencies('left')).toEqual(['a.ts', 'a.ts']);
    expect(dependencies('right')).toEqual(['b.ts', 'b.ts']);
    expect(readSymbol(store, { ...input, symbol: 'left' }).content).toContain('a.ts:L1');
    expect(refs('svc.cs', 'Worker')).toEqual(['use.cs:L2']);
    expect(readSymbols(store, {
      rootDir: root, file: 'use.cs', symbols: ['Runner.Execute'], includeDeps: true,
    }).dependencies.map((dep) => dep.rel_path)).toContain('svc.cs');
  });

  it('accepts a declaration file on the MCP tool', async () => {
    write({
      'a.ts': 'export function work() {}',
      'b.ts': 'export function work() {}\nwork();',
      'caller.ts': 'import { work as run } from "./a";\nrun();',
    });
    const instance = createGatekeeperServer({ rootDir: root, dbPath: ':memory:' });
    const client = new Client({ name: 'declaration-reference-test', version: '1' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    try {
      await instance.server.connect(serverTransport);
      await client.connect(clientTransport);
      const result = await client.callTool({ name: 'find_references', arguments: { file: 'a.ts', symbol: 'work' } });
      expect(result.isError).toBeFalsy();
      expect(result.content).toEqual([{ type: 'text', text: 'caller.ts:L2 | run();' }]);
    } finally {
      await client.close();
      await instance.server.close();
      await instance.close();
    }
  });
});
