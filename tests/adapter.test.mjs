import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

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
    platform: 'windows', app: `${windows}\\apps\\${digest}\\app`, sha256: digest, ...fields,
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

test('an in-place installation, a mismatched copy or an unsafe pointer blocks cleanup', t => {
  const { data, prefix, run, save, install } = fixture(t);
  const old = join(data, 'windows-0.15.0-333333333333');
  mkdirSync(old);
  for (const fields of [{ app_source: 'store', app: 'D:\\WindowsApps\\Codex' }, { sha256: 'b'.repeat(64) }]) {
    install(fields);
    assert.match(run().stderr, /Expected a private Windows runtime/);
    assert.ok(existsSync(old));
  }
  save(join(prefix, 'current.json'), { release: `../${current}` });
  assert.match(run().stderr, /Invalid LCU release pointer/);
  assert.ok(existsSync(old));
});
