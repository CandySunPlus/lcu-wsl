import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { referenced, setup, status, unlink } from '../scripts/agy.mjs';

const release = 'windows-0.17.2-123456789abc';
const other = 'windows-0.17.1-111111111111';
const local = { type: 'command', command: 'personal-tool --hook' };
const unrelated = { mcpServers: { custom: { command: 'mine' } }, preferences: { enabled: true } };
const personal = { custom: { Stop: [local] }, lcu: { Stop: [local], AnotherEvent: [local] } };
const load = path => JSON.parse(readFileSync(path, 'utf8'));
const save = (path, value) => writeFileSync(path, JSON.stringify(value));

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), "agy user's home-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const root = join(home, '.gemini/config');
  mkdirSync(root, { recursive: true });
  const data = join(home, '.local/share/lcu/omp-wsl');
  const command = [join(data, 'bin/lcu-wsl'), 'host', '--chrome'];
  const mcp = join(root, 'mcp_config.json');
  const hooks = join(root, 'hooks.json');
  save(mcp, unrelated);
  save(hooks, personal);
  return { ctx: { home, data, command }, mcp, hooks };
}

function registration(t) {
  const files = fixture(t);
  const { ctx, mcp, hooks } = files;
  const relay = join(ctx.data, release, 'adapters/antigravity.mjs');
  const config = load(mcp);
  config.mcpServers.lcu = { command: '/old/bin/node', args: [relay, ...ctx.command], timeoutSeconds: 3600 };
  save(mcp, config);
  const entries = load(hooks);
  for (const [event, timeout] of Object.entries({ SessionStart: 10, PreInvocation: 30, Stop: 60 })) {
    (entries.lcu[event] ??= []).push({ type: 'command', command: `/old/bin/node '${relay.replaceAll("'", "'\"'\"'")}' --hook`, timeout });
  }
  save(hooks, entries);
  return files;
}

test('agy unlink works offline, preserving other servers and handlers within the same event', t => {
  const { ctx, mcp, hooks } = registration(t);
  assert.equal(status(ctx), true);
  assert.deepEqual(referenced(ctx), [release]);
  unlink(ctx);
  assert.deepEqual(load(mcp), unrelated);
  assert.deepEqual(load(hooks), personal);
  assert.equal(status(ctx), false);
  assert.deepEqual(referenced(ctx), []);
  unlink(ctx);
  assert.deepEqual(load(hooks), personal);
});

test('agy refuses a foreign server or hook before modifying either file', t => {
  const { ctx, mcp, hooks } = registration(t);
  const config = load(mcp);
  const handlers = load(hooks);
  for (const path of [mcp, hooks]) {
    const foreign = load(path);
    if (path === mcp) foreign.mcpServers.lcu.args[1] = '/another/lcu';
    else foreign.lcu.Stop.push({ type: 'command', command: 'node /other/adapters/antigravity.mjs --hook' });
    save(path, foreign);
    assert.equal(status(ctx), false);
    assert.throws(() => setup(ctx), /unowned/);
    assert.throws(() => unlink(ctx), /unowned/);
    assert.deepEqual(load(mcp), path === mcp ? foreign : config);
    assert.deepEqual(load(hooks), path === hooks ? foreign : handlers);
    save(mcp, config);
    save(hooks, handlers);
  }
});

test('incomplete agy registration protects both releases during pruning', t => {
  const { ctx, hooks } = registration(t);
  const config = load(hooks);
  delete config.lcu.Stop;
  config.lcu.SessionStart[0].command = config.lcu.SessionStart[0].command.replace(release, other);
  save(hooks, config);
  assert.equal(status(ctx), false);
  assert.deepEqual(referenced(ctx).sort(), [other, release]);
});

test('agy rejects linked config files without touching the other config', t => {
  const { ctx, mcp, hooks } = registration(t);
  const original = load(mcp);
  rmSync(hooks);
  symlinkSync(mcp, hooks);
  assert.throws(() => unlink(ctx), /regular file/);
  assert.deepEqual(load(mcp), original);
});

const upstream = process.env.LCU_UPSTREAM;
test('upstream Antigravity setup is repeatable and reversible without changing permissions', { skip: !upstream }, async t => {
  const { ctx, mcp, hooks } = fixture(t);
  const harness = await import(pathToFileURL(join(upstream, 'lcu/harness_setup.mjs')));
  const adapter = join(ctx.data, release);
  mkdirSync(adapter, { recursive: true });
  symlinkSync(join(upstream, 'adapters'), join(adapter, 'adapters'));
  for (let i = 0; i < 2; i++) {
    setup({ ...ctx, harness, adapter });
    assert.equal(status(ctx), true);
    assert.deepEqual(load(mcp).mcpServers.lcu, {
      command: realpathSync(process.execPath), args: [join(adapter, 'adapters/antigravity.mjs'), ...ctx.command], timeoutSeconds: 3600,
    });
  }
  unlink(ctx);
  assert.deepEqual(load(mcp), unrelated);
  assert.deepEqual(load(hooks), personal);
});
