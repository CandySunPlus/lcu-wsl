import { execFileSync } from 'node:child_process';
import { closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as agy from './agy.mjs';
import * as omp from './omp.mjs';
import { checkTools, ensureStore, isStore, launchCommand, selection, updateNeeded } from './store.mjs';

const [action, ...args] = process.argv.slice(2);
const paths = args.slice(0, 4);
const [prefix] = paths;
const home = homedir();
const data = join(home, '.local/share/lcu/omp-wsl');
const launcher = join(data, 'bin/lcu-wsl');
const ctx = { home, data, command: [launcher, 'host', '--chrome'] };
const agents = { omp, agy };

// Client registrations must survive moving or deleting the source checkout.
function publishManager() {
  const root = dirname(import.meta.dirname);
  if (root === data) return;
  const stage = mkdtempSync(join(data, '.manager-'));
  try {
    for (const dir of ['scripts', 'bin']) mkdirSync(join(data, dir), { recursive: true });
    for (const file of ['build-windows.sh', 'store.mjs', 'omp.mjs', 'agy.mjs', 'mcp.mjs', 'adapter.mjs', 'lcu-wsl']) {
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
  for (const agent of Object.values(agents)) {
    for (const ref of await agent.referenced(ctx)) keep.add(ref);
  }
  for (const entry of readdirSync(data, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^windows-\d+\.\d+\.\d+-[a-f0-9]{12}$/.test(entry.name) || keep.has(entry.name)) continue;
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
  if (action === 'cache') return console.log(adapter);
  if (action === 'doctor') {
    if (agent && agent !== 'mcp' && !await agents[agent].status(ctx)) throw new Error(`${agent} is not linked to lcu-wsl.`);
    const command = agent === 'mcp'
      ? [process.execPath, join(import.meta.dirname, 'mcp.mjs'), adapter, ...paths.slice(0, 3)]
      : launchCommand(paths);
    await checkTools(adapter, command, prefix);
    console.log(`LCU ${active.release}: js and js_reset available.`);
    return;
  }
  publishManager();
  if (action === 'install') return;
  if (agent === 'mcp') {
    if (!existsSync(join(adapter, 'adapters/mcp.mjs'))) throw new Error('Missing upstream MCP relay. Run lcu-wsl update.');
    console.log(JSON.stringify({ mcpServers: { lcu: { command: launcher, args: ['mcp'] } } }, null, 2));
    return;
  }
  const harness = await import(pathToFileURL(join(adapter, 'lcu/harness_setup.mjs')));
  await agents[agent].setup({ ...ctx, adapter, harness });
  console.log(`Linked ${agent} with Chrome. Restart the client.`);
}

if (action === 'status') {
  for (const [name, agent] of Object.entries(agents)) {
    console.log(`${name}: ${await agent.status(ctx) ? 'linked' : 'not linked'}`);
  }
  console.log(`mcp: ${existsSync(launcher) ? launcher + ' mcp' : 'not installed'} (client-managed)`);
} else if (action === 'unlink') {
  await agents[args[0]].unlink(ctx);
} else if (action === 'plan') {
  const active = existsSync(join(prefix, 'current.json')) ? selection(prefix) : null;
  console.log(updateNeeded(active, args[4]) ? 'build' : 'current');
} else if (action === 'prune') {
  if (!isStore(selection(prefix).descriptor)) throw new Error('Expected a Store installation.');
  await prune();
} else if (action === 'host' || action === 'prepare') {
  await ensureStore(paths);
  if (action === 'prepare') console.log(JSON.stringify(launchCommand(paths, args[4] === '--chrome')));
} else if (['setup', 'install', 'cache', 'doctor'].includes(action)) {
  await ensureStore(paths, action === 'install' ? args[4] : undefined, configure);
} else {
  throw new Error('Unknown adapter action.');
}
