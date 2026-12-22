import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { matches, selection, updateNeeded, withRollback } from '../scripts/store.mjs';
import { applyPatches, fingerprint } from '../scripts/build.mjs';
import { migrate, previousData } from '../scripts/layout.mjs';
import patches from '../scripts/patches.json' with { type: 'json' };

const script = fileURLToPath(new URL('../scripts/adapter.mjs', import.meta.url));
const windows = 'C:\\Local App Data\\LCU-WSL';
const current = '0.17.0-123456789abc';
const digest = 'a'.repeat(64);

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'lcu-wsl-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const data = join(home, '.local/share/lcu/wsl');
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

function cachedBuild(t, plan = patches) {
  const { prefix, save } = fixture(t);
  const active = selection(prefix);
  const zip = join(active.selected, 'wsl.zip');
  const sha256 = createHash('sha256').update('archive').digest('hex');
  writeFileSync(zip, 'archive');
  writeFileSync(`${zip}.sha256`, sha256);
  const tag = 'v0.17.0';
  const info = { tag, repo: 'amontlabs/lcu', commit: 'b'.repeat(40), sha256, fingerprint: fingerprint(tag, plan),
    patches: plan.map((patch, i) => ({ ...patch, result: i === 0 ? 'included' : 'applied' })) };
  const receipt = `${zip}.build.json`;
  save(receipt, info);
  const manage = (...args) => spawnSync(process.execPath, [script, ...args], {
    env: { HOME: join(prefix, '..'), PATH: '' }, encoding: 'utf8',
  });
  return { active, zip, receipt, info, manage, prefix };
}

test('update skips a usable stable install, repairs a bad cache, and never downgrades', t => {
  const { active, zip, manage, prefix } = cachedBuild(t);
  assert.equal(manage('plan', prefix, windows, 'cmd', 'ps', 'v0.17.0', '--rebuild').stdout.trim(), 'build');
  assert.throws(() => updateNeeded(active, 'v0.9.9', true), /downgrade/);
  assert.equal(updateNeeded(active, 'v0.17.0'), false);
  assert.equal(updateNeeded(active, 'v0.17.1'), true);
  assert.equal(updateNeeded(null, 'v0.17.0'), true);
  assert.throws(() => updateNeeded(active, 'v0.9.9'), /downgrade/);
  assert.throws(() => updateNeeded(active, 'v0.18.0-beta'), /stable/);
  writeFileSync(zip, 'corrupt');
  assert.equal(updateNeeded(active, 'v0.17.0'), true);
});

test('same-version update detects changed fork pins; status reports the installed plan', t => {
  const old = patches.map(p => p.purpose === 'Inlined native-pipe host' ? { ...p, repo: 'CandySunPlus/lcu', commit: 'c'.repeat(40) } : p);
  const { active, manage, prefix } = cachedBuild(t, old);
  assert.equal(updateNeeded(active, 'v0.17.0'), true);
  const status = manage('status', prefix);
  assert.equal(status.status, 0, status.stderr);
  assert.match(status.stdout, /patch plan changed/);
  assert.match(status.stdout, /included: Windows CLI getter/);
  assert.match(status.stdout, /applied: Inlined native-pipe host \(CandySunPlus\/lcu@c{40}\)/);
});

test('legacy, corrupt and mismatched records do not claim the current patches', t => {
  const { active, manage, prefix, receipt, info } = cachedBuild(t);
  for (const record of [JSON.stringify({ ...info, sha256: '0'.repeat(64) }), '{', null]) {
    if (record === null) rmSync(receipt);
    else writeFileSync(receipt, record);
    assert.equal(updateNeeded(active, info.tag), true);
    assert.match(manage('status', prefix).stdout, /provenance unknown/);
  }
});

test('a fix already provided by upstream skips its fork fetch even without a git checkout', t => {
  const { prefix } = fixture(t);
  mkdirSync(join(prefix, 'lcu'));
  writeFileSync(join(prefix, 'lcu/file.mjs'), 'export const fixed = true;');
  const patch = { repo: 'example/lcu', commit: 'd'.repeat(40), contains: { 'lcu/file.mjs': 'fixed = true' } };
  assert.equal(applyPatches(prefix, [patch])[0].result, 'included');
  assert.throws(() => applyPatches(prefix, [{ ...patch, commit: 'main' }]), /Invalid patch/);
});

test('layout migration refuses conflicts, restores both names on failure and preserves the isolated home', async t => {
  const { data, prefix } = fixture(t);
  const old = previousData(data);
  const target = join(prefix, '../LCU-WSL');
  const source = join(prefix, '../LCU-OMP-WSL');
  const paths = [target, windows];
  mkdirSync(join(old, 'bin'), { recursive: true });
  writeFileSync(join(old, 'bin/lcu-wsl'), 'launcher');
  await assert.rejects(migrate(data, paths, assert.fail), /Refusing to merge/);
  rmSync(data, { recursive: true });
  symlinkSync(prefix, source);
  await assert.rejects(migrate(data, paths, assert.fail), /redirected/);
  rmSync(source);
  renameSync(prefix, source);
  await assert.rejects(migrate(data, paths, assert.fail), /managed Store/);
  writeFileSync(join(source, '.lcu-install'), '');
  mkdirSync(join(source, 'codex-home'));
  writeFileSync(join(source, 'codex-home/data'), 'preserved');
  mkdirSync(target);
  await assert.rejects(migrate(data, paths, assert.fail), /Refusing to merge/);
  rmSync(target, { recursive: true });
  await assert.rejects(migrate(data, paths, () => {
    assert.equal(readFileSync(join(target, 'codex-home/data'), 'utf8'), 'preserved');
    assert.equal(readFileSync(join(data, 'bin/lcu-wsl'), 'utf8'), 'launcher');
    throw new Error('failed handshake');
  }), /failed handshake/);
  assert.equal(readFileSync(join(source, 'codex-home/data'), 'utf8'), 'preserved');
  assert.ok(existsSync(old));
  assert.ok(!existsSync(target) && !existsSync(data));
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
