/** Fast checks of the sources of the extensions: `npm run validate`. It runs no build. */
import { readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { APPS, exec, ROOT } from './apps.mjs';

const VERSION = /^\d+\.\d+\.\d+$/;

const isQuoted = (source, id) => [`'${id}'`, `"${id}"`, `\`${id}\``].some((text) => source.includes(text));

export function compareVersions(a, b) {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
}

export function versionErrors(pkg, lock) {
  const errors = [];
  if (!VERSION.test(pkg.version)) errors.push(`package.json: version ${pkg.version} is not X.Y.Z`);
  if (lock.version !== pkg.version) errors.push(`package-lock.json: version ${lock.version} is not ${pkg.version}`);
  const own = lock.packages?.['']?.version;
  if (own !== pkg.version) errors.push(`package-lock.json: packages[''].version ${own} is not ${pkg.version}`);
  return errors;
}

/** The matches of the `## X.Y.Z` headings, in the order of the file. */
export const versionHeadings = (text) => [...text.matchAll(/^## +(\d+\.\d+\.\d+)[ \t]*$/gm)];

/** `newest` is 'first' or 'last': the place of the newest section. */
export function changelogErrors(text, version, newest) {
  const errors = [];
  const headings = versionHeadings(text);
  const versions = headings.map((match) => match[1]);
  if (newest === 'first') versions.reverse();
  for (let i = 1; i < versions.length; i += 1) {
    const order = compareVersions(versions[i], versions[i - 1]);
    if (order === 0) errors.push(`CHANGELOG.md: section ${versions[i]} is there twice`);
    else if (order < 0) errors.push(`CHANGELOG.md: section ${versions[i]} is out of order`);
  }
  if (versions.at(-1) !== version) {
    errors.push(`CHANGELOG.md: the ${newest} section must be ## ${version}`);
    return errors;
  }
  const heading = newest === 'first' ? headings[0] : headings.at(-1);
  const rest = text.slice(heading.index + heading[0].length);
  const next = rest.search(/^## /m);
  if (!/^- /m.test(next < 0 ? rest : rest.slice(0, next))) errors.push(`CHANGELOG.md: section ${version} has no "- " line`);
  return errors;
}

export function idErrors(pkg, source, internal = []) {
  const contributes = pkg.contributes ?? {};
  const commands = (contributes.commands ?? []).map((item) => item.command);
  const menus = Object.values(contributes.menus ?? {}).flat();
  const ids = new Set([
    ...commands,
    ...Object.values(contributes.views ?? {}).flat().map((view) => view.id),
    ...(pkg.activationEvents ?? []).filter((event) => event.startsWith('onCommand:')).map((event) => event.slice('onCommand:'.length)),
    ...menus.flatMap((item) => [...(item.when ?? '').matchAll(/activeWebviewPanelId == '?([\w.-]+)/g)].map((match) => match[1])),
  ]);
  const registered = new Set([
    ...[...source.matchAll(/registerCommand\(\s*['"`]([\w.]+)['"`]/g)].map((match) => match[1]),
    ...(pkg.activationEvents ?? []).filter((event) => event.startsWith('onCommand:')).map((event) => event.slice('onCommand:'.length)),
  ]);
  return [
    ...[...registered].filter((id) => !commands.includes(id) && !internal.includes(id))
      .map((id) => `package.json: the command ${id} is not in contributes.commands`),
    ...[...ids].filter((id) => !isQuoted(source, id)).map((id) => `package.json: ${id} is not in src/`),
    ...menus
      .filter((item) => item.command && !commands.includes(item.command))
      .map((item) => `package.json: the menu command ${item.command} is not in contributes.commands`),
  ];
}

const OWN_KEYS = /(?:config\(\)\.get|getConfig)<[^(]*>\(\s*'([^']+)'/g;
const PORTFOLIO_KEYS = /portfolio\.get<[^(]*>\(\s*'([^']+)'/g;

const declaredSettings = (pkg) => [pkg.contributes?.configuration ?? []].flat().flatMap((item) => Object.keys(item.properties ?? {}));

/** `pkgs` and `sources` have the keys `budget` and `portfolio`. */
export function settingErrors(pkgs, sources) {
  const reads = [
    { pattern: OWN_KEYS, from: 'budget', to: 'budget' },
    { pattern: OWN_KEYS, from: 'portfolio', to: 'portfolio' },
    { pattern: PORTFOLIO_KEYS, from: 'budget', to: 'portfolio' },
  ];
  return reads.flatMap(({ pattern, from, to }) => {
    const keys = new Set([...sources[from].matchAll(pattern)].map((match) => `${APPS[to].section}.${match[1]}`));
    if (keys.size === 0) return [`${APPS[from].title}: the pattern ${pattern.source} finds no setting key`];
    const declared = declaredSettings(pkgs[to]);
    return [...keys]
      .filter((key) => !declared.includes(key))
      .map((key) => `${APPS[from].title}: the setting ${key} is not in contributes.configuration`);
  });
}

export function contractErrors(budgetSource, portfolioSource) {
  const commands = new Set([...budgetSource.matchAll(/['"`](portfolioReader\.[\w.]+)['"`]/g)].map((match) => match[1]));
  return [...commands]
    .filter((command) => !isQuoted(portfolioSource, command))
    .map((command) => `Budget App calls ${command}, which is not in the Portfolio Reader source`);
}

export function privateFileErrors(names) {
  return names
    .filter((name) => {
      const file = basename(name).toLowerCase();
      if (/\.(db|sqlite|sqlite3|csv|bak|pem|key|vsix)$/.test(file)) return true;
      return (file === '.env' || file.startsWith('.env.')) && file !== '.env.example';
    })
    .map((name) => `private or built file in git: ${name}`);
}

export function checkListErrors(scripts, checks) {
  return Object.keys(scripts)
    .filter((name) => /^(typecheck$|test$|smoke:)/.test(name) && !checks.includes(name))
    .map((name) => `package.json: the script ${name} is not in the checks of scripts/apps.mjs`);
}

/** `files` maps a path to its text. */
export function fixedNameErrors(files, name) {
  const pattern = new RegExp(`${name}-\\d+\\.\\d+\\.\\d+\\.vsix`);
  return Object.entries(files)
    .filter(([, text]) => pattern.test(text))
    .map(([path]) => `${path}: it names a VSIX with a fixed version`);
}

function readSources(folder) {
  return readdirSync(folder, { withFileTypes: true })
    .map((entry) => {
      const path = join(folder, entry.name);
      return entry.isDirectory() ? readSources(path) : readFileSync(path, 'utf8');
    })
    .join('\n');
}

/** All error lines of the repository in `root`. */
export function validate(root = ROOT) {
  const errors = [];
  const pkgs = {};
  const sources = {};
  const read = (path) => readFileSync(join(root, path), 'utf8');
  for (const [key, app] of Object.entries(APPS)) {
    const pkg = JSON.parse(read(`${app.dir}/package.json`));
    pkgs[key] = pkg;
    sources[key] = readSources(join(root, app.dir, 'src'));
    const readmes = [`${app.dir}/README.md`, `${dirname(app.dir)}/README.md`];
    const files = Object.fromEntries([`${app.dir}/package.json`, ...readmes].map((path) => [path, read(path)]));
    const own = [
      ...versionErrors(pkg, JSON.parse(read(`${app.dir}/package-lock.json`))),
      ...changelogErrors(read(`${app.dir}/CHANGELOG.md`), pkg.version, app.newest),
      ...idErrors(pkg, sources[key], app.internalCommands),
      ...checkListErrors(pkg.scripts ?? {}, app.checks),
    ];
    errors.push(...own.map((line) => `${app.dir}/${line}`), ...fixedNameErrors(files, app.name));
  }
  errors.push(...settingErrors(pkgs, sources), ...contractErrors(sources.budget, sources.portfolio));
  const tracked = exec('git', ['ls-files', '-z'], { cwd: root, capture: true }).out.split('\0').filter(Boolean);
  errors.push(...privateFileErrors(tracked));
  return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const errors = validate();
  for (const line of errors) console.error(line);
  console.log(`errors=${errors.length}`);
  process.exit(errors.length === 0 ? 0 : 1);
}
