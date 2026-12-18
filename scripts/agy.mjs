import { lstatSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { previousData } from './layout.mjs';

const node = realpathSync(process.execPath);
const events = { SessionStart: 10, PreInvocation: 30, Stop: 60 };
const release = /^(?:current|windows-\d+\.\d+\.\d+-[a-f0-9]{12})$/;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function read(path) {
  for (let dir = dirname(path); dir !== dirname(dir); dir = dirname(dir)) {
    if (lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`Refusing symlink: ${dir}`);
  }
  const file = lstatSync(path, { throwIfNoEntry: false });
  if (!file) return { path, config: {} };
  if (!file.isFile()) throw new Error(`Expected a regular file: ${path}`);
  const before = readFileSync(path, 'utf8');
  const config = before ? JSON.parse(before.replace(/^\uFEFF/, '')) : {};
  if (!object(config)) throw new Error(`Expected an Antigravity configuration object: ${path}`);
  return { path, config, before, mode: file.mode & 0o777 };
}

function files(home) {
  const root = join(home, '.gemini/config');
  return { mcp: read(join(root, 'mcp_config.json')), hooks: read(join(root, 'hooks.json')) };
}

// Match a complete upstream shell word, never a substring of a user command.
function word(path) {
  return /^[\w@%+=:,./-]+$/.test(path) ? path : `'${path.replaceAll("'", "'\"'\"'")}'`;
}

function inspect({ home, data, command }) {
  const { mcp, hooks } = files(home);
  const servers = mcp.config.mcpServers;
  const entry = hooks.config.lcu;
  if (servers !== undefined && !object(servers)) throw new Error(`Invalid mcpServers: ${mcp.path}`);
  if (entry !== undefined && !object(entry)) throw new Error(`Invalid lcu hooks: ${hooks.path}`);

  const server = servers?.lcu;
  const relay = server?.args?.[0];
  const folder = typeof relay === 'string' && basename(dirname(dirname(relay)));
  const legacy = typeof relay === 'string' && relay.startsWith(`${previousData(data)}/`);
  if (legacy) {
    data = previousData(data);
    command = [join(data, 'bin/lcu-wsl'), ...command.slice(1)];
  }
  const executable = server?.command ?? node;
  // Node may have moved since setup (for example after an nvm upgrade).
  if (server !== undefined && (!release.test(folder) || relay !== join(data, folder, 'adapters/antigravity.mjs') ||
      typeof executable !== 'string' || !(executable === node || /^\/.*\/node(js)?$/.test(executable)) ||
      !isDeepStrictEqual(server, { command: executable, args: [relay, ...command], timeoutSeconds: 3600 }))) {
    return { conflict: mcp.path };
  }

  let linked = server !== undefined;
  let changed = false;
  for (const [event, timeout] of Object.entries(events)) {
    const handlers = entry?.[event] === undefined ? [] : entry[event];
    if (!Array.isArray(handlers) || !handlers.every(object)) throw new Error(`Invalid ${event} hooks: ${hooks.path}`);
    const kept = [];
    for (const handler of handlers) {
      const text = handler.command;
      if (typeof text !== 'string' || !/(^|[\\/])adapters[\\/]antigravity\.mjs\b/.test(text)) {
        kept.push(handler);
        continue;
      }
      // A missing server can leave orphaned hooks. Only remove exact bridge commands.
      const name = text.match(/(current|windows-\d+\.\d+\.\d+-[a-f0-9]{12})\/adapters\/antigravity\.mjs'? --hook$/)?.[1];
      if (!name) return { conflict: hooks.path };
      const path = join(data, name, 'adapters/antigravity.mjs');
      const expected = `${word(executable)} ${word(path)} --hook`;
      if (!isDeepStrictEqual(handler, { type: 'command', command: expected, timeout })) return { conflict: hooks.path };
      if (path !== relay) linked = false;
    }
    if (handlers.length - kept.length !== 1) linked = false;
    if (kept.length === handlers.length) continue;
    changed = true;
    if (kept.length) entry[event] = kept;
    else delete entry[event];
  }
  if (changed && !Object.keys(entry).length) delete hooks.config.lcu;
  if (server) delete servers.lcu;
  return { linked, folder, legacy, mcp: server && mcp, hooks: changed && hooks };
}

function owned(ctx) {
  const state = inspect(ctx);
  if (state.conflict) throw new Error(`Refusing to change an unowned Antigravity lcu entry: ${state.conflict}`);
  return state;
}

export function setup(ctx) {
  owned(ctx);
  ctx.harness.configureAntigravity(ctx.home, ctx.command, node, ctx.adapter, { scope: 'user' });
}

export function status(ctx) {
  return inspect(ctx).linked === true;
}

export function needsMigration(ctx) {
  const { linked, folder, legacy } = inspect(ctx);
  return linked && (legacy || folder !== 'current');
}

export function referenced({ home }) {
  const { mcp, hooks } = files(home);
  const names = new Set();
  for (const { config } of [mcp, hooks]) {
    for (const name of JSON.stringify(config).match(/\bwindows-\d+\.\d+\.\d+-[a-f0-9]{12}\b/g) ?? []) names.add(name);
  }
  return [...names];
}

export function unlink(ctx) {
  const { mcp, hooks } = owned(ctx);
  if (!mcp && !hooks) return;
  const stage = mkdtempSync(join(dirname((mcp || hooks).path), '.lcu-unlink-'));
  try {
    const changes = [hooks, mcp].filter(Boolean);
    for (const { path, config, mode } of changes) {
      writeFileSync(join(stage, basename(path)), `${JSON.stringify(config, null, 2)}\n`, { mode });
    }
    for (const { path, before } of changes) {
      if (read(path).before !== before) throw new Error(`File changed during unlink: ${path}`);
      renameSync(join(stage, basename(path)), path);
    }
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
