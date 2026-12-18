import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, win32 } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildInfo, fingerprint } from './build.mjs';

const json = path => JSON.parse(readFileSync(path, 'utf8'));
const digest = path => createHash('sha256').update(readFileSync(path)).digest('hex');

export function selection(prefix) {
  const { release } = json(join(prefix, 'current.json'));
  if (typeof release !== 'string' || !/^\d+\.\d+\.\d+-[a-f0-9]{12}$/.test(release)) {
    throw new Error('Invalid LCU release pointer.');
  }
  const selected = join(prefix, 'releases', release);
  const descriptor = json(join(selected, 'installation.json'));
  return { release, selected, descriptor };
}

export function isStore({ platform, architecture, app_source, app, sha256, package_version }) {
  return platform === 'windows' && architecture === 'x64' && app_source === 'store' &&
    typeof app === 'string' && win32.isAbsolute(app) && /^[a-f0-9]{64}$/.test(sha256) &&
    /^\d+\.\d+\.\d+\.\d+$/.test(package_version);
}

export function matches(descriptor, current) {
  return isStore(descriptor) && descriptor.package_version === current.version &&
    win32.normalize(descriptor.app).toLowerCase() === win32.normalize(current.app).toLowerCase();
}

function validBundle(path) {
  return existsSync(path) && existsSync(`${path}.sha256`) && digest(path) === readFileSync(`${path}.sha256`, 'utf8').trim();
}

export function updateNeeded(active, tag, rebuild = false) {
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) throw new Error('Expected a stable LCU version.');
  if (!active) return true;
  const installed = active.release.split('-')[0].split('.').map(Number);
  const requested = tag.slice(1).split('.').map(Number);
  for (let i = 0; i < installed.length; i++) {
    if (installed[i] > requested[i]) throw new Error('Refusing to downgrade LCU.');
    if (installed[i] < requested[i]) return true;
  }
  const bundle = join(active.selected, 'wsl.zip');
  return rebuild || !isStore(active.descriptor) ||
    buildInfo(bundle, tag)?.fingerprint !== fingerprint(tag) || !validBundle(bundle);
}

export function launchCommand([prefix, windowsPrefix, cmd], chrome = true) {
  const command = ['/usr/bin/env', '-C', prefix, 'WSLENV=CODEX_HOME/w', `CODEX_HOME=${windowsPrefix}\\codex-home`,
    cmd, '/d', '/c', 'lcu.cmd'];
  if (chrome) command.push('--chrome');
  return command;
}

// AppX registers secondary-drive packages via a junction on the system volume.
const query = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$packages = @(Get-AppxPackage -Name OpenAI.Codex)
if ($packages.Count -ne 1) { throw 'Expected one registered OpenAI.Codex package.' }
$p = $packages[0]
if ($p.Publisher -ne 'CN=50BDFD77-8903-4850-9FFE-6E8522F64D5B' -or $p.IsDevelopmentMode -or
    $p.SignatureKind -ne 'Store' -or $p.Architecture -ne 'X64' -or $p.Status -ne 'Ok') {
  throw 'Expected the intact official Windows x64 Store app.'
}
$dir = Get-Item -LiteralPath $p.InstallLocation
$app = if ($dir.LinkType -eq 'Junction') { $dir.Target[0] } else { $dir.FullName }
@{version=$p.Version.ToString(); app=$app} | ConvertTo-Json -Compress`;

function install(powershell, windowsPrefix, bundle) {
  // A WSL checkout can be a UNC path. Run the installer directly from a local Windows directory.
  const temp = execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-Command',
    '[Console]::OutputEncoding = [Text.Encoding]::UTF8; [Console]::Write($env:TEMP)'], { encoding: 'utf8' });
  const convert = (flag, path) => execFileSync('wslpath', [flag, path], { encoding: 'utf8' }).trimEnd();
  const stage = mkdtempSync(join(convert('-u', temp), 'lcu-store.'));
  try {
    execFileSync('/mnt/c/Windows/System32/tar.exe', ['-xf', convert('-w', bundle)], { cwd: stage });
    const root = readdirSync(stage).find(name => /^lcu-\d+\.\d+\.\d+-windows-x64$/.test(name));
    if (!root) throw new Error('Missing Windows installer in LCU archive.');
    execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
      'scripts\\install.ps1', '--runtime-only', '--in-place', '--prefix', windowsPrefix],
      { cwd: join(stage, root), stdio: ['ignore', 2, 2] });
  } finally {
    execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-Command',
      'Remove-Item -LiteralPath $env:LCU_STAGE -Recurse -Force -ErrorAction Stop'],
      { env: { ...process.env, WSLENV: 'LCU_STAGE/w', LCU_STAGE: convert('-w', stage) } });
  }
}

// The upstream installer publishes atomically. Restore its three selectors if the new MCP host or OMP link fails afterwards.
export async function withRollback(prefix, publish) {
  const previous = ['windows_launcher.mjs', 'lcu.cmd', 'current.json'].map(name => {
    const path = join(prefix, name);
    return [path, existsSync(path) ? readFileSync(path) : null];
  });
  try {
    await publish();
  } catch (error) {
    for (const [path, content] of previous) {
      if (!content) rmSync(path, { force: true });
      else if (!existsSync(path) || !readFileSync(path).equals(content)) {
        const temp = `${path}.${process.pid}.tmp`;
        writeFileSync(temp, content, { flag: 'wx' });
        renameSync(temp, path);
      }
    }
    throw error;
  }
}

export async function ensureStore(paths, bundle, link) {
  const [prefix, windowsPrefix, , powershell] = paths;
  const current = JSON.parse(execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', query],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }));
  if (!bundle) {
    const active = selection(prefix);
    if (matches(active.descriptor, current)) {
      return link?.(active);
    }
    console.error(`Adapting LCU to Store package ${current.version}...`);
    bundle = join(active.selected, 'wsl.zip');
    if (!validBundle(bundle)) {
      throw new Error('Missing or invalid offline bundle. Run lcu-wsl update.');
    }
  }
  await withRollback(prefix, async () => {
    install(powershell, windowsPrefix, bundle);
    const active = selection(prefix);
    if (!matches(active.descriptor, current)) throw new Error('LCU did not select the registered Store package.');
    const cached = join(active.selected, 'wsl.zip');
    copyFileSync(bundle, cached);
    const sha256 = digest(cached);
    writeFileSync(`${cached}.sha256`, sha256);
    // Offline Store refresh must carry the original receipt, not today's patch plan.
    const receipt = `${bundle}.build.json`;
    if (existsSync(receipt)) {
      const info = json(receipt);
      if (info.sha256 !== sha256 || info.tag !== `v${active.release.split('-')[0]}`) {
        throw new Error('LCU build record does not match the selected release.');
      }
      copyFileSync(receipt, `${cached}.build.json`);
    }
    await checkTools(active.selected, launchCommand(paths), prefix);
    await link?.(active);
  });
}

// Upstream connect() performs the MCP handshake and requires both js and js_reset.
export async function checkTools(release, command, cwd) {
  const { createCuaClient } = await import(pathToFileURL(join(release, 'adapters/client.mjs')));
  const client = createCuaClient({ command, cwd, adapter: 'omp' });
  try {
    await client.connect();
  } finally {
    await client.close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await ensureStore(process.argv.slice(2));
