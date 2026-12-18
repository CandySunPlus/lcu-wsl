import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { createRequire } from 'node:module';

const cli = resolve(import.meta.dirname, '../bin/lcu-wsl');
const upstream = process.env.LCU_UPSTREAM;

test('rejects arbitrary host switches and unknown agents before Windows access', () => {
  for (const args of [['host', 'prune'], ['mcp', '--chrome', '&'], ['setup', '--agent', 'unknown'], ['unlink', '--agent', 'mcp']]) {
    assert.equal(spawnSync(cli, args).status, 2);
  }
});

// Run the shipped upstream relays against LCU's contract fixture, never a desktop.
test('independent agy and generic sessions share the install, not stdio or the refresh lock', { skip: !upstream, timeout: 20000 }, async t => {
  const home = mkdtempSync(join(tmpdir(), 'bridge user '));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const env = { HOME: home, PATH: `${home}:${process.env.PATH}`, LCU_DIAGNOSTIC_LOG: '0',
    LCU_ANTIGRAVITY_CONTROL_DIR: join(home, 'control'), LCU_FIXTURE_LOG: join(home, 'calls') };
  const run = (...args) => execFileSync(cli, args, { env, encoding: 'utf8', timeout: 6000 });
  const prefix = join(home, 'Windows prefix');
  const release = '0.17.2-0123456789ab';
  const selected = join(prefix, 'releases', release);
  const data = join(home, '.local/share/lcu/omp-wsl');
  const adapter = join(data, `windows-${release}`);
  mkdirSync(selected, { recursive: true });
  mkdirSync(adapter, { recursive: true });
  for (const name of ['lcu', 'adapters']) symlinkSync(resolve(upstream, name), join(adapter, name));
  const save = (file, value) => writeFileSync(file, JSON.stringify(value));
  const load = path => JSON.parse(readFileSync(path, 'utf8'));
  save(join(prefix, 'current.json'), { release });
  const app = 'D:\\WindowsApps\\Codex';
  save(join(selected, 'installation.json'), { platform: 'windows', architecture: 'x64', app_source: 'store',
    app, package_version: '1.2.3.4', sha256: 'a'.repeat(64) });
  save(join(home, 'store'), { app, version: '1.2.3.4' });
  const tool = (name, script) => writeFileSync(join(home, name), `#!/bin/bash\nset -eu\n${script}\n`, { mode: 0o700 });
  tool('powershell.exe', `if [[ $* == *Get-AppxPackage* ]]; then cat "$HOME/store"; else printf 'C:\\\\LCU'; fi`);
  tool('wslpath', 'echo "$HOME/Windows prefix"');
  symlinkSync(resolve(upstream, 'adapters/test/mcp-fixture.mjs'), join(home, 'fixture.mjs'));
  tool('cmd.exe', String.raw`[[ $PWD == "$HOME/Windows prefix" && $CODEX_HOME == 'C:\LCU\codex-home' ]]
[[ $1 == /d && $2 == /c && $3 == lcu.cmd ]]
echo "$*" >> "$HOME/launches"
exec node "$HOME/fixture.mjs"`);
  const generic = JSON.parse(run('setup', '--agent', 'mcp')).mcpServers.lcu;
  run('setup', '--agent', 'agy');
  const agy = load(join(home, '.gemini/config/mcp_config.json')).mcpServers.lcu;
  const sdk = createRequire(resolve(upstream, 'adapters/package.json'));
  const { Client } = sdk('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = sdk('@modelcontextprotocol/sdk/client/stdio.js');
  for (const { command, args } of [generic, agy]) {
    const client = new Client({ name: 'bridge-test', version: '1' });
    t.after(() => client.close());
    await client.connect(new StdioClientTransport({ command, args, env }), { timeout: 5000 });
    assert.deepEqual((await client.listTools()).tools.map(tool => tool.name), ['js', 'js_reset']);
    assert.match(client.getInstructions(), /Original CUA/);
    const response = await client.callTool({ name: 'js', arguments: { code: '1 + 1' },
      _meta: { 'antigravity.google/conversation_id': 'bridge' } });
    assert.ok(!response.isError, JSON.stringify(response));
  }
  assert.deepEqual(readFileSync(join(home, 'launches'), 'utf8').trim().split('\n'), ['/d /c lcu.cmd', '/d /c lcu.cmd --chrome']);
  assert.equal(JSON.parse(run('prepare', '--chrome')).at(-1), '--chrome');
});
