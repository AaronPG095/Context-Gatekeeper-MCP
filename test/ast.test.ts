import { mkdtempSync, mkdirSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { indexWorkspace } from '../src/ast/indexer.js';
import { openDatabase } from '../src/store/db.js';
import { SymbolStore } from '../src/store/symbols.js';
import { findReferences } from '../src/tools/find-references.js';
import { readSymbol } from '../src/tools/read-symbol.js';
import { symbolOutline } from '../src/tools/symbol-outline.js';

describe('indexWorkspace (web-tree-sitter WASM + incremental SQLite)', () => {
  const tempDirs: string[] = [];
  const dbs: Array<ReturnType<typeof openDatabase>> = [];

  afterEach(() => {
    while (dbs.length > 0) dbs.pop()?.close();
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  function makeWorkspace() {
    const dir = mkdtempSync(join(tmpdir(), 'cgk-ast-'));
    tempDirs.push(dir);
    const db = openDatabase(':memory:');
    dbs.push(db);
    return { dir, store: new SymbolStore(db) };
  }

  it('indexes TS and C# files, respects .gitignore/default ignores, skips unchanged, and prunes deleted', async () => {
    const { dir, store } = makeWorkspace();
    mkdirSync(join(dir, 'src'), { recursive: true });
    mkdirSync(join(dir, 'node_modules', 'pkg'), { recursive: true });
    mkdirSync(join(dir, 'bin', 'Debug'), { recursive: true });
    mkdirSync(join(dir, 'ignored_dir'), { recursive: true });

    writeFileSync(join(dir, '.gitignore'), 'ignored_dir/\n*.generated.ts\n');
    writeFileSync(
      join(dir, 'src', 'auth.ts'),
      [
        'export interface AuthOptions { secret: string; }',
        'export class AuthService {',
        '  verify(token: string): boolean {',
        '    return token.length > 0;',
        '  }',
        '}',
      ].join('\n'),
    );
    writeFileSync(
      join(dir, 'src', 'Worker.cs'),
      [
        'namespace Gatekeeper;',
        'public class Worker {',
        '  public int RunTask(string name) {',
        '    return name.Length;',
        '  }',
        '}',
      ].join('\n'),
    );
    writeFileSync(join(dir, 'node_modules', 'pkg', 'index.ts'), 'export const x = 1;');
    writeFileSync(join(dir, 'bin', 'Debug', 'App.cs'), 'public class Ignored {}');
    writeFileSync(join(dir, 'ignored_dir', 'skip.ts'), 'export const skip = true;');
    writeFileSync(join(dir, 'src', 'types.generated.ts'), 'export type Gen = string;');

    const first = await indexWorkspace(store, dir);
    expect(first).toEqual({ indexed: 2, skipped: 0, pruned: 0, totalFiles: 2 });
    expect(store.listFilePaths()).toEqual(['src/Worker.cs', 'src/auth.ts']);

    const second = await indexWorkspace(store, dir);
    expect(second).toEqual({ indexed: 0, skipped: 2, pruned: 0, totalFiles: 2 });

    // Touch mtime without changing content -> skipped via sha256 match.
    const future = new Date(Date.now() + 5000);
    utimesSync(join(dir, 'src', 'auth.ts'), future, future);
    const touched = await indexWorkspace(store, dir);
    expect(touched).toEqual({ indexed: 0, skipped: 2, pruned: 0, totalFiles: 2 });

    writeFileSync(
      join(dir, 'src', 'auth.ts'),
      'export function verifyQuick(t: string): boolean { return Boolean(t); }\n',
    );
    const third = await indexWorkspace(store, dir);
    expect(third).toEqual({ indexed: 1, skipped: 1, pruned: 0, totalFiles: 2 });

    unlinkSync(join(dir, 'src', 'Worker.cs'));
    const fourth = await indexWorkspace(store, dir);
    expect(fourth).toEqual({ indexed: 0, skipped: 1, pruned: 1, totalFiles: 1 });
    expect(store.listFilePaths()).toEqual(['src/auth.ts']);
  });

  it('indexes Go, Rust, PowerShell, and XAML with source ranges and docs', async () => {
    const { dir, store } = makeWorkspace();
    const fixtures = {
      'render.go': [
        'package view', '// View renders the waterfront.', 'type View[T any] struct {}',
        '// Render refreshes the terrain.', 'func (v *View[T]) Render() { pkg.DrawScene() }',
        'const Width, Height = 1, 2',
      ],
      'render.rs': [
        '/// Surface renderer for topography.', '#[derive(Debug)]', 'pub struct Surface;',
        'impl Surface {', '    /// Repaints the surface.', '    pub fn render(&self) { self.draw_scene(); }',
        '}',
      ],
      'render.ps1': [
        '$fixture = @"', 'function Fake-HereString {}', '"@', 'Invoke-Scene',
      ],
      'scene.psm1': [
        '<#', '.SYNOPSIS', 'Composes the panorama.', '#>',
        'function Invoke-Scene($options = @{ Scale = 1 }) {', '    Write-Output "}"',
        '    if ($true) { Write-Output "{" }', '}',
      ],
      'scene.xaml': [
        '<Page x:Class="Views.Scene">', '  <!-- Main viewport -->',
        '  <Button x:Name="RefreshButton"',
        '          Click="RefreshScene" PreviewMouseDown="PrepareRefresh" Content=">">',
        '    <TextBlock Name="Caption" />', '  </Button>', '</Page>',
      ],
    };
    for (const [file, lines] of Object.entries(fixtures)) {
      writeFileSync(join(dir, file), lines.join('\r\n'));
    }

    expect(await indexWorkspace(store, dir)).toMatchObject({ indexed: 5 });
    expect(store.getFileSymbols('render.go')).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'View', docstring: 'View renders the waterfront.' }),
      expect.objectContaining({ qualified_name: 'View.Render', is_exported: 1, start_line: 5 }),
      expect.objectContaining({ name: 'Height', kind: 'const' }),
    ]));
    expect(store.getFileSymbols('render.rs')).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'Surface', docstring: 'Surface renderer for topography.' }),
      expect.objectContaining({ qualified_name: 'Surface.render', kind: 'method', docstring: 'Repaints the surface.' }),
    ]));
    expect(store.getFileSymbols('render.ps1')).toHaveLength(0);
    expect(store.getFileSymbols('scene.psm1')).toEqual([
      expect.objectContaining({ name: 'Invoke-Scene', docstring: expect.stringContaining('panorama'), start_line: 5, end_line: 8 }),
    ]);
    expect(store.getFileSymbols('scene.xaml')).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'Views.Scene', kind: 'class', start_line: 1, end_line: 7 }),
      expect.objectContaining({ name: 'RefreshButton', kind: 'element', docstring: 'Main viewport', start_line: 3, end_line: 6 }),
      expect.objectContaining({ name: 'Caption', kind: 'element', start_line: 5, end_line: 5 }),
      expect.objectContaining({ name: 'RefreshScene', kind: 'event', start_line: 4 }),
      expect.objectContaining({ name: 'PrepareRefresh', kind: 'event', start_line: 4 }),
    ]));
    for (const [symbol, file] of [['DrawScene', 'render.go'], ['draw_scene', 'render.rs'], ['RefreshScene', 'scene.xaml']]) {
      expect(findReferences(store, { symbol }).content).toContain(file);
    }
    expect(await indexWorkspace(store, dir)).toMatchObject({ indexed: 0, skipped: 5 });
  });

  it('indexes Python (.py) via WASM and Markdown (.md) heading sections', async () => {
    const { dir, store } = makeWorkspace();
    writeFileSync(
      join(dir, 'worker.py'),
      [
        'class JobRunner:',
        '    def run_job(self, name: str) -> str:',
        '        """Normalizes the payload."""',
        '        return name.upper()',
        '',
        'def main():',
        '    r = JobRunner()',
        '    return r.run_job("ok")',
      ].join('\n'),
    );
    writeFileSync(
      join(dir, 'GUIDE.md'),
      [
        '# Overview',
        'Intro text.',
        '```md',
        '# Not a heading',
        '```',
        '## Usage',
        'Run it here.',
      ].join('\n'),
    );

    const stats = await indexWorkspace(store, dir);
    expect(stats).toEqual({ indexed: 2, skipped: 0, pruned: 0, totalFiles: 2 });

    const pyOutline = symbolOutline(store, { file: 'worker.py' });
    expect(pyOutline.content).toContain('JobRunner.run_job');
    expect(pyOutline.content).toContain('function] main');
    expect(store.getFileSymbols('worker.py')).toContainEqual(
      expect.objectContaining({ qualified_name: 'JobRunner.run_job', docstring: 'Normalizes the payload.' }),
    );

    const pyBody = readSymbol(store, { rootDir: dir, file: 'worker.py', symbol: 'JobRunner.run_job' });
    expect(pyBody.content).toContain('return name.upper()');

    const pyRefs = findReferences(store, { symbol: 'JobRunner' });
    expect(pyRefs.content).toContain('worker.py:L7');

    const mdOutline = symbolOutline(store, { file: 'GUIDE.md' });
    expect(mdOutline.content).toContain('L1-L7 [exported section] Overview');
    expect(mdOutline.content).toContain('L6-L7 [exported section] Usage');
    expect(mdOutline.content).not.toContain('Not a heading');

    const mdSec = readSymbol(store, { rootDir: dir, file: 'GUIDE.md', symbol: 'Usage' });
    expect(mdSec.content).toContain('Run it here.');
  });
});
