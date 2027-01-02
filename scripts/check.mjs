/**
 * All checks of both extensions, up to a VSIX that starts in a real VS Code.
 *
 *   node scripts/check.mjs          all checks (npm run check)
 *   node scripts/check.mjs --fast   validate, script tests, type checks and unit tests (npm run check:fast)
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { APPS, exec, ROOT, StepError, stopIfInterrupted, watchSignals } from './apps.mjs';
import { validate } from './validate.mjs';
import { testInVsCode } from './vscode-test.mjs';
import { buildVsix, unpack, verify } from './vsix.mjs';

/** Differences between `package-lock.json` and `node_modules/.package-lock.json`. */
export function installErrors(lock, installed) {
  return Object.entries(lock.packages ?? {}).flatMap(([path, wanted]) => {
    if (path === '') return [];
    const found = installed.packages?.[path];
    if (!found) return wanted.optional === true ? [] : [`${path} is not installed`];
    return found.version === wanted.version ? [] : [`${path} is ${found.version}, the lock file has ${wanted.version}`];
  });
}

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

async function step(name, body) {
  console.log(`\n== ${name}`);
  const start = Date.now();
  await body();
  console.log(`== ${name}: ${((Date.now() - start) / 1000).toFixed(1)} s`);
  await stopIfInterrupted();
}

/** Stops at the first failure. Returns the path of each VSIX in `outDir`, or nothing with `fast`. */
export async function runChecks({ root = ROOT, fast = false, outDir }) {
  const apps = Object.entries(APPS).map(([key, app]) => ({ key, app, folder: join(root, app.dir) }));

  await step('validate', () => {
    const errors = validate(root);
    if (errors.length > 0) throw new StepError(`validate:\n  ${errors.join('\n  ')}`);
  });
  await step('tests of the scripts', () => exec('node', ['--test', 'scripts/test/*.test.mjs'], { cwd: root }));

  for (const { app, folder } of apps) {
    if (!existsSync(join(folder, 'node_modules'))) await step(`${app.title}: npm ci`, () => exec('npm', ['ci'], { cwd: folder }));
  }
  for (const { app, folder } of apps) {
    await step(`${app.title}: installed packages`, () => {
      const errors = installErrors(
        readJson(join(folder, 'package-lock.json')), readJson(join(folder, 'node_modules', '.package-lock.json')),
      );
      if (errors.length > 0) throw new StepError(`Run \`npm ci\` in ${app.dir}:\n  ${errors.join('\n  ')}`);
    });
  }
  for (const { app, folder } of apps) {
    for (const check of app.checks) {
      if (fast && check !== 'typecheck' && check !== 'test') continue;
      await step(`${app.title}: ${check}`, () => exec('npm', ['run', '--silent', check], { cwd: folder }));
    }
  }

  const files = {};
  if (fast) return files;
  for (const { key, app, folder } of apps) {
    const { version } = readJson(join(folder, 'package.json'));
    const file = join(outDir, `${app.name}-${version}.vsix`);
    await step(`${app.title}: VSIX and tests in VS Code`, () => {
      buildVsix(key, file, { root });
      const unpacked = unpack(file);
      try {
        verify(unpacked, key, version);
        for (const name of testInVsCode(key, unpacked)) console.log(`✔ ${name}`);
      } finally {
        rmSync(unpacked, { recursive: true, force: true });
      }
    });
    files[key] = file;
  }
  return files;
}

async function main(args) {
  const unknown = args.filter((arg) => arg !== '--fast');
  if (unknown.length > 0) throw new StepError(`Unknown argument: ${unknown.join(' ')}`);
  const unwatch = watchSignals();
  const outDir = mkdtempSync(join(tmpdir(), 'check-'));
  try {
    await runChecks({ root: ROOT, fast: args.includes('--fast'), outDir });
    console.log('\nAll checks passed.');
  } finally {
    rmSync(outDir, { recursive: true, force: true });
    unwatch();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`\n❌ ${error instanceof StepError ? error.message : error.stack}`);
    process.exit(1);
  });
}
