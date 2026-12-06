import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import spawn from 'cross-spawn';

const repo = fileURLToPath(new URL('../', import.meta.url));
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const pkg = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'));

function run(command, args, cwd, expectedStatus = 0, timeout = 30_000) {
  const result = spawn.sync(command, args, { cwd, encoding: 'utf8', timeout, windowsHide: true });
  if (result.error) throw result.error;
  assert.equal(result.status, expectedStatus, `${args[0]}: ${result.stderr}\n${result.stdout}`);
  return result;
}

async function callText(client, name, args) {
  const result = await client.callTool({ name, arguments: args });
  assert.ok(!result.isError, `${name}: ${JSON.stringify(result.content)}`);
  const item = result.content[0];
  assert.equal(item?.type, 'text', `${name} must return text`);
  return item.text;
}

async function smoke(outputDir) {
  const temp = mkdtempSync(join(tmpdir(), 'cgk-tarball-'));
  try {
    const [{ filename, files }] = JSON.parse(run(npm, [
      'pack', '--json', '--ignore-scripts', '--pack-destination', temp,
      '--cache', join(temp, 'pack-cache'),
    ], repo).stdout);
    const packedPaths = files.map(({ path }) => path);
    assert.ok(packedPaths.includes(pkg.bin[pkg.name].replace(/^\.\//, '')), 'tarball must include the CLI');
    assert.ok(packedPaths.includes(pkg.main.replace(/^\.\//, '')), 'tarball must include the library');
    assert.ok(!packedPaths.some((path) => /(^|\/)benchmarks\//.test(path)), 'tarball contains benchmarks');

    const tarball = join(temp, filename);
    const checksum = createHash('sha256').update(readFileSync(tarball)).digest('hex');
    const installDir = join(temp, 'install');
    const workspace = join(temp, 'workspace');
    mkdirSync(installDir);
    mkdirSync(workspace);
    writeFileSync(join(installDir, 'package.json'), '{"private":true}\n');
    run(npm, ['install', '--omit=dev', '--no-audit', '--no-fund', tarball], installDir, 0, 120_000);

    const cli = join(installDir, 'node_modules', '.bin', pkg.name + (process.platform === 'win32' ? '.cmd' : ''));
    const flags = ['--root', workspace, '--db', join(workspace, 'smoke.db')];
    assert.match(run(cli, ['--help'], workspace).stderr, /Usage:/);
    assert.match(run(cli, ['invalid-subcommand'], workspace, 1).stderr, /Usage:/);
    assert.match(run(cli, [...flags, 'run', 'node', '-e', 'console.log(42)'], workspace).stdout, /exit=0\b/);
    assert.match(run(cli, [...flags, 'run', 'node', '-e', 'process.exit(7)'], workspace, 7).stdout, /exit=7\b/);

    writeFileSync(join(workspace, 'greeter.ts'), 'export function tarballGreeter(): string { return "hello"; }\n');
    writeFileSync(join(workspace, 'emit.cjs'), `
for (let line = 1; line <= 80; line++) {
  console.log(line === 40 ? "tarballRecoveryMarker full original evidence" : "fixture output line " + line);
}
`);

    const installedCli = join(installDir, 'node_modules', pkg.name, pkg.bin[pkg.name]);
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [installedCli, ...flags],
      cwd: workspace,
      env: process.env,
    });
    const client = new Client({ name: 'cgk-tarball-smoke', version: '1.0.0' });
    try {
      await client.connect(transport);
      assert.deepEqual(client.getServerVersion(), { name: pkg.name, version: pkg.version });
      assert.match(await callText(client, 'repo_map', { query: 'tarballGreeter' }), /greeter\.ts.*tarballGreeter/);
      assert.match(await callText(client, 'symbol_outline', { file: 'greeter.ts' }), /function tarballGreeter\(\): string/);

      const summary = await callText(client, 'run_compact', { command: 'node emit.cjs' });
      const artifact = summary.match(/^artifact_id=(art_[0-9a-f]{8}) exit=0\b/);
      assert.ok(artifact, summary);
      assert.doesNotMatch(summary, /tarballRecoveryMarker/);
      const recovered = await callText(client, 'fetch_chunk', {
        artifact_id: artifact[1], query: 'tarballRecoveryMarker', context_lines: 0,
      });
      assert.match(recovered, /\*L40: tarballRecoveryMarker full original evidence/);
    } finally {
      await transport.close();
    }

    const verifiedBytes = readFileSync(tarball);
    assert.equal(createHash('sha256').update(verifiedBytes).digest('hex'), checksum, 'tarball changed during smoke test');
    if (outputDir) {
      mkdirSync(outputDir, { recursive: true });
      writeFileSync(join(outputDir, 'verified.tgz'), verifiedBytes, { flag: 'wx' });
      writeFileSync(join(outputDir, 'verified.tgz.sha256'), `${checksum}  verified.tgz\n`, { flag: 'wx' });
    }
    console.log(`Tarball smoke passed for ${pkg.name}@${pkg.version}`);
  } finally {
    rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
  }
}

const [outputDir, ...extraArgs] = process.argv.slice(2);
assert.equal(extraArgs.length, 0, 'Usage: node scripts/smoke-tarball.mjs [output-directory]');
await smoke(outputDir && resolve(outputDir));
