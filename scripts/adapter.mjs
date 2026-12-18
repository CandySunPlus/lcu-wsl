import { execFileSync } from 'node:child_process';
import { closeSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readlinkSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as agy from './agy.mjs';
import * as omp from './omp.mjs';
import { buildInfo, fingerprint } from './build.mjs';
import { legacyPaths, migrate, previousData } from './layout.mjs';
import { checkTools, ensureStore, isStore, launchCommand, selection, updateNeeded } from './store.mjs';

const [action, ...args] = process.argv.slice(2);
const paths = args.slice(0, 4);
const [prefix] = paths;
const home = homedir();
const root = join(home, '.local/share/lcu/wsl');
const data = action === 'status' && existsSync(previousData(root)) ? previousData(root) : root;
const launcher = join(data, 'bin/lcu-wsl');
const ctx = { home, data, command: [launcher, 'host', '--chrome'] };
const agents = { omp, agy };
const current = join(data, 'current');
const generation = /^windows-\d+\.\d+\.\d+-[a-f0-9]{12}$/;

function currentTarget() {
  const entry = lstatSync(current, { throwIfNoEntry: false });
  if (!entry) return null;
  const target = entry.isSymbolicLink() && readlinkSync(current);
  if (!generation.test(target)) throw new Error(`Refusing to replace an unmanaged path: ${current}`);
  return target;
}

// The refresh lock covers staging and rename, never a client's live MCP session.
function activate(adapter) {
  const target = basename(adapter);
  const previous = currentTarget();
  for (const file of ['adapters/pi/index.ts', 'adapters/antigravity.mjs', 'adapters/mcp.mjs', 'lcu/harness_setup.mjs']) {
    if (!existsSync(join(adapter, file))) throw new Error(`Missing LCU adapter file: ${file}`);
  }
  omp.prepare(adapter);
  publishManager();
  if (previous === target) return;
  const stage = mkdtempSync(join(data, '.switch-'));
  try {
    symlinkSync(target, join(stage, 'next'));
    renameSync(join(stage, 'next'), current);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

async function link(name) {
  const harness = await import(pathToFileURL(join(current, 'lcu/harness_setup.mjs')));
  await agents[name].setup({ ...ctx, adapter: current, harness });
  console.log(`Linked ${name} with Chrome. Restart the client.`);
}

function linkCommand() {
  const bin = join(home, '.local/bin');
  const path = join(bin, 'lcu-wsl');
  try {
    mkdirSync(bin, { recursive: true });
    // Create exclusively: even a dangling link belongs to the user.
    symlinkSync(launcher, path);
  } catch (error) {
    if (error.code === 'EEXIST' && error.syscall === 'symlink') {
      if (lstatSync(path).isSymbolicLink() && resolve(bin, readlinkSync(path)) === launcher) return;
      console.error(`Keeping existing ${path}. Use ${launcher} instead.`);
      return;
    }
    console.error(`Could not create ${path}: ${error.message}. Use ${launcher} instead.`);
  }
}

// Client registrations must survive moving or deleting the source checkout.
function publishManager() {
  const root = dirname(import.meta.dirname);
  if (root === data) return;
  const stage = mkdtempSync(join(data, '.manager-'));
  try {
    for (const dir of ['scripts', 'bin']) mkdirSync(join(data, dir), { recursive: true });
    for (const file of ['build-windows.sh', 'patches.json', 'build.mjs', 'layout.mjs', 'store.mjs', 'omp.mjs', 'agy.mjs', 'mcp.mjs', 'adapter.mjs', 'lcu-wsl']) {
      const name = join(file === 'lcu-wsl' ? 'bin' : 'scripts', file);
      copyFileSync(join(root, name), join(stage, file));
      renameSync(join(stage, file), join(data, name));
    }
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

async function prune() {
  const keep = new Set(readdirSync(join(prefix, 'releases')).map(name => `windows-${name}`));
  keep.add(currentTarget());
  for (const agent of Object.values(agents)) {
    for (const ref of await agent.referenced(ctx)) keep.add(ref);
  }
  for (const entry of readdirSync(data, { withFileTypes: true })) {
    if (!entry.isDirectory() || !generation.test(entry.name) || keep.has(entry.name)) continue;
    rmSync(join(data, entry.name), { recursive: true });
    console.log(`Removed unused WSL adapter ${entry.name}`);
  }
}

function cache({ release, selected }) {
  const adapter = join(data, `windows-${release}`);
  if (existsSync(adapter)) return adapter;
  const stage = mkdtempSync(join(data, '.adapter-'));
  try {
    // Transfer one stream instead of copying every npm dependency individually over DrvFS.
    const archive = join(stage, 'adapter.tar');
    const fd = openSync(archive, 'wx');
    try {
      execFileSync('/mnt/c/Windows/System32/tar.exe', ['-cf', '-', 'adapters', 'lcu'],
        { cwd: selected, stdio: ['ignore', fd, 'inherit'] });
    } finally {
      closeSync(fd);
    }
    execFileSync('tar', ['-xf', archive], { cwd: stage });
    rmSync(archive);
    renameSync(stage, adapter);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
  return adapter;
}

async function configure(active) {
  const adapter = cache(active);
  const agent = args[4];
  if (action === 'cache') {
    if (currentTarget() !== basename(adapter)) activate(adapter);
    return console.log(adapter);
  }
  if (action === 'doctor') {
    if (agent && agent !== 'mcp' && !await agents[agent].status(ctx)) throw new Error(`${agent} is not linked to lcu-wsl.`);
    const command = agent === 'mcp'
      ? [process.execPath, join(import.meta.dirname, 'mcp.mjs'), adapter, ...paths.slice(0, 3)]
      : launchCommand(paths);
    await checkTools(adapter, command, prefix);
    console.log(`LCU ${active.release}: js and js_reset available.`);
    return;
  }
  activate(adapter);
}

function showBuild() {
  if (!prefix) return console.log('Windows LCU: unavailable');
  if (!existsSync(join(prefix, 'current.json'))) return console.log('Windows LCU: not installed');
  const { release, selected } = selection(prefix);
  console.log(`Windows LCU: ${release}`);
  const info = buildInfo(join(selected, 'wsl.zip'), `v${release.split('-')[0]}`);
  if (!info) return console.log('Build provenance unknown. Run lcu-wsl update to rebuild.');
  console.log(`Source: ${info.repo} ${info.tag} @ ${info.commit}`);
  const changed = info.fingerprint !== fingerprint(info.tag);
  console.log(`Build: ${info.fingerprint}${changed ? ' (patch plan changed; run update)' : ''}`);
  for (const { purpose, repo, commit, result } of info.patches) {
    console.log(`  ${result}: ${purpose} (${repo}@${commit})`);
  }
}

if (action === 'status') {
  showBuild();
  for (const [name, agent] of Object.entries(agents)) {
    console.log(`${name}: ${await agent.status(ctx) ? 'linked' : 'not linked'}`);
  }
  console.log(`mcp: ${existsSync(launcher) ? launcher + ' mcp' : 'not installed'} (client-managed)`);
} else if (action === 'unlink') {
  await agents[args[0]].unlink(ctx);
} else if (action === 'plan') {
  const [oldPrefix] = legacyPaths(paths);
  const installed = existsSync(oldPrefix) ? oldPrefix : prefix;
  const active = existsSync(join(installed, 'current.json')) ? selection(installed) : null;
  console.log(updateNeeded(active, args[4], args[5] === '--rebuild') ? 'build' : 'current');
} else if (action === 'prune') {
  if (!isStore(selection(prefix).descriptor)) throw new Error('Expected a Store installation.');
  await prune();
} else if (action === 'host' || action === 'prepare') {
  await ensureStore(paths, undefined, active => {
    if (currentTarget() !== `windows-${active.release}`) activate(cache(active));
  });
  if (action === 'prepare') console.log(JSON.stringify(launchCommand(paths, args[4] === '--chrome')));
} else if (['setup', 'install', 'update', 'cache', 'doctor'].includes(action)) {
  ctx.legacyCommand = launchCommand(legacyPaths(paths));
  const bundle = ['install', 'update'].includes(action) ? args[4] : undefined;
  const publish = moved => ensureStore(paths, bundle, async active => {
    if (moved && !bundle) await checkTools(active.selected, launchCommand(paths), prefix);
    await configure(active);
  });
  if (action === 'update') await migrate(data, paths, publish);
  else await publish();
  if (action === 'install' || action === 'update') linkCommand();
  // Upstream rolls back each registration separately. Never undo a published
  // runtime under another client if migration fails; update can retry that link.
  if (action === 'update') {
    for (const [name, agent] of Object.entries(agents)) {
      if (agent.needsMigration(ctx)) await link(name);
    }
  } else if (action === 'setup') {
    if (args[4] === 'mcp') {
      console.log(JSON.stringify({ mcpServers: { lcu: { command: launcher, args: ['mcp'] } } }, null, 2));
    } else {
      await link(args[4]);
    }
  }
} else {
  throw new Error('Unknown adapter action.');
}
