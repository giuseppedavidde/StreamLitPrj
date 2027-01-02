/**
 * Starts a real VS Code with an unpacked VSIX and runs `vscode-suite.cjs` in it.
 * The VS Code process gets a temporary home and a new environment: no key of the user reaches it.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APPS, StepError } from './apps.mjs';

const PLACES = ['/usr/share/code/code', '/opt/visual-studio-code/code', '/usr/lib/code/code'];
const KEEP = ['PATH', 'LANG', 'LC_ALL', 'TZ', 'TMPDIR', 'USER', 'LOGNAME', 'SHELL'];
const SUITE = join(dirname(fileURLToPath(import.meta.url)), 'vscode-suite.cjs');

export function findVsCode(env = process.env) {
  const found = [env.VSCODE_BIN, ...PLACES].find((path) => path && existsSync(path));
  if (!found) throw new StepError('VS Code is not installed. Set VSCODE_BIN to its executable. This script downloads nothing.');
  return found;
}

function readResult(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return { done: false, passed: [] };
  }
}

/** Tests the extension in `folder`, which holds an unpacked VSIX. Returns the names of the passed tests. */
export function testInVsCode(key, folder) {
  const app = APPS[key];
  const binary = findVsCode();
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'vsct-'))); // short: a socket path has a length limit
  try {
    for (const name of ['home', 'user/User', 'ext', 'ws', 'data']) mkdirSync(join(base, name), { recursive: true });
    writeFileSync(join(base, 'user', 'User', 'settings.json'), JSON.stringify({
      'telemetry.telemetryLevel': 'off',
      'update.mode': 'none',
      'extensions.autoUpdate': false,
      'extensions.autoCheckUpdates': false,
      'workbench.startupEditor': 'none',
      'budgetApp.dbPath': join(base, 'data', 'budget.db'),
      'budgetApp.cloud.enabled': false,
      'portfolioReader.dataRepoPath': join(base, 'data', 'none'),
      'portfolioReader.downloadsPath': join(base, 'data', 'none'),
    }));
    const extensionPath = join(folder, 'extension');
    const spec = {
      id: `local.${app.name}`,
      section: app.section,
      openCommand: app.openCommand,
      version: JSON.parse(readFileSync(join(extensionPath, 'package.json'), 'utf8')).version,
      home: join(base, 'home'),
      extensionPath,
      result: join(base, 'result.json'),
      database: key === 'budget' ? join(base, 'data', 'budget.db') : null,
    };
    const env = {
      ...Object.fromEntries(KEEP.filter((name) => process.env[name] !== undefined).map((name) => [name, process.env[name]])),
      HOME: spec.home,
      XDG_CONFIG_HOME: join(spec.home, '.config'),
      XDG_DATA_HOME: join(spec.home, '.local', 'share'),
      XDG_CACHE_HOME: join(spec.home, '.cache'),
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      MESA_SHADER_CACHE_DISABLE: 'true', // a late write of the graphics library would create `base` again
      APP_TEST_SPEC: JSON.stringify(spec),
    };
    const args = [
      '--kill-after=5', '240', 'xvfb-run', '-a', binary,
      '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--ozone-platform=x11',
      '--disable-updates', '--disable-telemetry', '--disable-crash-reporter', '--disable-workspace-trust',
      '--skip-welcome', '--skip-release-notes', '--password-store=basic', '--force-disable-user-env',
      `--user-data-dir=${base}/user`, `--extensions-dir=${base}/ext`,
      `--extensionDevelopmentPath=${spec.extensionPath}`, `--extensionTestsPath=${SUITE}`, `${base}/ws`,
    ];
    const run = spawnSync('timeout', args, { env, cwd: base, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const { done, passed } = readResult(spec.result);
    if (run.status !== 0 || done !== true) {
      const output = `${run.stdout ?? ''}\n${run.stderr ?? ''}`.trim().split('\n').slice(-30).join('\n');
      throw new StepError(
        `VS Code tests of ${app.title} failed (status ${run.status}). Passed: ${passed.join(', ') || 'none'}\n${output}`,
      );
    }
    return passed;
  } finally {
    rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
