import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DataRepo, findDataRepo } from '../src/git/dataRepo';
import { writeSummaryFile } from '../src/importers/store';

beforeAll(() => {
  vi.stubEnv('GIT_CONFIG_GLOBAL', '/dev/null');
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
});
afterAll(() => vi.unstubAllEnvs());

let base: string;
let remote: string;
let one: string;
let two: string;

const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' });
const write = (repo: string, name: string, text: string): void => {
  mkdirSync(join(repo, 'Portfolio'), { recursive: true });
  writeFileSync(join(repo, name), text);
};
const clone = (name: string): string => {
  const path = join(base, name, 'Data_for_Analysis');
  git(base, 'clone', remote, path);
  git(path, 'config', 'user.name', 'Test');
  git(path, 'config', 'user.email', 'test@example.test');
  return path;
};
const publish = async (repo: string, name: string, text: string): Promise<void> => {
  write(repo, name, text);
  await new DataRepo(repo).commit('change');
  await new DataRepo(repo).push();
};

beforeEach(async () => {
  base = mkdtempSync(join(tmpdir(), 'datarepo-'));
  remote = join(base, 'Data_for_Analysis.git');
  git(base, 'init', '--bare', '-b', 'main', remote);
  one = clone('one');
  git(one, 'checkout', '-b', 'main');
  writeFileSync(join(one, 'readme'), 'x');
  git(one, 'add', 'readme');
  git(one, 'commit', '-m', 'init');
  git(one, 'push', '-u', 'origin', 'main');
  two = clone('two');
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

describe('DataRepo', () => {
  it('finds a sibling clone by its origin URL', async () => {
    expect(await findDataRepo('', [join(base, 'one', 'project', 'sub')])).toBe(one);
    expect(await findDataRepo('/configured', [])).toBe('/configured');
    // A portfolio CSV inside the clone is enough.
    expect(await findDataRepo('', [join(one, 'My_Portfolio.csv')])).toBe(one);
    expect(await findDataRepo('', [join(base, 'none')])).toBeNull();
  });

  it('keeps the summary file out of git', async () => {
    mkdirSync(join(one, 'Portfolio'), { recursive: true });
    const repo = new DataRepo(one);
    writeSummaryFile(one, '{}\n');
    expect((await repo.status()).changes).toEqual([]);
    expect(await repo.commit('m')).toBe('Niente da salvare.');
    writeSummaryFile(one, '{"a":1}\n');
    expect(readFileSync(join(one, 'Portfolio', 'local', 'summary.json'), 'utf8')).toBe('{"a":1}\n');
  });

  it('commits only Portfolio and pushes', async () => {
    writeFileSync(join(one, 'other'), 'private');
    git(one, 'add', 'other');
    const repo = new DataRepo(one);
    expect(await repo.commit('m')).toBe('Niente da salvare.');
    write(one, 'Portfolio/a.csv', 'a');
    expect((await repo.status()).changes).toEqual(['Portfolio/a.csv']);
    expect(await repo.commit('m')).toBe('Commit eseguito.');
    expect(git(one, 'show', '--name-only', '--format=', 'HEAD').trim()).toBe('Portfolio/a.csv');
    expect(await repo.status()).toMatchObject({ ahead: 1, behind: 0, otherChanges: 1, problem: null });
    expect(await repo.push()).toBe('Push eseguito.');
    expect(await repo.status()).toMatchObject({ ahead: 0 });
  });

  it('lists and commits the backup CSV of the root', async () => {
    writeFileSync(join(one, 'My_Portfolio.csv'), 'a');
    const repo = new DataRepo(one);
    expect((await repo.status()).changes).toEqual(['My_Portfolio.csv']);
    expect(await repo.commit('m')).toBe('Commit eseguito.');
    expect(git(one, 'show', '--name-only', '--format=', 'HEAD').trim()).toBe('My_Portfolio.csv');
  });

  it('commits an extra root file and no other one', async () => {
    writeFileSync(join(one, 'other'), 'private');
    writeFileSync(join(one, 'My_Portfolio.csv'), 'a');
    write(one, 'Portfolio/a.csv', 'a');
    const repo = new DataRepo(one);
    expect(await repo.commit('m', ['My_Portfolio.csv'])).toBe('Commit eseguito.');
    expect(git(one, 'show', '--name-only', '--format=', 'HEAD').trim()).toBe('My_Portfolio.csv\nPortfolio/a.csv');
    writeFileSync(join(one, 'My_Portfolio.csv'), 'b');
    expect(await repo.commit('m', ['My_Portfolio.csv'])).toBe('Commit eseguito.');
    expect(await repo.commit('m', ['My_Portfolio.csv'])).toBe('Niente da salvare.');
  });

  it('fast-forwards', async () => {
    await publish(one, 'Portfolio/a.csv', 'a');
    const repo = new DataRepo(two);
    await repo.sync();
    expect(await repo.status()).toMatchObject({ ahead: 0, behind: 0 });
  });

  it('changes nothing with local changes in the way', async () => {
    await publish(one, 'readme', 'x2');
    writeFileSync(join(one, 'readme'), 'x2');
    git(one, 'commit', '-am', 'readme');
    git(one, 'push');
    writeFileSync(join(two, 'readme'), 'local');
    await expect(new DataRepo(two).sync()).rejects.toThrow('modifiche locali');
  });

  it('reports a divergence and does not push', async () => {
    await publish(one, 'Portfolio/a.csv', 'a');
    write(two, 'Portfolio/b.csv', 'b');
    const repo = new DataRepo(two);
    await repo.commit('mine');
    const head = git(two, 'rev-parse', 'HEAD');
    await expect(repo.sync()).rejects.toThrow('divergenti');
    await expect(repo.push()).rejects.toThrow('divergenti');
    expect(git(two, 'rev-parse', 'HEAD')).toBe(head);
  });

  it('reports a push that the remote rejects', async () => {
    write(one, 'Portfolio/a.csv', 'a');
    const repo = new DataRepo(one);
    await repo.commit('m');
    writeFileSync(join(remote, 'hooks', 'pre-receive'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    await expect(repo.push()).rejects.toThrow('Push rifiutato');
  });

  it('reads a file of a branch and ignores a forced push of that branch', async () => {
    const force = (text: string): void => {
      writeFileSync(join(one, 'auto.json'), text);
      git(one, 'add', 'auto.json');
      const commit = git(one, 'commit-tree', git(one, 'write-tree').trim(), '-m', 'auto').trim();
      git(one, 'push', '--force', 'origin', `${commit}:refs/heads/portfolio-auto`);
      git(one, 'rm', '--cached', '-q', 'auto.json');
    };
    const repo = new DataRepo(two);
    for (const text of ['first', 'second']) {
      force(text);
      await repo.sync();
      expect(await repo.file('portfolio-auto', 'auto.json')).toBe(text);
      expect(await repo.status()).toMatchObject({ ahead: 0, behind: 0, problem: null });
    }
    expect(await repo.file('missing', 'auto.json')).toBeNull();
    expect(await new DataRepo(null).file('portfolio-auto', 'auto.json')).toBeNull();
  });

  it('reports a missing clone, a plain folder and a detached HEAD', async () => {
    await expect(new DataRepo(null).sync()).rejects.toThrow('git clone');
    await expect(new DataRepo(join(base, 'nothing')).sync()).rejects.toThrow('non esiste');
    await expect(new DataRepo(base).sync()).rejects.toThrow('non è un repository');
    git(two, 'pull');
    git(two, 'checkout', '--detach');
    expect((await new DataRepo(two).status()).problem).toContain('HEAD staccato');
  });
});
