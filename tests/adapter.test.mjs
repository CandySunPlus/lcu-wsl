import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { matches, selection, updateNeeded, withRollback } from '../scripts/store.mjs';

const script = fileURLToPath(new URL('../scripts/adapter.mjs', import.meta.url));
const windows = 'C:\\Local App Data\\LCU-OMP-WSL';
const current = '0.17.0-123456789abc';
const digest = 'a'.repeat(64);

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'lcu-wsl-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const data = join(home, '.local/share/lcu/omp-wsl');
  const prefix = join(home, 'Windows prefix');
  const selected = join(prefix, 'releases', current);
  const save = (path, object) => writeFileSync(path, JSON.stringify(object));
  mkdirSync(selected, { recursive: true });
  mkdirSync(data, { recursive: true });
  save(join(prefix, 'current.json'), { release: current });
  const install = fields => save(join(selected, 'installation.json'), {
    platform: 'windows', architecture: 'x64', app_source: 'store', app: 'D:\\WindowsApps\\OpenAI.Codex',
    package_version: '26.1209.2770.0', sha256: digest, ...fields,
  });
  install({});
  const run = () => spawnSync(process.execPath, [script, 'prune', prefix, windows], { env: { HOME: home }, encoding: 'utf8' });
  return { data, prefix, save, run, install };
}

test('cleanup keeps other profiles, retained releases, unrelated files and links', t => {
  const { data, prefix, run } = fixture(t);
  const other = 'windows-0.16.1-111111111111';
  const retained = '0.16.2-222222222222';
  const unused = 'windows-0.15.0-333333333333';
  const link = 'windows-0.15.0-444444444444';
  const profile = join(data, '../omp/user-0123456789abcdef');
  mkdirSync(profile, { recursive: true });
  writeFileSync(join(profile, 'index.ts'), `import lcu from '../../omp-wsl/${other}/wsl/adapters/pi/index.ts';`);
  mkdirSync(join(prefix, 'releases', retained));
  const keep = [`windows-${current}`, `windows-${retained}`, other, 'personal'];
  for (const name of [...keep, unused]) mkdirSync(join(data, name));
  symlinkSync(join(data, 'personal'), join(data, link));
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(join(data, unused)), false);
  for (const name of [...keep, link]) assert.ok(existsSync(join(data, name)), name);
});

test('a private installation, invalid digest or unsafe pointer blocks cleanup', t => {
  const { data, prefix, run, save, install } = fixture(t);
  const old = join(data, 'windows-0.15.0-333333333333');
  mkdirSync(old);
  for (const fields of [{ app_source: undefined, app: `${windows}\\apps\\${digest}\\app` }, { sha256: 'invalid' }]) {
    install(fields);
    assert.match(run().stderr, /Expected a Store installation/);
    assert.ok(existsSync(old));
  }
  save(join(prefix, 'current.json'), { release: `../${current}` });
  assert.match(run().stderr, /Invalid LCU release pointer/);
  assert.ok(existsSync(old));
});

test('Store updates and volume moves trigger adaptation, but path case changes do not', t => {
  const { prefix } = fixture(t);
  const { descriptor } = selection(prefix);
  const registered = { version: descriptor.package_version, app: descriptor.app.toLowerCase() };
  assert.equal(matches(descriptor, registered), true);
  assert.equal(matches(descriptor, { ...registered, version: '26.1210.1.0' }), false);
  assert.equal(matches(descriptor, { ...registered, app: 'E:\\WindowsApps\\OpenAI.Codex' }), false);
  assert.equal(matches({ ...descriptor, app_source: undefined }, registered), false);
});

test('update skips a usable stable install, repairs a bad cache, and never downgrades', t => {
  const { prefix } = fixture(t);
  const active = selection(prefix);
  const zip = join(active.selected, 'wsl.zip');
  writeFileSync(zip, 'archive');
  writeFileSync(`${zip}.sha256`, createHash('sha256').update('archive').digest('hex'));
  assert.equal(updateNeeded(active, 'v0.17.0'), false);
  assert.equal(updateNeeded(active, 'v0.17.1'), true);
  assert.equal(updateNeeded(null, 'v0.17.0'), true);
  assert.throws(() => updateNeeded(active, 'v0.9.9'), /downgrade/);
  assert.throws(() => updateNeeded(active, 'v0.18.0-beta'), /stable/);
  writeFileSync(zip, 'corrupt');
  assert.equal(updateNeeded(active, 'v0.17.0'), true);
});

test('a failed compatibility check restores the launcher and original selection', async t => {
  const { prefix } = fixture(t);
  const launcher = join(prefix, 'lcu.cmd');
  const module = join(prefix, 'windows_launcher.mjs');
  writeFileSync(launcher, 'old launcher');
  await assert.rejects(withRollback(prefix, async () => {
    writeFileSync(launcher, 'new launcher');
    writeFileSync(module, 'new module');
    writeFileSync(join(prefix, 'current.json'), '{}');
    throw new Error('incompatible host');
  }), /incompatible host/);
  assert.equal(selection(prefix).release, current);
  assert.equal(readFileSync(launcher, 'utf8'), 'old launcher');
  assert.equal(existsSync(module), false);
});
