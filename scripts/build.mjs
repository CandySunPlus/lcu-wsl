import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import patches from './patches.json' with { type: 'json' };

const upstream = 'amontlabs/lcu';
const sha = /^[a-f0-9]{40}$/;
const repository = /^[\w.-]+\/[\w.-]+$/;

export function fingerprint(tag, plan = patches) {
  // Order matters. Descriptions and the results of individual probes are not build inputs.
  const inputs = plan.map(({ repo, commit, contains }) => [repo, commit, contains]);
  return createHash('sha256').update(JSON.stringify([upstream, tag, inputs])).digest('hex');
}

export function buildInfo(bundle, tag) {
  const path = `${bundle}.build.json`;
  if (!existsSync(path) || !existsSync(`${bundle}.sha256`)) return null;
  let info;
  try {
    info = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
  if (info?.repo !== upstream || info.tag !== tag || !sha.test(info.commit) ||
      info.sha256 !== readFileSync(`${bundle}.sha256`, 'utf8').trim() ||
      !Array.isArray(info.patches) || !info.patches.every(p => p && repository.test(p.repo) &&
        sha.test(p.commit) && ['applied', 'included'].includes(p.result)) ||
      info.fingerprint !== fingerprint(tag, info.patches)) return null;
  return info;
}

export function applyPatches(source, plan = patches) {
  const git = (...args) => execFileSync('git', args, { cwd: source, stdio: ['ignore', 'pipe', 'inherit'] });
  const results = [];
  for (const patch of plan) {
    const { repo, commit, contains } = patch;
    const probes = Object.entries(contains);
    if (!repository.test(repo) || !sha.test(commit) || !probes.length ||
        probes.some(([file, text]) => !/^(lcu|scripts|adapters|tests\/node)\//.test(file) ||
          file.split('/').includes('..') || typeof text !== 'string' || !text)) {
      throw new Error(`Invalid patch definition: ${patch.purpose}`);
    }
    const present = () => probes.every(([file, text]) => {
      const path = join(source, file);
      return existsSync(path) && readFileSync(path, 'utf8').includes(text);
    });
    const included = present();
    if (!included) {
      git('fetch', '--quiet', '--no-tags', '--depth=2', `https://github.com/${repo}.git`, commit);
      const diff = git('diff', `${commit}^`, commit, '--', 'lcu', 'scripts', 'adapters', 'tests/node');
      execFileSync('git', ['apply', '-'], { cwd: source, input: diff, stdio: ['pipe', 'inherit', 'inherit'] });
      if (!present()) throw new Error(`Patch did not provide the expected fix: ${patch.purpose}`);
    }
    results.push({ ...patch, result: included ? 'included' : 'applied' });
  }
  return results;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [source, tag, destination] = process.argv.slice(2);
  const output = resolve(destination);
  const run = (program, ...args) => execFileSync(program, args, { cwd: source, stdio: 'inherit' });
  run('git', 'init', '-q');
  run('git', 'fetch', '--quiet', '--no-tags', '--depth=1', `https://github.com/${upstream}.git`, `refs/tags/${tag}`);
  run('git', 'checkout', '-q', '--detach', 'FETCH_HEAD');
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: source, encoding: 'utf8' }).trim();
  const results = applyPatches(source);
  run(process.execPath, '--test', '--test-reporter=dot', ...['windows_host', 'install_windows', 'windows', 'maintenance', 'runtime']
    .map(name => `tests/node/${name}.test.mjs`));
  run('python3', 'scripts/build_bundle.py', '--platform', 'windows', '--output', output);
  const zip = `lcu-${tag.slice(1)}-windows-x64.zip`;
  execFileSync('sha256sum', ['-c', '--', `${zip}.sha256`], { cwd: output, stdio: 'inherit' });
  const sha256 = readFileSync(join(output, `${zip}.sha256`), 'utf8').split(/\s/)[0];
  const info = { repo: upstream, tag, commit, sha256, fingerprint: fingerprint(tag), patches: results };
  writeFileSync(join(output, `${zip}.build.json`), `${JSON.stringify(info, null, 2)}\n`);
}
