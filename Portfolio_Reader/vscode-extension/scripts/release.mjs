/**
 * The only way to a VSIX: all checks, then the package, then a check of its content.
 *
 *   node scripts/release.mjs              checks + ../portfolio-reader-<version>.vsix   (npm run package)
 *   node scripts/release.mjs --publish    the same, then push main and make the GitHub release (npm run release)
 *   node scripts/release.mjs --publish --dry-run    all checks of a release, without push and release
 *
 * A failed step leaves no new VSIX.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, renameSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const CHECKS = ['typecheck', 'test', 'smoke:webview', 'smoke:host', 'smoke:web', 'smoke:cloud'];

const REQUIRED = [
  'extension/package.json', 'extension/readme.md', 'extension/changelog.md', 'extension/dist/extension.js',
  'extension/dist/webview.js', 'extension/dist/media/styles.css', 'extension/dist/media/plotly.min.js',
];
const FORBIDDEN_NAME = /(^|\/)(\.env[^/]*|node_modules|test|scripts|src|\.git|\.claude|\.mcp\.json)(\/|$)|\.(csv|ts|map|vsix|pem|key)$|(snapshot|state|summary)\.json$/i;
// Only values that look real: a long GitHub token, an Anthropic or Google key, a private key, a home folder.
const SECRETS = [
  /github_pat_[A-Za-z0-9_]{40,}/, /\bghp_[A-Za-z0-9]{36}\b/, /\bsk-ant-[A-Za-z0-9_-]{40,}/, /\bAIza[A-Za-z0-9_-]{35}\b/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----\s+[A-Za-z0-9+/]{40}/, /\/home\/[a-z][a-z0-9_-]*\/Progetti\//,
];

/** Problems of the file list of a VSIX. */
export function badFiles(names) {
  return [
    ...REQUIRED.filter((name) => !names.includes(name)).map((name) => `manca ${name}`),
    ...names.filter((name) => FORBIDDEN_NAME.test(name)).map((name) => `file vietato ${name}`),
  ];
}

export const hasSecret = (text) => SECRETS.some((pattern) => pattern.test(text));

/** The text below `## <version>`, or null if that section is not the first one. */
export function changelogSection(text, version) {
  const first = /^## (.+)$/m.exec(text);
  if (!first || first[1].trim() !== version) return null;
  const rest = text.slice(first.index + first[0].length);
  const next = rest.search(/^## /m);
  return (next < 0 ? rest : rest.slice(0, next)).trim() || null;
}

class ReleaseError extends Error {}

const output = (command, args) => execFileSync(command, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

function step(command, args) {
  console.log(`\n== ${command} ${args.join(' ')}`);
  const result = spawnSync(command, args, { cwd: ROOT, stdio: 'inherit' });
  if (result.status !== 0) throw new ReleaseError(`fallito: ${command} ${args.join(' ')}`);
}

function verify(vsix) {
  const names = output('unzip', ['-Z1', vsix]).split('\n').filter(Boolean);
  const problems = badFiles(names);
  for (const name of names) {
    // `unzip` reads `[` as a pattern: the manifest of the types has no content of the project.
    if (name === '[Content_Types].xml') continue;
    if (hasSecret(output('unzip', ['-p', vsix, name]))) problems.push(`possibile segreto in ${name}`);
  }
  if (problems.length > 0) throw new ReleaseError(`VSIX rifiutato:\n  ${problems.join('\n  ')}`);
}

/** The state of git that a release needs. It returns the notes of the release. */
function releaseNotes(version, tag) {
  const git = (...args) => output('git', args).trim();
  if (git('rev-parse', '--abbrev-ref', 'HEAD') !== 'main') throw new ReleaseError('la release parte solo da main');
  if (git('status', '--porcelain', '--untracked-files=no') !== '') throw new ReleaseError('ci sono modifiche non committate');
  git('fetch', '--tags', 'origin');
  if (git('rev-list', '--count', 'HEAD..origin/main') !== '0') throw new ReleaseError('main è indietro rispetto a origin/main');
  if (git('tag', '--list', tag) !== '') throw new ReleaseError(`il tag ${tag} esiste già: aumenta la versione`);
  const notes = changelogSection(readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8'), version);
  if (!notes) throw new ReleaseError(`CHANGELOG.md non inizia con "## ${version}"`);
  return notes;
}

function main(args) {
  const unknown = args.filter((arg) => arg !== '--publish' && arg !== '--dry-run');
  if (unknown.length > 0) throw new ReleaseError(`argomento sconosciuto: ${unknown.join(' ')}`);
  const publish = args.includes('--publish');
  const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const tag = `portfolio-reader-v${version}`;
  const notes = publish ? releaseNotes(version, tag) : null;

  for (const check of CHECKS) step('npm', ['run', check]);

  const target = resolve(ROOT, '..', `portfolio-reader-${version}.vsix`);
  const draft = join(ROOT, `draft-${version}.vsix`);
  try {
    step('npx', ['--no-install', 'vsce', 'package', '--no-dependencies', '--allow-missing-repository', '--out', draft]);
    verify(draft);
    renameSync(draft, target);
  } finally {
    rmSync(draft, { force: true });
  }
  console.log(`\nVSIX verificato: ${target}`);

  if (!publish) return;
  if (args.includes('--dry-run')) {
    console.log(`Prova: nessun push. Release pronta: ${tag}`);
    return;
  }
  step('git', ['push', 'origin', 'main']);
  step('gh', ['release', 'create', tag, target, '--target', output('git', ['rev-parse', 'HEAD']).trim(),
    '--latest=false', '--title', `Portfolio Reader VS Code extension v${version}`, '--notes', notes]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`\n❌ ${error instanceof ReleaseError ? error.message : error.stack}`);
    process.exit(1);
  }
}
