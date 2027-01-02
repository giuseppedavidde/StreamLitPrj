/** Builds a VSIX, unpacks it, and refuses each file that is not permitted or that holds a secret. */
import { mkdtempSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { APPS, exec, ROOT, StepError } from './apps.mjs';

// Only values that look real: a long GitHub token, an Anthropic or Google key, a private key, a home folder.
const SECRETS = [
  /github_pat_[A-Za-z0-9_]{40,}/, /\bghp_[A-Za-z0-9]{36}\b/, /\bsk-ant-[A-Za-z0-9_-]{40,}/, /\bAIza[A-Za-z0-9_-]{35}\b/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----\s+[A-Za-z0-9+/]{40}/, /\/home\/[a-z][a-z0-9_-]*\/Progetti\//,
];

export const hasSecret = (text) => SECRETS.some((pattern) => pattern.test(text));

export function buildVsix(key, file, { root = ROOT } = {}) {
  exec('npx', ['--no-install', 'vsce', 'package', '--no-dependencies', '--allow-missing-repository', '--out', resolve(file)], {
    cwd: join(root, APPS[key].dir),
  });
}

export function unpack(file) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'vsix-')));
  exec('unzip', ['-q', resolve(file), '-d', folder]);
  return folder;
}

/** Problems of the file list of a VSIX. */
export function fileProblems(names, app) {
  return [
    ...names
      .filter((name) => !app.files.includes(name) && !app.folders.some((pattern) => pattern.test(name)))
      .map((name) => `unexpected file: ${name}`),
    ...app.files.filter((name) => !names.includes(name)).map((name) => `missing file: ${name}`),
    ...app.folders.filter((pattern) => !names.some((name) => pattern.test(name))).map((pattern) => `empty folder: ${pattern}`),
  ];
}

function listFiles(folder, prefix = '') {
  return readdirSync(join(folder, prefix), { withFileTypes: true }).flatMap((entry) => {
    const name = prefix ? `${prefix}/${entry.name}` : entry.name;
    return entry.isDirectory() ? listFiles(folder, name) : [name];
  });
}

/** Checks the unpacked VSIX in `folder`. */
export function verify(folder, key, version) {
  const app = APPS[key];
  const names = listFiles(folder);
  const problems = fileProblems(names, app);
  for (const name of names) {
    if (hasSecret(readFileSync(join(folder, name), 'latin1'))) problems.push(`possible secret in ${name}`);
  }
  if (names.includes('extension/package.json')) {
    const pkg = JSON.parse(readFileSync(join(folder, 'extension/package.json'), 'utf8'));
    if (pkg.name !== app.name) problems.push(`wrong name: ${pkg.name}, expected ${app.name}`);
    if (pkg.version !== version) problems.push(`wrong version: ${pkg.version}, expected ${version}`);
  }
  if (problems.length > 0) throw new StepError(`VSIX of ${app.title} refused:\n  ${problems.join('\n  ')}`);
}
