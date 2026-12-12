import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, win32 } from 'node:path';
import { pathToFileURL } from 'node:url';

const [action, prefix, windowsPrefix, cmd] = process.argv.slice(2);
const home = homedir();
const data = join(home, '.local/share/lcu/omp-wsl');
const releases = join(prefix, 'releases');
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const { release } = json(join(prefix, 'current.json'));
if (typeof release !== 'string' || !/^\d+\.\d+\.\d+-[a-f0-9]{12}$/.test(release)) {
  throw new Error('Invalid LCU release pointer.');
}
const selected = join(releases, release);
const { platform, app, sha256, app_source } = json(join(selected, 'installation.json'));
if (platform !== 'windows' || app_source === 'store' || !/^[a-f0-9]{64}$/.test(sha256) ||
    app !== win32.join(windowsPrefix, 'apps', sha256, 'app')) {
  throw new Error('Expected a private Windows runtime. Run refresh-wsl-omp.sh without arguments to migrate.');
}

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

async function link() {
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
  writeFileSync(join(bridge, 'adapters/pi/index.ts'), `import lcu from '../../../adapters/pi/index.ts';
export default (pi, options) => process.argv[2] === 'usage' ? undefined : lcu(pi, options);
`);
  const { configureOmp } = await import(pathToFileURL(join(adapter, 'lcu/harness_setup.mjs')));
  const command = ['/usr/bin/env', '-C', prefix, 'WSLENV=CODEX_HOME/w', `CODEX_HOME=${windowsPrefix}\\codex-home`,
    cmd, '/d', '/c', 'lcu.cmd', '--chrome'];
  configureOmp(home, command, bridge, { scope: 'user', env: process.env });
}

if (action === 'link') await link();
else if (action === 'prune') prune();
else if (action !== 'validate') throw new Error('Unknown adapter action.');
