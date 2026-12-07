import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bindingResolverFor } from '../src/ast/binding-resolver.js';
import { indexWorkspace } from '../src/ast/indexer.js';
import { openDatabase } from '../src/store/db.js';
import { SymbolStore } from '../src/store/symbols.js';
import { findReferences } from '../src/tools/find-references.js';

describe('multi-language declaration resolution', () => {
  let root: string;
  let database: ReturnType<typeof openDatabase>;
  let store: SymbolStore;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'cgk-bindings-'));
    database = openDatabase(':memory:');
    store = new SymbolStore(database);
  });

  afterEach(() => {
    database.close();
    rmSync(root, { force: true, recursive: true });
  });

  function write(files: Record<string, string | string[]>) {
    for (const [file, source] of Object.entries(files)) {
      const path = join(root, file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, typeof source === 'string' ? source : source.join('\n'));
    }
  }

  function sites(file: string, symbol: string) {
    return store.findReferences(symbol, 100, file).map((ref) => `${ref.rel_path}:L${ref.line_no}`);
  }

  it('registers declaration adapters and keeps the existing JavaScript policy', () => {
    for (const lang of ['typescript', 'tsx', 'python', 'go', 'rust', 'csharp']) {
      expect(bindingResolverFor(lang)?.declarationQueries).toBe(true);
    }
    expect(bindingResolverFor('javascript')?.declarationQueries).toBe(false);
    expect(bindingResolverFor('markdown')).toBeUndefined();
  });

  it('matches Python absolute and relative imports, aliases, qualified calls, and type annotations', async () => {
    write({
      'pkg/jobs.py': ['def run(): pass', 'class Job: pass', 'def local(): run()'],
      'other/jobs.py': ['def run(): pass', 'class Job: pass'],
      'pkg/sub/client.py': [
        'from ..jobs import run as start, Job as Work',
        'from .. import jobs as sibling',
        'import other.jobs',
        'import pkg.jobs as service',
        'def use(arg: Work) -> sibling.Job:',
        '    start()',
        '    sibling.run()',
        '    other.jobs.run()',
        '    service.run()',
        'def shadow(start, service):',
        '    start()',
        '    service.run()',
        'def unknown(obj): obj.run()',
        'callback = lambda start: start()',
        'callbacks = [start() for start in items]',
        'def with_local():',
        '    with source() as start:',
        '        start()',
      ],
    });
    await indexWorkspace(store, root);
    expect(sites('pkg/jobs.py', 'run')).toEqual([
      'pkg/jobs.py:L3', 'pkg/sub/client.py:L6', 'pkg/sub/client.py:L7', 'pkg/sub/client.py:L9',
    ]);
    expect(sites('other/jobs.py', 'run')).toEqual(['pkg/sub/client.py:L8']);
    expect(sites('pkg/jobs.py', 'Job')).toEqual(['pkg/sub/client.py:L5', 'pkg/sub/client.py:L5']);
    expect(findReferences(store, { symbol: 'run' }).content).toContain('obj.run()');
  });

  it('matches Go packages by module path and declared package name, and tracks import changes', async () => {
    write({
      'go.mod': 'module example.org/project\n',
      'lib/actions.go': ['package actions', 'type Job struct{}', 'func Run() {}', 'func hidden() {}'],
      'lib/internal.go': ['package actions', 'func internal() { Run() }'],
      'other/actions.go': ['package actions', 'func Run() {}'],
      'app/main.go': [
        'package app',
        'import "example.org/project/lib"',
        'import alternate "example.org/project/other"',
        'func use(job actions.Job) {',
        '  actions.Run()',
        '  alternate.Run()',
        '  actions.hidden()',
        '  actions := job',
        '  actions.Run()',
        '}',
      ],
      'dot/client.go': ['package dot', 'import . "example.org/project/lib"', 'func use() { Run() }'],
    });
    await indexWorkspace(store, root);
    expect(sites('lib/actions.go', 'Run')).toEqual(['app/main.go:L5', 'dot/client.go:L3', 'lib/internal.go:L2']);
    expect(sites('other/actions.go', 'Run')).toEqual(['app/main.go:L6']);
    expect(sites('lib/actions.go', 'Job')).toEqual(['app/main.go:L4']);
    expect(sites('lib/actions.go', 'hidden')).toEqual([]);
    write({ 'go.mod': 'module example.org/renamed\n' });
    await indexWorkspace(store, root);
    expect(sites('lib/actions.go', 'Run')).toEqual(['lib/internal.go:L2']);
  });

  it('matches Rust module paths, nested use aliases and local references within the correct crate', async () => {
    write({
      'src/lib.rs': [
        'mod jobs; mod other;',
        'use crate::{jobs::{run as work, self as task, Job}, other::run};',
        'fn call(item: Job) { work(); run(); task::run(); crate::jobs::run(); }',
        'mod inline { use super::jobs as sibling; fn call() { sibling::run(); } }',
        'fn shadow() { let work = || {}; work(); }',
        'impl jobs::Job { fn helper() {} }',
        'fn qualified() { jobs::Job::helper(); }',
        'fn unrelated() { crate::helper(); }',
      ],
      'src/jobs/mod.rs': [
        'mod child;',
        'pub struct Job;',
        'pub fn run() {}',
        'fn local() { self::run(); }',
      ],
      'src/jobs/child.rs': 'fn test() { super::run(); }',
      'src/other.rs': 'pub fn run() {}',
      'second/src/lib.rs': ['mod jobs;', 'fn call() { crate::jobs::run(); }'],
      'second/src/jobs.rs': 'pub fn run() {}',
    });
    await indexWorkspace(store, root);
    expect(sites('src/jobs/mod.rs', 'run')).toEqual([
      'src/jobs/child.rs:L1', 'src/jobs/mod.rs:L4',
      'src/lib.rs:L3', 'src/lib.rs:L3', 'src/lib.rs:L3', 'src/lib.rs:L4',
    ]);
    expect(sites('src/jobs/mod.rs', 'Job')).toEqual(['src/lib.rs:L3', 'src/lib.rs:L6']);
    expect(sites('src/other.rs', 'run')).toEqual(['src/lib.rs:L3']);
    expect(sites('src/lib.rs', 'helper')).toEqual(['src/lib.rs:L7']);
    expect(sites('second/src/jobs.rs', 'run')).toEqual(['second/src/lib.rs:L2']);
  });

  it('matches C# namespace imports, aliases, static imports and fully qualified calls', async () => {
    write({
      'Core.cs': 'namespace Lib.Core; public class Job {} public class Jobs { public static void Run() {} }',
      'Other.cs': 'namespace Lib.Other { public class Job {} public class Jobs { public static void Run() {} } }',
      'Global.cs': 'global using GlobalJob = Lib.Core.Job;',
      'App.cs': [
        'using Lib.Core;',
        'using Other = Lib.Other;',
        'using Task = Lib.Core.Job;',
        'using static Lib.Core.Jobs;',
        'namespace App;',
        'public class Worker {',
        '  Task Work(Other.Job arg) {',
        '    Run(); Jobs.Run(); Other.Jobs.Run(); global::Lib.Core.Jobs.Run();',
        '    var foo = new Job();',
        '    var globalJob = new GlobalJob();',
        '    return foo;',
        '  }',
        '  void Shadow(Other.Job Jobs) { Jobs.Run(); }',
        '}',
        'class Local { void Run() {} void Use() { Run(); } }',
      ],
    });
    await indexWorkspace(store, root);
    expect(sites('Core.cs', 'Jobs.Run')).toEqual(['App.cs:L8', 'App.cs:L8', 'App.cs:L8']);
    expect(sites('Other.cs', 'Jobs.Run')).toEqual(['App.cs:L8']);
    expect(sites('Core.cs', 'Job')).toEqual(['App.cs:L7', 'App.cs:L9', 'App.cs:L10']);
    expect(sites('Other.cs', 'Job')).toEqual(['App.cs:L7', 'App.cs:L13']);
  });

  it('relinks unchanged callers after targets are deleted, recreated or made ambiguous', async () => {
    write({
      'lib.py': 'def run(): pass',
      'app.py': ['from lib import run as work', 'work()'],
      'App.cs': 'using A; using B; class Worker { void Use() { new Job(); } }',
      'A.cs': 'namespace A { class Job {} }',
    });
    await indexWorkspace(store, root);
    expect(sites('lib.py', 'run')).toEqual(['app.py:L2']);
    expect(sites('A.cs', 'Job')).toEqual(['App.cs:L1']);
    unlinkSync(join(root, 'lib.py'));
    write({ 'B.cs': 'namespace B { class Job {} }' });
    await indexWorkspace(store, root);
    expect(sites('lib.py', 'run')).toEqual([]);
    expect(sites('A.cs', 'Job')).toEqual([]);
    expect(sites('B.cs', 'Job')).toEqual([]);
    write({ 'lib.py': '\ndef run(): pass' });
    await indexWorkspace(store, root);
    expect(sites('lib.py', 'run')).toEqual(['app.py:L2']);
  });
});
