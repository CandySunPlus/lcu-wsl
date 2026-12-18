import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

const plugin = 'lcu-computer-use';
const profile = /^user-[a-f0-9]{16}$/;

function omp(home, ...args) {
  return execFileSync('omp', ['plugin', ...args], {
    cwd: home, env: { ...process.env, HOME: home }, encoding: 'utf8', stdio: 'pipe', timeout: 120_000,
  });
}

// Ask OMP which package this profile actually uses. A generated package on disk
// alone is not a registration, and the same npm name can belong to another LCU.
function registration({ home, data, command, legacyCommand }) {
  const { npm } = JSON.parse(omp(home, 'list', '--json'));
  const entry = npm.find(item => item.name === plugin);
  if (!entry) return 'absent';
  if (!lstatSync(entry.path).isSymbolicLink()) return 'foreign';
  const dir = realpathSync(entry.path);
  const profiles = join(data, '../omp');
  if (!profile.test(basename(dir)) || !existsSync(profiles) || dirname(dir) !== realpathSync(profiles)) return 'foreign';
  const marker = join(dir, '.lcu-generated.json');
  if (!existsSync(marker) || JSON.parse(readFileSync(marker, 'utf8')).harness !== 'omp') return 'foreign';
  const wrapper = readFileSync(join(dir, 'index.ts'), 'utf8');
  const match = wrapper.match(/^import lcu from "\.\.\/\.\.\/(omp-wsl|wsl)\/(current|windows-\d+\.\d+\.\d+-[a-f0-9]{12})\/(wsl|bridge)\/adapters\/pi\/index\.ts";\n/);
  if (!match) return 'foreign';
  const [, folder, release, bridge] = match;
  const argv = bridge === 'wsl' ? legacyCommand : [join(data, '..', folder, 'bin/lcu-wsl'), ...command.slice(1)];
  if (!argv) return 'foreign';
  const expected = `export default pi => lcu(pi, {command: ${JSON.stringify(argv)}, connectOnLoad: true, ompEssentialTools: true});\n`;
  if (wrapper.slice(match[0].length) !== expected) return 'foreign';
  return folder === 'wsl' && release === 'current' ? 'linked' : 'pinned';
}

export function prepare(adapter) {
  // Older profiles still import wsl/ and pass a raw Windows command to it.
  const bridge = join(adapter, 'bridge');
  mkdirSync(join(bridge, 'adapters/pi'), { recursive: true });
  // Usage has no session shutdown hook. Finish Store adaptation before the
  // upstream MCP connection timeout starts, without implementing transport here.
  const path = join(bridge, 'adapters/pi/index.ts');
  const wrapper = `import lcu from '../../../adapters/pi/index.ts';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
export default async (pi, options) => {
  if (process.argv[2] === 'usage') return;
  const { stdout } = await promisify(execFile)(options.command[0], ['prepare', '--chrome']);
  return lcu(pi, { ...options, command: JSON.parse(stdout) });
};
`;
  if (!existsSync(path)) writeFileSync(path, wrapper, { flag: 'wx' });
  else if (readFileSync(path, 'utf8') !== wrapper) throw new Error(`Refusing to overwrite a modified OMP bridge: ${path}`);
}

export function setup(ctx) {
  const { home, command, adapter, harness } = ctx;
  if (registration(ctx) === 'foreign') throw new Error(`Refusing to replace an unrelated OMP plugin: ${plugin}`);
  harness.configureOmp(home, command, join(adapter, 'bridge'), { scope: 'user', env: { ...process.env, HOME: home } });
}

function installed(ctx) {
  if (!existsSync(join(ctx.data, '../omp'))) return 'absent';
  try {
    return registration(ctx);
  } catch (error) {
    if (error.code === 'ENOENT' && error.path === 'omp') return 'absent';
    throw error;
  }
}

export function status(ctx) {
  return ['linked', 'pinned'].includes(installed(ctx));
}

export function needsMigration(ctx) {
  return installed(ctx) === 'pinned';
}

export function unlink(ctx) {
  const state = registration(ctx);
  if (state === 'absent') return;
  if (state !== 'linked' && state !== 'pinned') {
    throw new Error(`Refusing to uninstall an unrelated OMP plugin: ${plugin}`);
  }
  omp(ctx.home, 'uninstall', plugin);
}

export function referenced({ data }) {
  const profiles = join(data, '../omp');
  const refs = new Set();
  if (existsSync(profiles)) {
    for (const name of readdirSync(profiles)) {
      if (!profile.test(name)) continue;
      const wrapper = readFileSync(join(profiles, name, 'index.ts'), 'utf8');
      for (const ref of wrapper.match(/\bwindows-\d+\.\d+\.\d+-[a-f0-9]{12}\b/g) ?? []) refs.add(ref);
    }
  }
  return [...refs];
}
