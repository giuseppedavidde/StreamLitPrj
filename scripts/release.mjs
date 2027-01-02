/**
 * The only way to release an extension, and the guard of `git push`.
 *
 *   node scripts/release.mjs <app>[=patch|minor|major] [<app>...] [--notes <app>=<file>] [--dry-run]
 *   node scripts/release.mjs package <app>      checks + a VSIX of the committed files, without release
 *   node scripts/release.mjs hook <remote>      the pre-push hook (lines of git on stdin)
 *
 * <app> is `budget` or `portfolio`. The state comes from git and GitHub only:
 * the same command without levels and notes continues an interrupted release.
 */
import { copyFileSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { APPS, exec, ROOT, StepError, stopIfInterrupted, watchSignals } from './apps.mjs';
import { runChecks } from './check.mjs';
import { compareVersions, privateFileErrors, versionHeadings } from './validate.mjs';

const SCOPE = [...Object.values(APPS).map((app) => app.dir), 'scripts', '.github', 'package.json'];
const LEVELS = ['patch', 'minor', 'major'];
const VERSION_FILES = ['package.json', 'package-lock.json', 'CHANGELOG.md'];
const NOT_SHIPPED = ['README.md', '.gitignore', '.vscodeignore', '.env.example', 'vitest.config.ts'];
const ZEROS = /^0+$/;

// ── CHANGELOG, notes and versions ───────────────────────────────────────────

/** `newest` is 'first' or 'last'. */
export function newestSection(text, newest) {
  const headings = versionHeadings(text);
  return (newest === 'first' ? headings[0] : headings.at(-1))?.[1] ?? null;
}

export function sectionBody(text, version) {
  const heading = versionHeadings(text).find((match) => match[1] === version);
  if (!heading) return null;
  const rest = text.slice(heading.index + heading[0].length);
  const next = rest.search(/^## /m);
  return (next < 0 ? rest : rest.slice(0, next)).trim() || null;
}

export function insertSection(text, version, notes, newest) {
  const section = `## ${version}\n\n${notes}`;
  const first = text.search(/^## /m);
  if (newest !== 'first' || first < 0) return `${text.trimEnd()}\n\n${section}\n`;
  return `${[text.slice(0, first).trimEnd(), section, text.slice(first).trimEnd()].filter(Boolean).join('\n\n')}\n`;
}

export function readNotes(text) {
  const lines = text.trimEnd().split(/\r?\n/);
  if (!text.trim()) throw new StepError('The notes file is empty.');
  lines.forEach((line, index) => {
    if (line.startsWith('- ') || (index > 0 && /^\s+\S/.test(line))) return;
    throw new StepError(`Notes line ${index + 1} is not a "- " line or its indented continuation.`);
  });
  return lines.join('\n');
}

export function nextVersion(version, level) {
  const [major, minor, patch] = version.split('.').map(Number);
  if (level === 'major') return `${major + 1}.0.0`;
  if (level === 'minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

// ── git ─────────────────────────────────────────────────────────────────────

function context({ root = ROOT, exec: run = exec, checks = runChecks, home = homedir(), log = console.log } = {}) {
  const git = (args, options = {}) => run('git', args, { cwd: root, capture: true, ...options });
  return { root, run, git, checks, home, log };
}

const names = (out) => out.split('\0').map((name) => name.replace(/^\n+/, '')).filter(Boolean);

/** The content of a file in a commit, or null. */
function show(ctx, rev, path) {
  const result = ctx.git(['show', `${rev}:${path}`], { allowFail: true });
  return result.ok ? result.out : null;
}

const commitOf = (ctx, rev) => {
  const result = ctx.git(['rev-parse', '-q', '--verify', `${rev}^{commit}`], { allowFail: true });
  return result.ok ? result.out : null;
};

const isAncestor = (ctx, ancestor, rev) => ctx.git(['merge-base', '--is-ancestor', ancestor, rev], { allowFail: true }).ok;

function onlyScriptsDiffer(ctx, from, to, path) {
  const [before, after] = [from, to].map((rev) => show(ctx, rev, path));
  if (before === null || after === null) return false;
  const rest = (text) => JSON.stringify({ ...JSON.parse(text), scripts: undefined });
  return rest(before) === rest(after);
}

/** The files of `app` that changed between two commits and that need a release. */
function shippedChanges(ctx, app, from, to) {
  const { out } = ctx.git(['diff', '--name-only', '--no-renames', '-z', from, to, '--', app.dir]);
  return names(out).filter((path) => {
    const name = path.slice(app.dir.length + 1);
    if (name.startsWith('test/') || name.startsWith('scripts/') || NOT_SHIPPED.includes(name)) return false;
    return !(name === 'package.json' && onlyScriptsDiffer(ctx, from, to, path));
  });
}

/** Private files in the commits of `sha` that no remote has. `-c` adds the files of a merge commit. */
function privateCommits(ctx, sha) {
  const { out } = ctx.git(['log', '-c', '--format=', '--name-only', '-z', '--diff-filter=AMR', sha, '--not', '--remotes']);
  return privateFileErrors([...new Set(names(out))]);
}

const worktrees = (ctx) => ctx.git(['worktree', 'list', '--porcelain']).out
  .split('\n').filter((line) => line.startsWith('worktree ')).map((line) => line.slice('worktree '.length));

// ── Preconditions ───────────────────────────────────────────────────────────

function requireTools(ctx, publish) {
  for (const [command, option] of [['git', '--version'], ['node', '--version'], ['npm', '--version'], ['unzip', '-v']]) {
    ctx.run(command, [option], { cwd: ctx.root, capture: true, allowFail: true }); // throws if it is not installed
  }
  if (publish && !ctx.run('gh', ['auth', 'status'], { cwd: ctx.root, capture: true, allowFail: true }).ok) {
    throw new StepError('`gh auth status` fails. Run `gh auth login`.');
  }
}

/** Refuses changed tracked files and untracked files in a source folder. */
function requireCommitted(ctx) {
  if (ctx.git(['status', '--porcelain', '--untracked-files=no', '--', ...SCOPE]).out !== '') {
    throw new StepError('There are uncommitted changes in the extensions, scripts/, .github/ or package.json.');
  }
  const folders = (list) => Object.values(APPS).flatMap((app) => list.map((name) => `${app.dir}/${name}`));
  const untracked = [
    ...names(ctx.git(['ls-files', '--others', '-z', '--', ...folders(['src', 'test', 'scripts', 'web', 'cloud'])]).out),
    ...names(ctx.git(['ls-files', '--others', '--exclude-standard', '-z', '--', ...folders(['media']), 'scripts', '.github']).out),
  ];
  if (untracked.length > 0) throw new StepError(`Files that git does not have:\n  ${untracked.join('\n  ')}`);
}

/** The HEAD and the files must not change during the checks, except the version files of this run. */
function requireUnchanged(ctx, head, versionFiles) {
  if (commitOf(ctx, 'HEAD') !== head) throw new StepError('HEAD changed during the checks. Run the command again.');
  const changed = names(ctx.git(['diff', '--name-only', '--no-renames', '-z', 'HEAD', '--', ...SCOPE]).out)
    .filter((path) => !versionFiles.includes(path));
  if (changed.length > 0) throw new StepError(`Files changed during the checks:\n  ${changed.join('\n  ')}`);
}

/** The new release must contain the last one. */
function requireLastRelease(ctx, app, version) {
  const tag = `${app.tagPrefix}${version}`;
  const newest = ctx.git(['tag', '--list', `${app.tagPrefix}*`, '--sort=-v:refname']).out.split('\n')
    .find((name) => name !== tag && /^\d+\.\d+\.\d+$/.test(name.slice(app.tagPrefix.length)));
  if (!newest) return;
  if (!isAncestor(ctx, newest, 'HEAD')) throw new StepError(`HEAD does not contain the last release ${newest}.`);
  if (compareVersions(version, newest.slice(app.tagPrefix.length)) <= 0) {
    throw new StepError(`Version ${version} is not higher than the last release ${newest}.`);
  }
  requireSections(ctx, app, show(ctx, newest, `${app.dir}/CHANGELOG.md`) ?? '', `the release ${newest}`);
}

/** Each CHANGELOG section of `text` must be in HEAD. */
function requireSections(ctx, app, text, source) {
  const own = versionHeadings(show(ctx, 'HEAD', `${app.dir}/CHANGELOG.md`) ?? '').map((match) => match[1]);
  const lost = versionHeadings(text).map((match) => match[1]).filter((version) => !own.includes(version));
  if (lost.length > 0) {
    throw new StepError(`${app.title}: ${source} has the CHANGELOG sections ${lost.join(', ')}, the repository does not.`);
  }
}

function requireInstalled(ctx, app) {
  const extensions = join(ctx.home, '.vscode', 'extensions');
  const list = join(extensions, 'extensions.json');
  if (!existsSync(list)) return;
  for (const item of JSON.parse(readFileSync(list, 'utf8'))) {
    if (item.identifier?.id !== `local.${app.name}` || !item.relativeLocation) continue;
    const changelog = join(extensions, item.relativeLocation, 'changelog.md');
    if (existsSync(changelog)) requireSections(ctx, app, readFileSync(changelog, 'utf8'), 'the installed extension');
  }
}

function warn(ctx, released, remoteTags) {
  const own = realpathSync(ctx.root);
  const dirs = released.map((app) => app.dir);
  for (const path of worktrees(ctx)) {
    if (!existsSync(path) || realpathSync(path) === own) continue;
    const status = ctx.run('git', ['--no-optional-locks', 'status', '--porcelain', '--', ...dirs], { cwd: path, capture: true, allowFail: true });
    if (status.ok && status.out !== '') ctx.log(`Warning: the worktree ${path} has uncommitted files of a released extension.`);
  }
  for (const app of Object.values(APPS)) {
    const pkg = show(ctx, 'origin/main', `${app.dir}/package.json`);
    if (pkg === null) continue;
    const tag = `${app.tagPrefix}${JSON.parse(pkg).version}`;
    if (!remoteTags.has(tag)) ctx.log(`Warning: ${app.title} on origin/main has no tag ${tag}: this version has no release.`);
    else if (shippedChanges(ctx, app, tag, 'origin/main').length > 0) {
      ctx.log(`Warning: ${app.title} on origin/main has changes after ${tag} without a release.`);
    }
  }
}

// ── GitHub release and mode ─────────────────────────────────────────────────

const vsixName = (app, version) => `${app.name}-${version}.vsix`;

function releaseState(ctx, app, version, dryRun) {
  if (dryRun) return { exists: true, draft: false, hasAsset: true, complete: true };
  const tag = `${app.tagPrefix}${version}`;
  const result = ctx.run('gh', ['release', 'view', tag, '--json', 'assets,isDraft'], { cwd: ctx.root, capture: true, allowFail: true });
  if (!result.ok) {
    if (result.err.includes('release not found')) return { exists: false, draft: false, hasAsset: false, complete: false };
    throw new StepError(`\`gh release view ${tag}\` failed: ${result.err}`);
  }
  const { assets, isDraft } = JSON.parse(result.out);
  const hasAsset = assets.some((asset) => asset.name === vsixName(app, version));
  return { exists: true, draft: isDraft, hasAsset, complete: !isDraft && hasAsset };
}

/** 'as-is', 'finish' or 'bump' with its target version. Refuses all other states. */
function findMode(ctx, app, request, remoteTags, dryRun) {
  const version = JSON.parse(readFileSync(join(ctx.root, app.dir, 'package.json'), 'utf8')).version;
  const tag = `${app.tagPrefix}${version}`;
  const changelog = readFileSync(join(ctx.root, app.dir, 'CHANGELOG.md'), 'utf8');
  const asked = request.level !== null || request.notes !== null;
  const plan = { app, version, tag, mode: 'as-is' };

  if (!remoteTags.has(tag)) {
    if (asked) {
      throw new StepError(`${app.title} ${version} is ready and not released: run the command without a level and notes for it.`);
    }
    if (newestSection(changelog, app.newest) !== version) {
      throw new StepError(`${app.title}: the newest CHANGELOG section is not ## ${version}.`);
    }
    return plan;
  }
  if (shippedChanges(ctx, app, tag, 'HEAD').length === 0) {
    if (releaseState(ctx, app, version, dryRun).complete) {
      throw new StepError(`${app.title}: nothing to release, ${tag} is complete. Remove it from the command.`);
    }
    if (asked) throw new StepError(`Run the command without a level and notes to complete ${tag}.`);
    return { ...plan, mode: 'finish' };
  }
  if (request.notes === null) {
    throw new StepError(`${app.title} changed after ${tag}: give a level and a notes file (--notes <app>=<file>).`);
  }
  const state = releaseState(ctx, app, version, dryRun);
  if (!state.complete) {
    const vsix = `${dirname(app.dir)}/${vsixName(app, version)}`;
    const command = state.exists
      ? `gh release upload ${tag} ${vsix}`
      : `gh release create ${tag} ${vsix} --verify-tag --latest=false`;
    ctx.log(`Warning: the release of ${tag} is incomplete. To complete it: ${command}`);
  }
  const target = nextVersion(version, request.level ?? 'patch');
  return { ...plan, mode: 'bump', level: request.level ?? 'patch', version: target, tag: `${app.tagPrefix}${target}` };
}

// ── VSIX and publication ────────────────────────────────────────────────────

/** Copies the VSIX next to the folder of the extension, here and in the main checkout. */
function copyVsix(ctx, app, file, name) {
  const target = join(ctx.root, dirname(app.dir), name);
  copyFileSync(file, target);
  ctx.log(`VSIX: ${target}`);
  const [main] = worktrees(ctx);
  if (realpathSync(main) !== realpathSync(ctx.root)) {
    const other = join(main, dirname(app.dir), name);
    try {
      copyFileSync(target, other);
      ctx.log(`VSIX: ${other}`);
    } catch {
      ctx.log(`Warning: the copy failed. Run: cp "${target}" "${other}"`);
    }
  }
  return target;
}

function publish(ctx, { app, version, tag }, vsix) {
  const gh = (args) => ctx.run('gh', args, { cwd: ctx.root });
  const state = releaseState(ctx, app, version, false);
  if (!state.exists) {
    const notes = sectionBody(readFileSync(join(ctx.root, app.dir, 'CHANGELOG.md'), 'utf8'), version) ?? '';
    gh(['release', 'create', tag, vsix, '--verify-tag', '--latest=false',
      '--title', `${app.title} VS Code extension v${version}`, '--notes', notes]);
  } else {
    if (!state.hasAsset) gh(['release', 'upload', tag, vsix]);
    if (state.draft) gh(['release', 'edit', tag, '--draft=false', '--latest=false']);
  }
  if (!releaseState(ctx, app, version, false).complete) throw new StepError(`The release ${tag} is still incomplete.`);
  const url = ctx.run('gh', ['release', 'view', tag, '--json', 'url', '--jq', '.url'], { cwd: ctx.root, capture: true, allowFail: true });
  ctx.log(`Released ${tag}${url.ok ? `: ${url.out}` : ''}`);
  ctx.log(`Install: code --install-extension "${vsix}"`);
}

// ── Commands ────────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const requests = new Map();
  const notes = new Map();
  let dryRun = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--notes') {
      const value = argv[(i += 1)] ?? '';
      const at = value.indexOf('=');
      const key = value.slice(0, at);
      if (at < 0 || !Object.hasOwn(APPS, key) || notes.has(key)) throw new StepError('Use --notes <app>=<file> once for each extension.');
      const file = resolve(process.env.INIT_CWD ?? process.cwd(), value.slice(at + 1));
      if (!existsSync(file)) throw new StepError(`The notes file does not exist: ${file}`);
      notes.set(key, readNotes(readFileSync(file, 'utf8')));
    } else {
      const [key, level = null, ...rest] = arg.split('=');
      if (!Object.hasOwn(APPS, key) || rest.length > 0 || (level !== null && !LEVELS.includes(level))) {
        throw new StepError(`Unknown argument: ${arg}`);
      }
      const known = requests.get(key)?.level ?? null;
      if (known && level && known !== level) throw new StepError(`Two levels for ${key}: ${known} and ${level}.`);
      requests.set(key, { level: level ?? known, notes: null });
    }
  }
  if (requests.size === 0) throw new StepError('Name an extension: budget or portfolio.');
  for (const [key, text] of notes) {
    if (!requests.has(key)) throw new StepError(`Notes for ${key}, but the command does not name it.`);
    requests.get(key).notes = text;
  }
  return { requests, dryRun };
}

export async function release(argv, deps) {
  const ctx = context(deps);
  const { requests, dryRun } = parseArgs(argv);
  const unwatch = watchSignals();
  const temp = mkdtempSync(join(tmpdir(), 'release-'));
  const kept = [];
  let committed = false;
  const restore = () => {
    for (const { file, copy, written } of kept.splice(0)) {
      if (!written || readFileSync(file).equals(written)) copyFileSync(copy, file);
      else ctx.log(`Warning: ${file} changed during the checks and keeps the new version. Correct it by hand.`);
    }
  };
  try {
    requireTools(ctx, !dryRun);
    const branch = ctx.git(['rev-parse', '--abbrev-ref', 'HEAD']).out;
    if (!dryRun && branch !== 'main') throw new StepError(`A release runs on main, not on ${branch}.`);
    requireCommitted(ctx);
    ctx.git(['fetch', '--tags', 'origin', 'main']);
    if (ctx.git(['rev-list', '--count', 'HEAD..origin/main']).out !== '0') {
      throw new StepError('HEAD is behind origin/main.');
    }
    const secret = privateCommits(ctx, 'HEAD');
    if (secret.length > 0) throw new StepError(secret.join('\n'));
    for (const [key, app] of Object.entries(APPS)) {
      if (!requests.has(key) && shippedChanges(ctx, app, 'origin/main', 'HEAD').length > 0) {
        throw new StepError(`${app.title} also changed after origin/main: name ${key} in the command.`);
      }
    }

    const remoteTags = new Set(ctx.git(['ls-remote', '--tags', '--refs', 'origin']).out
      .split('\n').filter(Boolean).map((line) => line.split('refs/tags/')[1]));
    const plans = [...requests].map(([key, request]) => ({
      key, notes: request.notes, ...findMode(ctx, APPS[key], request, remoteTags, dryRun),
    }));
    for (const { app, version, tag, mode } of plans) {
      requireLastRelease(ctx, app, version);
      requireInstalled(ctx, app);
      const local = commitOf(ctx, `refs/tags/${tag}`);
      // A bump makes a new commit, so each local tag of its version is on another commit.
      if (mode !== 'finish' && local !== null && (mode === 'bump' || local !== commitOf(ctx, 'HEAD'))) {
        throw new StepError(`The local tag ${tag} is on another commit.`);
      }
    }
    warn(ctx, plans.map((plan) => plan.app), remoteTags);

    const head = commitOf(ctx, 'HEAD');
    const bumps = plans.filter((plan) => plan.mode === 'bump');
    const versionFiles = bumps.flatMap(({ app }) => VERSION_FILES.map((name) => `${app.dir}/${name}`));
    versionFiles.forEach((path, index) => {
      const copy = join(temp, `${index}-${basename(path)}`);
      copyFileSync(join(ctx.root, path), copy);
      kept.push({ file: join(ctx.root, path), copy });
    });
    for (const { app, level, version, notes } of bumps) {
      ctx.run('npm', ['version', level, '--no-git-tag-version'], { cwd: join(ctx.root, app.dir), capture: true });
      const changelog = join(ctx.root, app.dir, 'CHANGELOG.md');
      writeFileSync(changelog, insertSection(readFileSync(changelog, 'utf8'), version, notes, app.newest));
    }
    for (const item of kept) item.written = readFileSync(item.file);

    const files = await ctx.checks({ root: ctx.root, outDir: temp });
    await stopIfInterrupted();
    requireUnchanged(ctx, head, versionFiles);
    const edited = kept.filter(({ file, written }) => !readFileSync(file).equals(written));
    if (edited.length > 0) throw new StepError(`Files changed during the checks:\n  ${edited.map(({ file }) => file).join('\n  ')}`);

    if (dryRun) {
      restore();
      for (const { app, version, mode } of plans) ctx.log(`Dry run: ${app.title} ${version} is ready (${mode}).`);
      ctx.log('Dry run: no commit, no tag, no push, no VSIX.');
      return;
    }
    if (bumps.length > 0) {
      const message = `Release ${bumps.map(({ app, version }) => `${app.title} v${version}`).join(' and ')}`;
      ctx.git(['commit', '-m', message, '--', ...versionFiles]);
      committed = true;
    }
    await stopIfInterrupted();

    const pushed = plans.filter((plan) => plan.mode !== 'finish');
    if (pushed.length > 0) {
      const created = [];
      for (const { tag } of pushed) {
        if (commitOf(ctx, `refs/tags/${tag}`) !== null) continue;
        ctx.git(['tag', tag]);
        created.push(tag);
      }
      try {
        ctx.run('git', ['push', '--atomic', 'origin', 'HEAD:refs/heads/main', ...pushed.map(({ tag }) => `refs/tags/${tag}`)], {
          cwd: ctx.root, env: { ...process.env, RELEASE_CHECKED_SHA: commitOf(ctx, 'HEAD') },
        });
      } catch (error) {
        for (const tag of created) ctx.git(['tag', '-d', tag]);
        throw new StepError(`${error.message}\nThe push failed. Run the command again without levels and notes.`);
      }
    }

    const copies = plans.map((plan) => copyVsix(ctx, plan.app, files[plan.key], vsixName(plan.app, plan.version)));
    plans.forEach((plan, index) => publish(ctx, plan, copies[index]));
  } finally {
    if (!committed) restore();
    rmSync(temp, { recursive: true, force: true });
    unwatch();
  }
}

/** A VSIX of the committed files for a local installation. Its name holds the commit. */
export async function packageApp(key, deps) {
  const ctx = context(deps);
  if (!Object.hasOwn(APPS, key)) throw new StepError(`Unknown extension: ${key}. Use budget or portfolio.`);
  const app = APPS[key];
  const unwatch = watchSignals();
  const temp = mkdtempSync(join(tmpdir(), 'package-'));
  try {
    requireCommitted(ctx);
    const head = commitOf(ctx, 'HEAD');
    const short = ctx.git(['rev-parse', '--short', 'HEAD']).out;
    const { version } = JSON.parse(readFileSync(join(ctx.root, app.dir, 'package.json'), 'utf8'));
    const files = await ctx.checks({ root: ctx.root, outDir: temp });
    await stopIfInterrupted();
    requireUnchanged(ctx, head, []);
    const target = copyVsix(ctx, app, files[key], `${app.name}-${version}-${short}.vsix`);
    ctx.log(`Install: code --install-extension "${target}"`);
  } finally {
    rmSync(temp, { recursive: true, force: true });
    unwatch();
  }
}

/** `lines` are the lines of the pre-push hook: `<local ref> <local sha> <remote ref> <remote sha>`. */
export function hook(remote, lines, deps) {
  const ctx = context(deps);
  const checked = process.env.RELEASE_CHECKED_SHA;
  const errors = [];
  for (const line of lines) {
    const [, localSha, remoteRef, remoteSha] = line.trim().split(/\s+/);
    if (!localSha || ZEROS.test(localSha)) continue; // empty line or deletion
    errors.push(...privateCommits(ctx, localSha));
    const commit = commitOf(ctx, localSha);

    const tagged = Object.values(APPS).find((app) => remoteRef.startsWith(`refs/tags/${app.tagPrefix}`));
    if (tagged && checked !== commit) {
      errors.push(`${remoteRef} is a release tag of ${tagged.title}: only \`npm run release\` can push it.`);
    }
    if (remoteRef !== 'refs/heads/main' || ZEROS.test(remoteSha)) continue;
    if (commitOf(ctx, remoteSha) === null) {
      errors.push(`The commit of main on ${remote} is not here. Run \`git fetch\`.`);
    } else if (!isAncestor(ctx, remoteSha, localSha)) {
      errors.push('A forced push of main is not permitted.');
    } else if (checked !== commit) {
      for (const app of Object.values(APPS)) {
        if (shippedChanges(ctx, app, remoteSha, localSha).length > 0) {
          errors.push(`${app.title} changed: only \`npm run release\` can push it to main.`);
        }
      }
    }
  }
  if (errors.length > 0) throw new StepError(`Push refused:\n  ${[...new Set(errors)].join('\n  ')}`);
}

async function main(argv) {
  const [command, ...rest] = argv;
  if (command === 'hook') return hook(rest[0], readFileSync(0, 'utf8').split('\n'));
  if (command === 'package') {
    if (rest.length !== 1) throw new StepError('Use: release.mjs package <app>');
    return packageApp(rest[0]);
  }
  // npm keeps a `--dry-run` without `--` for itself, and the script would do a real release.
  if (process.env.npm_config_dry_run === 'true' && !argv.includes('--dry-run')) {
    throw new StepError('npm took --dry-run. Write: npm run release -- <app> --dry-run');
  }
  return release(argv);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`\n❌ ${error instanceof StepError ? error.message : error.stack}`);
    process.exit(1);
  });
}
