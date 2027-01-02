/** The release and the hook in temporary repositories: `git` is real, `npm`, `gh` and the checks are not. */
import assert from 'node:assert/strict';
import {
  chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { APPS, exec, ROOT, StepError } from '../apps.mjs';
import { hook, insertSection, nextVersion, packageApp, readNotes, release, sectionBody } from '../release.mjs';

for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'INIT_CWD', 'RELEASE_CHECKED_SHA']) delete process.env[name];
Object.assign(process.env, {
  GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.invalid',
});

const B = APPS.budget;
const P = APPS.portfolio;
const ZERO = '0'.repeat(40);

/** A repository with both extensions at 0.1.0, a bare origin and an empty home. */
function setup(t, { released = true } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'rel-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const origin = join(base, 'origin.git');
  const root = join(base, 'work');
  const home = join(base, 'home');
  mkdirSync(root);
  mkdirSync(home);

  const git = (...args) => exec('git', args, { cwd: root, capture: true }).out;
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const read = (path) => readFileSync(join(root, path), 'utf8');
  const commit = (path, text = `${Math.random()}\n`) => {
    write(path, text);
    git('add', '-f', path);
    git('commit', '-q', '-m', `change ${path}`);
    return git('rev-parse', 'HEAD');
  };
  const remote = () => exec('git', ['for-each-ref', '--format=%(refname) %(objectname)'], { cwd: origin, capture: true }).out;

  exec('git', ['init', '-q', '--bare', '-b', 'main', origin], { capture: true });
  exec('git', ['init', '-q', '-b', 'main', root], { capture: true });
  for (const app of [B, P]) {
    write(`${app.dir}/package.json`, `${JSON.stringify({ name: app.name, version: '0.1.0', scripts: { test: 'x' } }, null, 2)}\n`);
    write(`${app.dir}/package-lock.json`, `${JSON.stringify({ version: '0.1.0', packages: { '': { version: '0.1.0' } } }, null, 2)}\n`);
    write(`${app.dir}/CHANGELOG.md`, '# Changelog\n\n## 0.1.0\n\n- first\n');
    write(`${app.dir}/src/a.ts`, 'a\n');
    write(`${app.dir}/test/a.test.ts`, 'a\n');
    write(`${app.dir}/README.md`, 'readme\n');
  }
  write('.gitignore', '*.csv\n*.vsix\n');
  write('Other/x.txt', 'x\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'start');
  git('remote', 'add', 'origin', origin);
  git('push', '-q', '-u', 'origin', 'main');

  // The fake GitHub: tag → { assets, isDraft, notes }.
  const releases = new Map();
  const calls = [];
  const fail = {};
  if (released) {
    for (const app of [B, P]) {
      const tag = `${app.tagPrefix}0.1.0`;
      git('tag', tag);
      git('push', '-q', 'origin', `refs/tags/${tag}`);
      releases.set(tag, { assets: [`${app.name}-0.1.0.vsix`], isDraft: false, notes: '- first' });
    }
  }

  const answer = (ok, { out = '', err = '', allowFail = false } = {}) => {
    if (!ok && !allowFail) throw new StepError(`Failed: ${err}`);
    return { ok, out, err };
  };
  function gh(args, { allowFail }) {
    const [group, action, tag, file] = args;
    calls.push(`gh ${group} ${action}`);
    const no = (err) => answer(false, { err, allowFail });
    if (fail[`${group} ${action}`]) return no(fail[`${group} ${action}`]);
    if (group === 'auth') return answer(true);
    const found = releases.get(tag);
    if (action === 'view') {
      if (!found) return no('release not found');
      const out = args.includes('url')
        ? `https://example.invalid/${tag}`
        : JSON.stringify({ assets: found.assets.map((name) => ({ name })), isDraft: found.isDraft });
      return answer(true, { out });
    }
    if (action === 'create') {
      assert.ok(args.includes('--verify-tag') && remote().includes(`refs/tags/${tag} `), 'the tag is on origin');
      assert.ok(existsSync(file));
      releases.set(tag, { assets: [basename(file)], isDraft: false, notes: args[args.indexOf('--notes') + 1] });
    }
    if (action === 'upload') found.assets.push(basename(file));
    if (action === 'edit') found.isDraft = false;
    return answer(true);
  }
  function npm(args, { cwd }) {
    if (args[0] === '--version') return answer(true, { out: '10.0.0' });
    assert.equal(args[0], 'version');
    for (const name of ['package.json', 'package-lock.json']) {
      const json = JSON.parse(readFileSync(join(cwd, name), 'utf8'));
      json.version = nextVersion(json.version, args[1]);
      if (json.packages) json.packages[''].version = json.version;
      writeFileSync(join(cwd, name), `${JSON.stringify(json, null, 2)}\n`);
    }
    return answer(true);
  }
  const fake = (command, args, options = {}) => {
    if (command === 'gh') return gh(args, options);
    if (command === 'npm') return npm(args, options);
    if (command === 'git' && args[0] === 'push') calls.push(`git ${args.join(' ')}`);
    return exec(command, args, { ...options, capture: true });
  };

  const during = {};
  const checks = async ({ outDir }) => {
    await during.run?.();
    return Object.fromEntries(Object.entries(APPS).map(([key, app]) => {
      const { version } = JSON.parse(read(`${app.dir}/package.json`));
      const file = join(outDir, `${app.name}-${version}.vsix`);
      writeFileSync(file, `vsix ${key}`);
      return [key, file];
    }));
  };
  const logs = [];
  const deps = { root, exec: fake, checks, home, log: (line) => logs.push(line) };

  const notes = join(base, 'notes.md');
  writeFileSync(notes, '- a new thing\n  on two lines\n');
  const noted = (...keys) => keys.flatMap((key) => [key, '--notes', `${key}=${notes}`]);

  /** The files of an extension and the refs, to compare before and after a refusal. */
  const state = () => JSON.stringify([
    remote(), git('rev-parse', 'HEAD'), git('tag', '--list'),
    ...[B, P].flatMap((app) => ['package.json', 'package-lock.json', 'CHANGELOG.md'].map((name) => read(`${app.dir}/${name}`))),
  ]);

  return { base, root, origin, home, git, write, read, commit, remote, releases, calls, fail, during, deps, notes, noted, logs, state };
}

const tagOf = (app, version) => `${app.tagPrefix}${version}`;
const pushes = (repo) => repo.calls.filter((call) => call.startsWith('git push'));

test('reads the notes and adds a section in both orders', () => {
  assert.equal(readNotes('- a\n  more\n- b\n'), '- a\n  more\n- b');
  assert.throws(() => readNotes('\n'), /empty/);
  assert.throws(() => readNotes('text\n'), /line 1/);
  assert.throws(() => readNotes('- a\n\n- b\n'), /line 2/);
  const first = insertSection('# C\n\n## 1.0.0\n\n- a\n', '1.1.0', '- b', 'first');
  assert.equal(first, '# C\n\n## 1.1.0\n\n- b\n\n## 1.0.0\n\n- a\n');
  assert.equal(insertSection('## 1.0.0\n\n- a\n\n', '1.1.0', '- b', 'last'), '## 1.0.0\n\n- a\n\n## 1.1.0\n\n- b\n');
  assert.equal(sectionBody(first, '1.0.0'), '- a');
  assert.deepEqual(['patch', 'minor', 'major'].map((level) => nextVersion('1.2.3', level)), ['1.2.4', '1.3.0', '2.0.0']);
});

test('1: as-is pushes main and the tag, and releases the VSIX with the notes', async (t) => {
  const repo = setup(t, { released: false });
  await release(['budget'], repo.deps);
  const tag = tagOf(B, '0.1.0');
  assert.ok(repo.remote().includes(`refs/tags/${tag} ${repo.git('rev-parse', 'HEAD')}`));
  assert.deepEqual(repo.releases.get(tag), { assets: [`${B.name}-0.1.0.vsix`], isDraft: false, notes: '- first' });
  assert.ok(existsSync(join(repo.root, 'Budget_App', `${B.name}-0.1.0.vsix`)));
});

test('2: bump adds the section at the end for Budget App and at the start for Portfolio Reader', async (t) => {
  const repo = setup(t);
  repo.commit(`${B.dir}/src/a.ts`);
  await release(repo.noted('budget'), repo.deps);
  repo.commit(`${P.dir}/src/a.ts`);
  await release(repo.noted('portfolio'), repo.deps);
  const section = '## 0.1.1\n\n- a new thing\n  on two lines';
  assert.equal(repo.read(`${B.dir}/CHANGELOG.md`), `# Changelog\n\n## 0.1.0\n\n- first\n\n${section}\n`);
  assert.equal(repo.read(`${P.dir}/CHANGELOG.md`), `# Changelog\n\n${section}\n\n## 0.1.0\n\n- first\n`);
  assert.equal(repo.git('log', '-1', '--format=%s'), `Release ${P.title} v0.1.1`);
  assert.equal(repo.git('rev-parse', 'HEAD'), repo.git('rev-parse', 'origin/main'));
});

test('3: one command releases both extensions with one push', async (t) => {
  const repo = setup(t);
  repo.commit(`${B.dir}/src/a.ts`);
  repo.commit(`${P.dir}/src/a.ts`);
  await release(repo.noted('budget', 'portfolio'), repo.deps);
  assert.equal(pushes(repo).length, 1);
  assert.equal(repo.git('log', '-1', '--format=%s'), `Release ${B.title} v0.1.1 and ${P.title} v0.1.1`);
  for (const app of [B, P]) {
    assert.ok(repo.remote().includes(`refs/tags/${tagOf(app, '0.1.1')} `));
    assert.ok(repo.releases.has(tagOf(app, '0.1.1')));
  }
});

test('4: each precondition refuses, and nothing new is on origin', async (t) => {
  /** `arrange` prepares a repository with a changed budget source that could otherwise be released. */
  const refuses = (name, pattern, arrange, argv = (repo) => repo.noted('budget')) => t.test(name, async (s) => {
    const repo = setup(s);
    repo.commit(`${B.dir}/src/a.ts`);
    await arrange?.(repo, s);
    const before = repo.state();
    await assert.rejects(release(argv(repo), repo.deps), pattern);
    assert.equal(repo.state(), before);
  });

  await refuses('a tool is not installed', /unzip is not installed/, (repo) => {
    const run = repo.deps.exec;
    repo.deps.exec = (command, ...rest) => {
      if (command === 'unzip') throw new StepError('unzip is not installed.');
      return run(command, ...rest);
    };
  });
  await refuses('gh has no login', /gh auth status/, (repo) => { repo.fail['auth status'] = 'no login'; });
  await refuses('the branch is not main', /not on other/, (repo) => repo.git('switch', '-q', '-c', 'other'));
  await refuses('a tracked file has a change', /uncommitted/, (repo) => repo.write(`${B.dir}/src/a.ts`, 'dirty\n'));
  await refuses('a source file is untracked', /git does not have/, (repo) => repo.write(`${P.dir}/src/new.ts`, 'new\n'));
  await refuses('HEAD is behind origin/main', /behind/, (repo) => {
    repo.commit('Other/x.txt');
    repo.git('push', '-q', 'origin', 'main');
    repo.git('reset', '-q', '--hard', 'HEAD~1');
  });
  await refuses('a commit has a private file', /private or built file in git: Other\/a\.db/, (repo) => repo.commit('Other/a.db'));
  await refuses('the other extension changed', /name portfolio/, (repo) => repo.commit(`${P.dir}/src/a.ts`));
  await refuses('the version is not higher than the newest tag', /not higher/, (repo) => {
    repo.git('tag', tagOf(B, '0.5.0'));
  });
  await refuses('a section of the last release is lost', /0\.0\.9/, (repo) => {
    repo.git('switch', '-q', '-c', 'side');
    repo.commit(`${B.dir}/CHANGELOG.md`, '# Changelog\n\n## 0.0.9\n\n- lost\n\n## 0.1.0\n\n- first\n');
    const side = repo.git('rev-parse', 'HEAD');
    repo.git('switch', '-q', 'main');
    repo.git('merge', '-q', '--no-ff', '-s', 'ours', '-m', 'merge', side);
    repo.git('tag', '-f', tagOf(B, '0.1.0'), side);
    repo.git('push', '-q', '-f', 'origin', `refs/tags/${tagOf(B, '0.1.0')}`);
    repo.commit(`${B.dir}/src/a.ts`);
  });
  await refuses('the installed extension has a section that the repository does not have', /installed extension/, (repo) => {
    const folder = join(repo.home, '.vscode', 'extensions', 'local.installed');
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, '..', 'extensions.json'),
      JSON.stringify([{ identifier: { id: `local.${B.name}` }, relativeLocation: 'local.installed' }]));
    writeFileSync(join(folder, 'changelog.md'), '## 0.1.0\n\n- first\n\n## 0.10.0\n\n- only installed\n');
  });
  await refuses('the local tag is on another commit', /local tag/, (repo) => repo.git('tag', tagOf(B, '0.1.1'), 'HEAD~1'));
  await refuses('a level for a version that is not released', /without a level/, (repo) => {
    repo.git('push', '-q', 'origin', `:refs/tags/${tagOf(B, '0.1.0')}`);
    repo.git('tag', '-d', tagOf(B, '0.1.0'));
  });
  await refuses('no notes for a changed extension', /give a level and a notes file/, undefined, () => ['budget=minor']);
  await t.test('nothing to release', async (s) => {
    const repo = setup(s);
    const before = repo.state();
    await assert.rejects(release(['portfolio'], repo.deps), /nothing to release/);
    assert.equal(repo.state(), before);
  });
  await refuses('a level for an incomplete release', /without a level and notes to complete/, (repo) => {
    repo.releases.delete(tagOf(P, '0.1.0'));
  }, (repo) => [...repo.noted('budget'), 'portfolio=patch']);
});

test('5: a failed check restores the files and makes no commit and no tag', async (t) => {
  const repo = setup(t);
  repo.commit(`${B.dir}/src/a.ts`);
  const before = repo.state();
  repo.during.run = () => { throw new StepError('a check failed'); };
  await assert.rejects(release(repo.noted('budget'), repo.deps), /a check failed/);
  assert.equal(repo.state(), before);
  assert.equal(repo.git('status', '--porcelain'), '');
});

test('6: a dry run changes nothing', async (t) => {
  const repo = setup(t);
  repo.git('switch', '-q', '-c', 'feature');
  repo.commit(`${B.dir}/src/a.ts`);
  const before = repo.state();
  await release([...repo.noted('budget'), '--dry-run'], repo.deps);
  assert.equal(repo.state(), before);
  assert.equal(repo.git('status', '--porcelain'), '');
  assert.ok(!existsSync(join(repo.root, 'Budget_App', `${B.name}-0.1.1.vsix`)));
  assert.deepEqual(repo.calls.filter((call) => call.startsWith('gh')), []);
});

test('7: a commit during the checks stops the release', async (t) => {
  const repo = setup(t);
  repo.commit(`${B.dir}/src/a.ts`);
  const before = repo.remote();
  repo.during.run = () => repo.commit('Other/x.txt');
  await assert.rejects(release(repo.noted('budget'), repo.deps), /HEAD changed/);
  assert.equal(repo.remote(), before);
  assert.equal(repo.git('status', '--porcelain'), '');
});

test('8: a failed push removes the tag, and the second run completes the release', async (t) => {
  const repo = setup(t);
  repo.commit(`${B.dir}/src/a.ts`);
  const blocker = join(repo.origin, 'hooks', 'pre-receive');
  writeFileSync(blocker, '#!/bin/sh\nexit 1\n');
  chmodSync(blocker, 0o755);
  await assert.rejects(release(repo.noted('budget'), repo.deps), /without levels and notes/);
  assert.equal(repo.git('tag', '--list', tagOf(B, '0.1.1')), '');
  assert.equal(repo.git('log', '-1', '--format=%s'), `Release ${B.title} v0.1.1`);
  rmSync(blocker);
  await release(['budget'], repo.deps);
  assert.ok(repo.releases.has(tagOf(B, '0.1.1')));
});

test('9: after a failed `gh release create`, the next run finishes without a push', async (t) => {
  const repo = setup(t);
  repo.commit(`${B.dir}/src/a.ts`);
  repo.fail['release create'] = 'HTTP 502';
  await assert.rejects(release(repo.noted('budget'), repo.deps), /502/);
  delete repo.fail['release create'];
  repo.commit('Other/x.txt');
  const before = repo.remote();
  repo.calls.length = 0;
  await release(['budget'], repo.deps);
  assert.deepEqual(pushes(repo), []);
  assert.equal(repo.remote(), before);
  assert.ok(repo.releases.has(tagOf(B, '0.1.1')));
});

test('10: a network error of `gh release view` stops the script', async (t) => {
  const repo = setup(t);
  repo.fail['release view'] = 'error connecting to api.github.com';
  await assert.rejects(release(['budget'], repo.deps), /error connecting/);
  assert.ok(!repo.calls.some((call) => /release (create|upload|edit)/.test(call)));
});

test('11: finish publishes a draft', async (t) => {
  const repo = setup(t);
  repo.releases.get(tagOf(B, '0.1.0')).isDraft = true;
  await release(['budget'], repo.deps);
  assert.equal(repo.releases.get(tagOf(B, '0.1.0')).isDraft, false);
  assert.ok(repo.calls.includes('gh release edit'));
  assert.ok(!repo.calls.includes('gh release upload'));
});

test('12: SIGINT during the checks restores the files', async (t) => {
  const repo = setup(t);
  repo.commit(`${B.dir}/src/a.ts`);
  const before = repo.state();
  repo.during.run = () => process.kill(process.pid, 'SIGINT');
  await assert.rejects(release(repo.noted('budget'), repo.deps), /Interrupted/);
  assert.equal(repo.state(), before);
  assert.equal(repo.git('status', '--porcelain'), '');
});

test('13: a failed `git commit` leaves the index and the files equal to HEAD', async (t) => {
  const repo = setup(t);
  repo.commit(`${B.dir}/src/a.ts`);
  const before = repo.state();
  writeFileSync(join(repo.root, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\nexit 1\n');
  chmodSync(join(repo.root, '.git', 'hooks', 'pre-commit'), 0o755);
  await assert.rejects(release(repo.noted('budget'), repo.deps), /git commit/);
  assert.equal(repo.state(), before);
  assert.equal(repo.git('status', '--porcelain'), '');
});

test('14: HEAD without the newest tag is refused', async (t) => {
  const repo = setup(t);
  repo.git('switch', '-q', '-c', 'side');
  repo.commit(`${B.dir}/src/b.ts`);
  repo.git('tag', tagOf(B, '0.1.1'));
  repo.git('push', '-q', 'origin', `refs/tags/${tagOf(B, '0.1.1')}`);
  repo.git('switch', '-q', 'main');
  repo.commit(`${B.dir}/src/a.ts`);
  const before = repo.state();
  await assert.rejects(release([...repo.noted('budget'), 'budget=minor'], repo.deps), /does not contain the last release/);
  assert.equal(repo.state(), before);
});

test('15: an ignored file in test/ is refused', async (t) => {
  const repo = setup(t);
  repo.commit(`${B.dir}/src/a.ts`);
  repo.write(`${B.dir}/test/x.csv`, 'x\n');
  await assert.rejects(release(repo.noted('budget'), repo.deps), /test\/x\.csv/);
});

test('16: a changed file of another project does not stop the release', async (t) => {
  const repo = setup(t);
  repo.commit(`${B.dir}/src/a.ts`);
  repo.write('Other/x.txt', 'in work\n');
  await release(repo.noted('budget'), repo.deps);
  assert.ok(repo.releases.has(tagOf(B, '0.1.1')));
  assert.equal(repo.git('status', '--porcelain'), ' M Other/x.txt');
});

test('17: a repeated extension uses the level, and two levels are refused', async (t) => {
  const repo = setup(t);
  repo.commit(`${B.dir}/src/a.ts`);
  await assert.rejects(release(['budget=patch', 'budget=minor'], repo.deps), /Two levels/);
  await assert.rejects(release(['budget=huge'], repo.deps), /Unknown argument/);
  await release([...repo.noted('budget'), 'budget=minor'], repo.deps);
  assert.ok(repo.releases.has(tagOf(B, '0.2.0')));
  assert.equal(repo.releases.size, 3);
});

test('18: package refuses an uncommitted file', async (t) => {
  const repo = setup(t);
  repo.write(`${B.dir}/src/a.ts`, 'dirty\n');
  await assert.rejects(packageApp('budget', repo.deps), /uncommitted/);
});

test('19: package does not change the VSIX of the release', async (t) => {
  const repo = setup(t);
  const released = `Budget_App/${B.name}-0.1.0.vsix`;
  repo.write(released, 'published\n');
  repo.commit(`${B.dir}/src/a.ts`);
  await packageApp('budget', repo.deps);
  assert.equal(repo.read(released), 'published\n');
  assert.ok(existsSync(join(repo.root, `Budget_App/${B.name}-0.1.0-${repo.git('rev-parse', '--short', 'HEAD')}.vsix`)));
});

const line = (ref, local, remoteSha) => `${ref} ${local} ${ref} ${remoteSha}`;

test('20: the hook permits another branch, other projects, tests and scripts of package.json', (t) => {
  const repo = setup(t);
  const base = repo.git('rev-parse', 'HEAD');
  repo.commit('Other/x.txt');
  repo.commit(`${B.dir}/test/a.test.ts`);
  const pkg = JSON.parse(repo.read(`${P.dir}/package.json`));
  const main = repo.commit(`${P.dir}/package.json`, JSON.stringify({ ...pkg, scripts: { test: 'y' } }));
  hook('origin', [line('refs/heads/main', main, base)], repo.deps);
  const branch = repo.commit(`${B.dir}/src/a.ts`);
  hook('origin', [line('refs/heads/feature', branch, ZERO), ''], repo.deps);
  hook('origin', [`(delete) ${ZERO} refs/heads/feature ${branch}`], repo.deps);
});

test('21: the hook refuses a changed extension and a hand-made release tag', (t) => {
  const repo = setup(t);
  const base = repo.git('rev-parse', 'HEAD');
  const head = repo.commit(`${B.dir}/src/a.ts`);
  assert.throws(() => hook('origin', [line('refs/heads/main', head, base)], repo.deps), /Budget App changed/);
  const tag = `refs/tags/${tagOf(P, '0.2.0')}`;
  assert.throws(() => hook('origin', [line(tag, head, ZERO)], repo.deps), /release tag of Portfolio Reader/);
  t.after(() => { delete process.env.RELEASE_CHECKED_SHA; });
  process.env.RELEASE_CHECKED_SHA = head;
  hook('origin', [line('refs/heads/main', head, base), line(tag, head, ZERO)], repo.deps);
});

test('22: the hook refuses a forced push of main', (t) => {
  const repo = setup(t);
  const base = repo.git('rev-parse', 'HEAD');
  const theirs = repo.commit('Other/x.txt');
  repo.git('reset', '-q', '--hard', base);
  const ours = repo.commit('Other/y.txt');
  assert.throws(() => hook('origin', [line('refs/heads/main', ours, theirs)], repo.deps), /forced push/);
  assert.throws(() => hook('origin', [line('refs/heads/main', ours, 'a'.repeat(40))], repo.deps), /git fetch/);
});

test('23: the hook refuses a private file that a later commit removes, or that a merge adds', (t) => {
  const repo = setup(t);
  repo.git('switch', '-q', '-c', 'feature');
  repo.commit('Other/a.db');
  repo.git('rm', '-q', 'Other/a.db');
  repo.git('commit', '-q', '-m', 'remove');
  const head = repo.git('rev-parse', 'HEAD');
  assert.throws(() => hook('origin', [line('refs/heads/feature', head, ZERO)], repo.deps), /Other\/a\.db/);

  repo.git('switch', '-q', '-c', 'second', 'main');
  repo.commit('Other/y.txt');
  repo.git('switch', '-q', '-c', 'third', 'main');
  repo.commit('Other/z.txt');
  repo.git('merge', '-q', '--no-commit', '--no-ff', 'second');
  repo.write('Other/merge.key', 'k\n');
  repo.git('add', 'Other/merge.key');
  repo.git('commit', '-q', '-m', 'merge');
  const merged = repo.git('rev-parse', 'HEAD');
  assert.throws(() => hook('origin', [line('refs/heads/third', merged, ZERO)], repo.deps), /Other\/merge\.key/);
});

test('24: a real `git push` obeys the hook', async (t) => {
  const repo = setup(t);
  cpSync(join(ROOT, 'scripts'), join(repo.root, 'scripts'), { recursive: true });
  repo.git('add', 'scripts');
  repo.git('commit', '-q', '-m', 'scripts');
  repo.git('config', 'core.hooksPath', 'scripts/git-hooks');
  const push = (...args) => exec('git', ['push', ...args], { cwd: repo.root, capture: true, allowFail: true });

  assert.equal(push('origin', 'main').ok, true);
  repo.commit(`${B.dir}/src/a.ts`);
  const refused = push('origin', 'main');
  assert.equal(refused.ok, false);
  assert.match(refused.err, /Budget App changed/);
  await release(repo.noted('budget'), repo.deps);
  assert.ok(repo.remote().includes(`refs/tags/${tagOf(B, '0.1.1')} `));
});

test('25: a dry run keeps an edit of a version file and refuses', async (t) => {
  const repo = setup(t);
  repo.commit(`${B.dir}/src/a.ts`);
  const path = `${B.dir}/CHANGELOG.md`;
  repo.during.run = () => repo.write(path, `${repo.read(path)}\nedit of a parallel session\n`);
  await assert.rejects(release([...repo.noted('budget'), '--dry-run'], repo.deps), /Files changed during the checks/);
  assert.match(repo.read(path), /edit of a parallel session/);
});

test('26: an edit of a version file during the checks stops the release', async (t) => {
  const repo = setup(t);
  repo.commit(`${B.dir}/src/a.ts`);
  const path = `${B.dir}/package.json`;
  repo.during.run = () => {
    repo.write(path, `${JSON.stringify({ ...JSON.parse(repo.read(path)), main: './unchecked.js' }, null, 2)}\n`);
  };
  const before = repo.remote();
  await assert.rejects(release(repo.noted('budget'), repo.deps), /Files changed during the checks/);
  assert.equal(repo.remote(), before);
  assert.match(repo.read(path), /unchecked\.js/);
});
