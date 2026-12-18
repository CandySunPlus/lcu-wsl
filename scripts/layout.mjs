import { lstatSync, readdirSync, renameSync } from 'node:fs';
import { dirname, join, win32 } from 'node:path';
import { isStore, selection } from './store.mjs';

const entry = path => lstatSync(path, { throwIfNoEntry: false });

export function legacyPaths([prefix, windows, ...tools]) {
  return [join(dirname(prefix), 'LCU-OMP-WSL'), win32.join(win32.dirname(windows), 'LCU-OMP-WSL'), ...tools];
}

export function previousData(data) {
  return join(dirname(data), 'omp-wsl');
}

function checkSource(source, destination) {
  const old = entry(source);
  const next = entry(destination);
  if (next && !next.isDirectory()) throw new Error(`Expected an unlinked directory: ${destination}`);
  if (!old) return false;
  if (!old.isDirectory()) throw new Error(`Refusing a redirected installation: ${source}`);
  if (next) throw new Error(`Both ${source} and ${destination} exist. Refusing to merge installations.`);
  return true;
}

// Rename siblings on each filesystem. The caller holds the same refresh lock
// before and after moving the WSL tree, including during Windows validation.
export async function migrate(data, paths, publish) {
  const oldData = previousData(data);
  const [oldPrefix] = legacyPaths(paths);
  const [prefix] = paths;
  const moveData = checkSource(oldData, data);
  const moveWindows = checkSource(oldPrefix, prefix);
  if (moveData) {
    const owned = entry(join(oldData, 'bin/lcu-wsl'))?.isFile() || readdirSync(oldData).some(name =>
      /^windows-\d+\.\d+\.\d+-[a-f0-9]{12}$/.test(name) && entry(join(oldData, name, 'adapters/pi/index.ts'))?.isFile());
    if (!owned) throw new Error(`Unrecognized WSL installation: ${oldData}`);
  }
  if (moveWindows && (!entry(join(oldPrefix, '.lcu-install'))?.isFile() ||
      !isStore(selection(oldPrefix).descriptor))) {
    throw new Error(`Expected a managed Store installation: ${oldPrefix}`);
  }
  if (moveWindows) renameSync(oldPrefix, prefix);
  try {
    if (moveData) renameSync(oldData, data);
    try {
      await publish(moveWindows);
    } catch (error) {
      if (moveData) renameSync(data, oldData);
      throw error;
    }
  } catch (error) {
    if (moveWindows) renameSync(prefix, oldPrefix);
    throw error;
  }
}
