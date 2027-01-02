/** The two VS Code extensions of this repository, and the functions that start a process and see an interruption. */
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const COMMON_FILES = [
  'extension.vsixmanifest', '[Content_Types].xml', 'extension/package.json', 'extension/readme.md',
  'extension/changelog.md', 'extension/LICENSE.txt', 'extension/media/icon.png',
  'extension/media/activitybar-icon.svg', 'extension/dist/extension.js', 'extension/dist/webview.js',
  'extension/dist/media/styles.css', 'extension/dist/media/plotly.min.js', 'extension/dist/media/icon.png',
];

export const APPS = {
  budget: {
    dir: 'Budget_App/vscode-extension',
    title: 'Budget App',
    name: 'budget-app-manager',
    section: 'budgetApp',
    openCommand: 'budget.openDashboard',
    tagPrefix: 'vscode-extension-v',
    newest: 'last', // place of the newest CHANGELOG section
    checks: ['typecheck', 'test', 'smoke:webview', 'smoke:host', 'smoke:pdf', 'build:web'],
    files: [
      ...COMMON_FILES, 'extension/media/merchant_seed.json', 'extension/dist/media/merchant_seed.json',
      'extension/dist/sql-wasm.wasm', 'extension/dist/pdf.worker.mjs',
    ],
    folders: [
      /^extension\/dist\/pdfjs\/cmaps\/([\w-]+\.bcmap|LICENSE)$/,
      /^extension\/dist\/pdfjs\/standard_fonts\/([\w-]+\.(pfb|ttf)|LICENSE_\w+)$/,
    ],
  },
  portfolio: {
    dir: 'Portfolio_Reader/vscode-extension',
    title: 'Portfolio Reader',
    name: 'portfolio-reader',
    section: 'portfolioReader',
    openCommand: 'portfolioReader.openDashboard',
    tagPrefix: 'portfolio-reader-v',
    newest: 'first',
    checks: ['typecheck', 'test', 'smoke:webview', 'smoke:host', 'smoke:web', 'smoke:cloud'],
    files: COMMON_FILES,
    folders: [],
    internalCommands: ['portfolioReader.refreshSummary'], // Budget App calls it. The user does not see it.
  },
};

export class StepError extends Error {}

/** Returns { ok, out, err }. Throws StepError on a failure, except with allowFail. */
export function exec(command, args, { cwd = ROOT, env = process.env, capture = false, allowFail = false } = {}) {
  const result = spawnSync(command, args, {
    cwd, env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024,
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  });
  if (result.error?.code === 'ENOENT') throw new StepError(`${command} is not installed.`);
  const ok = result.status === 0;
  const err = (result.stderr ?? '').trim();
  if (!ok && !allowFail) {
    const reason = err.split('\n').at(-1);
    throw new StepError(`Failed: ${command} ${args.join(' ')}${reason ? `: ${reason}` : ''}`);
  }
  return { ok, out: (result.stdout ?? '').trimEnd(), err };
}

let interrupted = false;

/** Records SIGINT and SIGTERM, so that the `finally` blocks run. Returns the function that removes the listeners. */
export function watchSignals() {
  interrupted = false;
  const mark = () => { interrupted = true; };
  const signals = ['SIGINT', 'SIGTERM'];
  for (const name of signals) process.on(name, mark);
  return () => { for (const name of signals) process.off(name, mark); };
}

export async function stopIfInterrupted() {
  await new Promise((done) => setTimeout(done, 20)); // Node runs the listener only between synchronous calls.
  if (interrupted) throw new StepError('Interrupted.');
}
