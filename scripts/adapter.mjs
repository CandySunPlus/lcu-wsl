import { execFileSync } from 'node:child_process';
import { closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ensureStore, isStore, launchCommand, selection, updateNeeded } from './store.mjs';

const [action, ...args] = process.argv.slice(2);
const paths = args.slice(0, 4);
const [prefix] = paths;
const home = homedir();
const data = join(home, '.local/share/lcu/omp-wsl');
const releases = join(prefix, 'releases');

function prune() {
  const keep = new Set(readdirSync(releases).map(name => `windows-${name}`));
  // The Windows prefix is shared, but each profile can import a different WSL adapter.
  const profiles = join(home, '.local/share/lcu/omp');
  if (existsSync(profiles)) {
    for (const name of readdirSync(profiles)) {
      if (!/^user-[a-f0-9]{16}$/.test(name)) continue;
      const wrapper = readFileSync(join(profiles, name, 'index.ts'), 'utf8');
      for (const ref of wrapper.match(/\bwindows-\d+\.\d+\.\d+-[a-f0-9]{12}\b/g) ?? []) keep.add(ref);
    }
  }
  for (const entry of readdirSync(data, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^windows-\d+\.\d+\.\d+-[a-f0-9]{12}$/.test(entry.name) || keep.has(entry.name)) continue;
    rmSync(join(data, entry.name), { recursive: true });
    console.log(`Removed unused WSL adapter ${entry.name}`);
  }
}

async function link({ release, selected }) {
  const adapter = join(data, `windows-${release}`);
  if (!existsSync(adapter)) {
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
  }
  // Let upstream own package identity, profile selection and rollback. Interpose only on quota queries:
  // `omp usage --json` has no session shutdown hook to close a live Windows MCP connection.
  const bridge = join(adapter, 'wsl');
  mkdirSync(join(bridge, 'adapters/pi'), { recursive: true });
  const check = join(bridge, 'store.mjs');
  copyFileSync(new URL('./store.mjs', import.meta.url), check);
  // Finish any Store update before starting the MCP request timeout. Recheck under the same
  // lock used by the manager so concurrent OMP launches only adapt a new package once.
  const argv = ['-w', '300', join(data, '.refresh.lock'), 'node', check, ...paths];
  writeFileSync(join(bridge, 'adapters/pi/index.ts'), `import lcu from '../../../adapters/pi/index.ts';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
export default async (pi, options) => {
  if (process.argv[2] === 'usage') return;
  await promisify(execFile)('flock', ${JSON.stringify(argv)});
  return lcu(pi, options);
};
`);
  const { configureOmp } = await import(pathToFileURL(join(adapter, 'lcu/harness_setup.mjs')));
  configureOmp(home, launchCommand(paths), bridge, { scope: 'user', env: process.env });
}

if (action === 'link') {
  await ensureStore(paths, args[4], link);
} else if (action === 'plan') {
  const active = existsSync(join(prefix, 'current.json')) ? selection(prefix) : null;
  console.log(updateNeeded(active, args[4]) ? 'build' : 'current');
} else if (action === 'prune') {
  if (!isStore(selection(prefix).descriptor)) throw new Error('Expected a Store installation.');
  prune();
} else {
  throw new Error('Unknown adapter action.');
}
