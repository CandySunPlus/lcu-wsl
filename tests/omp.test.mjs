import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { needsMigration, prepare, referenced, setup, status, unlink } from '../scripts/omp.mjs';

const upstream = process.env.LCU_UPSTREAM;
const release = 'windows-0.17.2-0123456789ab';

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'lcu omp '));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const data = join(home, '.local/share/lcu/omp-wsl');
  const command = [join(data, 'bin/lcu-wsl'), 'host', '--chrome'];
  return { home, data, command, adapter: join(data, release) };
}

test('prune retains adapters used by other profiles, including older wrappers', t => {
  const ctx = fixture(t);
  const other = 'windows-0.16.0-123456789abc';
  for (const [id, version] of [['0123456789abcdef', release], ['fedcba9876543210', other]]) {
    const dir = join(ctx.data, '../omp', `user-${id}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.ts'), `import lcu from '../../omp-wsl/${version}/wsl/adapters/pi/index.ts';`);
  }
  assert.deepEqual(referenced(ctx).sort(), [other, release]);
});

test('native links are profile-specific and a same-name foreign plugin survives', { skip: !upstream }, async t => {
  const ctx = fixture(t);
  const env = process.env;
  t.after(() => { process.env = env; });
  process.env = { HOME: ctx.home, PATH: env.PATH, OMP_PROFILE: 'work' };
  ctx.harness = await import(resolve(upstream, 'lcu/harness_setup.mjs'));
  prepare(ctx.adapter);
  setup(ctx);
  assert.equal(needsMigration(ctx), true);
  assert.equal(status(ctx), true);
  process.env.OMP_PROFILE = 'personal';
  assert.equal(status(ctx), false);
  setup(ctx);
  unlink(ctx);
  assert.equal(status(ctx), false);
  process.env.OMP_PROFILE = 'work';
  assert.equal(status(ctx), true);
  unlink(ctx);

  const foreign = join(ctx.home, 'other package');
  mkdirSync(foreign);
  writeFileSync(join(foreign, 'package.json'), JSON.stringify({
    name: 'lcu-computer-use', version: '1.0.0', omp: { extensions: ['./index.ts'] },
  }));
  writeFileSync(join(foreign, 'index.ts'), 'export default () => {};');
  const plugin = (...args) => execFileSync('omp', ['plugin', ...args], { cwd: ctx.home, encoding: 'utf8' });
  plugin('link', foreign);
  assert.equal(status(ctx), false);
  assert.throws(() => unlink(ctx), /unrelated OMP plugin/);
  assert.throws(() => setup(ctx), /unrelated OMP plugin/);
  assert.ok(JSON.parse(plugin('list', '--json')).npm.some(entry => entry.name === 'lcu-computer-use'));
});
