import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { fingerprint } from '../scripts/build.mjs';
import patches from '../scripts/patches.json' with { type: 'json' };

const cli = resolve(import.meta.dirname, '../bin/lcu-wsl');
const upstream = process.env.LCU_UPSTREAM;

test('rejects arbitrary host switches and unknown agents before Windows access', () => {
  for (const args of [['host', 'prune'], ['mcp', '--chrome', '&'], ['setup', '--agent', 'unknown'], ['unlink', '--agent', 'mcp']]) {
    assert.equal(spawnSync(cli, args).status, 2);
  }
});

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'bridge user '));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const env = { HOME: home, PATH: `${home}:${process.env.PATH}`, LCU_DIAGNOSTIC_LOG: '0',
    LCU_ANTIGRAVITY_CONTROL_DIR: join(home, 'control'), LCU_FIXTURE_LOG: join(home, 'calls') };
  const run = (...args) => execFileSync(cli, args, { env, encoding: 'utf8', timeout: 6000 });
  const prefix = join(home, 'Windows prefix');
  const release = '0.17.2-0123456789ab';
  const selected = join(prefix, 'releases', release);
  const data = join(home, '.local/share/lcu/wsl');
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
  return { env, run, prefix, home, release, data, adapter, load, save };
}

test('install and update expose a runnable command without replacing user files or links', { skip: !upstream }, t => {
  const { home, env, prefix, data } = fixture(t);
  const manage = action => {
    const result = spawnSync(process.execPath, [resolve(import.meta.dirname, '../scripts/adapter.mjs'),
      action, prefix, 'C:\\LCU', join(home, 'cmd.exe'), join(home, 'powershell.exe')], { env, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stderr;
  };
  const bin = join(home, '.local/bin');
  const link = join(bin, 'lcu-wsl');
  const launcher = join(data, 'bin/lcu-wsl');
  env.PATH = `${bin}:${env.PATH}`;
  manage('install');
  assert.equal(readlinkSync(link), launcher);
  assert.match(execFileSync('lcu-wsl', ['status'], { env, encoding: 'utf8' }), /Windows LCU: 0\.17\.2-/);
  const original = lstatSync(link);
  assert.equal(manage('update'), '');
  assert.equal(lstatSync(link).ctimeMs, original.ctimeMs);
  rmSync(link);
  manage('update');
  assert.equal(readlinkSync(link), launcher);
  rmSync(link);
  writeFileSync(link, 'personal');
  assert.match(manage('install'), /Keeping existing/);
  assert.equal(readFileSync(link, 'utf8'), 'personal');
  rmSync(link);
  symlinkSync('missing', link);
  manage('update');
  assert.equal(readlinkSync(link), 'missing');
  writeFileSync(join(bin, 'missing'), 'other');
  manage('update');
  assert.equal(readlinkSync(link), 'missing');
  assert.equal(readFileSync(link, 'utf8'), 'other');
  for (const rc of ['.bashrc', '.zshrc']) assert.equal(existsSync(join(home, rc)), false);
});

// Run the shipped upstream relays against LCU's contract fixture, never a desktop.
test('independent agy and generic sessions share the install, not stdio or the refresh lock', { skip: !upstream, timeout: 20000 }, async t => {
  const { env, run, home, load } = fixture(t);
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

test('update migrates owned pins once, preserves unlink and rejects an incomplete release', { skip: !upstream }, async t => {
  const { home, env, run, prefix, release, adapter, data, save, load } = fixture(t);
  const { prepare } = await import('../scripts/omp.mjs');
  const harness = await import(resolve(upstream, 'lcu/harness_setup.mjs'));
  const command = [join(data, 'bin/lcu-wsl'), 'host', '--chrome'];
  const current = join(data, 'current');
  const mcp = join(home, '.gemini/config/mcp_config.json');
  const hooks = join(home, '.gemini/config/hooks.json');
  const update = () => execFileSync(process.execPath, [resolve(import.meta.dirname, '../scripts/adapter.mjs'),
    'update', prefix, 'C:\\LCU', join(home, 'cmd.exe'), join(home, 'powershell.exe')], { env, encoding: 'utf8', stdio: 'pipe' });
  update();
  assert.equal(existsSync(mcp), false);
  assert.equal(existsSync(join(data, '../omp')), false);
  prepare(adapter);
  for (const profile of ['work', 'other']) {
    harness.configureOmp(home, command, join(adapter, 'bridge'), { scope: 'user', env: { ...env, OMP_PROFILE: profile } });
  }
  env.OMP_PROFILE = 'work';
  const wrapper = profile => {
    const result = execFileSync('omp', ['plugin', 'list', '--json'], { cwd: home, env: { ...env, OMP_PROFILE: profile } });
    return join(JSON.parse(result).npm.find(item => item.name === 'lcu-computer-use').path, 'index.ts');
  };
  const work = wrapper('work');
  const other = wrapper('other');
  harness.configureAntigravity(home, command, process.execPath, adapter);
  rmSync(current);
  update();
  assert.match(readFileSync(work, 'utf8'), /current\/bridge/);
  assert.ok(readFileSync(other, 'utf8').includes(release));
  assert.equal(load(mcp).mcpServers.lcu.args[0], join(current, 'adapters/antigravity.mjs'));
  assert.match(load(hooks).lcu.Stop[0].command, /current\/adapters/);
  const times = () => [work, other, mcp, hooks].map(path => statSync(path).mtimeMs);
  const before = times();
  const next = '0.17.2-aaaaaaaaaaaa';
  const target = join(data, `windows-${next}`);
  mkdirSync(target);
  symlinkSync(join(prefix, 'releases', release), join(prefix, 'releases', next));
  save(join(prefix, 'current.json'), { release: next });
  assert.throws(update, /Missing LCU adapter file/);
  assert.equal(readlinkSync(current), `windows-${release}`);
  for (const name of ['adapters', 'lcu']) symlinkSync(resolve(upstream, name), join(target, name));
  update();
  assert.equal(readlinkSync(current), `windows-${next}`);
  assert.deepEqual(times(), before);
  run('unlink', '--agent', 'omp');
  run('unlink', '--agent', 'agy');
  update();
  assert.equal(existsSync(work), false);
  assert.equal(load(mcp).mcpServers.lcu, undefined);
  assert.ok(existsSync(other));
});

test('update relocates a Store installation and re-registers existing stable OMP and agy paths', { skip: !upstream }, async t => {
  const { home, env, run, prefix, release, data, load, save } = fixture(t);
  const harness = await import(resolve(upstream, 'lcu/harness_setup.mjs'));
  const { prepare } = await import('../scripts/omp.mjs');
  const old = join(data, '../omp-wsl');
  const windows = join(home, 'LCU-OMP-WSL');
  renameSync(data, old);
  renameSync(prefix, windows);
  writeFileSync(join(windows, '.lcu-install'), '');
  mkdirSync(join(windows, 'codex-home'));
  writeFileSync(join(windows, 'codex-home/state'), 'preserve');
  symlinkSync(resolve(upstream, 'adapters'), join(windows, 'releases', release, 'adapters'));
  symlinkSync(`windows-${release}`, join(old, 'current'));
  mkdirSync(join(old, 'bin'));
  writeFileSync(join(old, 'bin/lcu-wsl'), 'old');
  const command = [join(old, 'bin/lcu-wsl'), 'host', '--chrome'];
  prepare(join(old, 'current'));
  harness.configureOmp(home, command, join(old, 'current/bridge'), { scope: 'user', env });
  harness.configureAntigravity(home, command, process.execPath, join(old, 'current'));
  const zip = join(windows, 'releases', release, 'wsl.zip');
  const tag = 'v0.17.2';
  const sha256 = createHash('sha256').update('archive').digest('hex');
  writeFileSync(zip, 'archive');
  writeFileSync(`${zip}.sha256`, sha256);
  save(`${zip}.build.json`, { repo: 'amontlabs/lcu', tag, sha256, commit: 'a'.repeat(40),
    fingerprint: fingerprint(tag), patches: patches.map(p => ({ ...p, result: 'applied' })) });
  writeFileSync(join(home, 'gh'), `#!/bin/bash\necho ${tag}\n`, { mode: 0o700 });
  writeFileSync(join(home, 'powershell.exe'), String.raw`#!/bin/bash
case "$*" in
  *Get-CimInstance*) [[ ! -e "$HOME/busy" ]] ;;
  *Get-AppxPackage*) cat "$HOME/store" ;;
  *LCU-WSL*) printf 'C:\\LCU-WSL' ;;
  *) exit 1 ;;
esac`);
  writeFileSync(join(home, 'wslpath'), '#!/bin/bash\necho "$HOME/LCU-WSL"\n');
  writeFileSync(join(home, 'cmd.exe'), String.raw`#!/bin/bash
set -eu
[[ $PWD == "$HOME/LCU-WSL" && $CODEX_HOME == 'C:\LCU-WSL\codex-home' ]]
if [[ $4 == --version ]]; then echo "$PWD"; exit; fi
echo "$*" >> "$HOME/launches"
exec node "$HOME/fixture.mjs"`);
  const update = () => run('update');
  writeFileSync(join(home, 'busy'), '');
  assert.throws(update);
  assert.ok(existsSync(old) && existsSync(windows));
  rmSync(join(home, 'busy'));
  assert.ok(update().includes(join(home, 'LCU-WSL')));
  assert.equal(readlinkSync(join(home, '.local/bin/lcu-wsl')), join(data, 'bin/lcu-wsl'));
  assert.equal(existsSync(old), false);
  assert.equal(existsSync(windows), false);
  assert.equal(readFileSync(join(home, 'LCU-WSL/codex-home/state'), 'utf8'), 'preserve');
  const server = load(join(home, '.gemini/config/mcp_config.json')).mcpServers.lcu;
  assert.equal(server.args[0], join(data, 'current/adapters/antigravity.mjs'));
  assert.equal(server.args[1], join(data, 'bin/lcu-wsl'));
  const plugin = JSON.parse(execFileSync('omp', ['plugin', 'list', '--json'], { cwd: home, env })).npm.find(item => item.name === 'lcu-computer-use');
  const wrapper = readFileSync(join(plugin.path, 'index.ts'), 'utf8');
  assert.ok(wrapper.includes('../../wsl/current/bridge'));
  assert.ok(wrapper.includes(server.args[1]));
  update();
  assert.equal(readFileSync(join(home, 'launches'), 'utf8').trim(), '/d /c lcu.cmd --chrome');
});
