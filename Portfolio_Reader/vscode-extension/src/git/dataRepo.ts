/** Local git operations on the data repository. No VS Code dependency, never a shell. */
import { execFile } from 'node:child_process';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

const TIMEOUT_MS = 60_000;
/** The backup CSV in the root of the data repository: the one file outside Portfolio/ that the commit takes. */
export const BACKUP_CSV = 'My_Portfolio.csv';
const CLONE = 'git clone https://github.com/giuseppedavidde/Data_for_Analysis.git';
export const MISSING_CLONE = `Repository dati non trovato. Clonalo con: ${CLONE} (oppure usa "Scegli cartella").`;

export interface RepoStatus {
  path: string | null;
  /** Italian text if the repository cannot be used for pull and push. */
  problem: string | null;
  branch: string | null;
  ahead: number;
  behind: number;
  /** Changed files under Portfolio/, and the backup CSV. */
  changes: string[];
  otherChanges: number;
}

function run(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', args, {
      cwd, timeout: TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
    }, (error, stdout, stderr) => {
      if (!error) resolve(stdout);
      else reject(new Error(explain(error as NodeJS.ErrnoException, `${stderr}${stdout}`)));
    });
  });
}

function explain(error: NodeJS.ErrnoException, output: string): string {
  const clean = output.replace(/(\w+:\/\/)[^/@\s]+@/g, '$1');
  if (error.code === 'ENOENT') return 'Programma git non trovato (o cartella inesistente).';
  if (/Authentication failed|could not read Username|Permission denied \(publickey\)|terminal prompts disabled|error: 403/i.test(clean)) {
    return 'Autenticazione git fallita: controlla le credenziali di GitHub su questo PC.';
  }
  if (/Could not resolve host|unable to access|Connection (timed out|refused)|Network is unreachable/i.test(clean)) {
    return 'Rete non disponibile: impossibile contattare il repository remoto.';
  }
  if (/non-fast-forward|fetch first|\[rejected\]|remote rejected/i.test(clean)) {
    return 'Push rifiutato dal repository remoto: premi Aggiorna e riprova.';
  }
  if (/would be overwritten|local changes/i.test(clean)) {
    return 'Aggiornamento bloccato da modifiche locali: salva o sistema i file modificati.';
  }
  if (/Please tell me who you are|user\.name|user\.email|empty ident/i.test(clean)) {
    return 'Configura git user.name e user.email prima del commit.';
  }
  const line = clean.split('\n').find((item) => /^(fatal|error):/.test(item)) ?? clean.split('\n')[0] ?? '';
  return `Errore git: ${line.trim() || 'operazione non riuscita'}`;
}

let queue: Promise<unknown> = Promise.resolve();
/** One git operation at a time. */
function serial<T>(task: () => Promise<T>): Promise<T> {
  const result = queue.then(task, task);
  queue = result.catch(() => undefined);
  return result;
}

export async function findDataRepo(configured: string, folders: readonly string[]): Promise<string | null> {
  if (configured) return configured;
  for (const folder of folders) {
    let current = folder;
    for (let level = 0; level <= 5; level += 1) {
      const candidate = join(dirname(current), 'Data_for_Analysis');
      if (existsSync(join(candidate, '.git'))) {
        try {
          const url = (await serial(() => run(candidate, ['remote', 'get-url', 'origin']))).trim();
          if (/\/Data_for_Analysis(\.git)?$/.test(url)) return candidate;
        } catch {
          // not usable
        }
      }
      if (dirname(current) === current) break;
      current = dirname(current);
    }
  }
  return null;
}

const emptyStatus = (path: string | null, problem: string | null): RepoStatus =>
  ({ path, problem, branch: null, ahead: 0, behind: 0, changes: [], otherChanges: 0 });

async function readStatus(path: string | null): Promise<RepoStatus> {
  if (!path) return emptyStatus(null, MISSING_CLONE);
  if (!existsSync(path) || !statSync(path).isDirectory()) return emptyStatus(path, `La cartella non esiste. Clona con: ${CLONE}`);
  try {
    const top = (await run(path, ['rev-parse', '--show-toplevel'])).trim();
    if (realpathSync(top) !== realpathSync(path)) return emptyStatus(path, 'La cartella non è la radice di un repository git.');
  } catch (error) {
    const message = (error as Error).message;
    return emptyStatus(path, /not a git repository/i.test(message) ? 'La cartella non è un repository git.' : message);
  }
  const result = emptyStatus(path, null);
  const entries = (await run(path, ['status', '--porcelain=v1', '-z', '--untracked-files=all'])).split('\0');
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    if (!entry) continue;
    const file = entry.slice(3);
    if (entry[0] === 'R' || entry[0] === 'C') i += 1; // the next entry is the old name
    if (file.startsWith('Portfolio/') || file === BACKUP_CSV) result.changes.push(file);
    else result.otherChanges += 1;
  }
  try {
    result.branch = (await run(path, ['symbolic-ref', '--quiet', '--short', 'HEAD'])).trim();
  } catch {
    result.problem = 'HEAD staccato: seleziona un branch.';
    return result;
  }
  const gitDir = (await run(path, ['rev-parse', '--absolute-git-dir'])).trim();
  if (['MERGE_HEAD', 'rebase-merge', 'rebase-apply'].some((name) => existsSync(join(gitDir, name)))) {
    result.problem = 'Merge o rebase in corso: completalo prima.';
    return result;
  }
  try {
    const counts = (await run(path, ['rev-list', '--left-right', '--count', 'HEAD...@{upstream}'])).trim().split(/\s+/);
    result.ahead = Number(counts[0]);
    result.behind = Number(counts[1]);
  } catch {
    result.problem = 'Il branch non ha un upstream remoto.';
  }
  return result;
}

const DIVERGED = 'Il branch locale e quello remoto sono divergenti: sistema a mano, non modifico nulla.';

async function usable(path: string | null): Promise<RepoStatus> {
  const status = await readStatus(path);
  if (status.problem) throw new Error(status.problem);
  return status;
}

export class DataRepo {
  constructor(readonly path: string | null) {}

  status(): Promise<RepoStatus> {
    return serial(async () => {
      try {
        return await readStatus(this.path);
      } catch (error) {
        return emptyStatus(this.path, (error as Error).message);
      }
    });
  }

  /** Fetch, then fast-forward only. */
  sync(): Promise<void> {
    return serial(async () => {
      await usable(this.path);
      const path = this.path!;
      await run(path, ['fetch', '--no-tags', 'origin']);
      const { ahead, behind } = await usable(path);
      if (behind > 0 && ahead > 0) throw new Error(DIVERGED);
      if (behind > 0) await run(path, ['merge', '--ff-only', '@{upstream}']);
    });
  }

  /** Commits only Portfolio/, the backup CSV and the `extra` paths: other staged files stay out. */
  commit(message: string, extra: readonly string[] = []): Promise<string> {
    return serial(async () => {
      const status = await readStatus(this.path);
      if (!status.branch || status.problem?.startsWith('Merge')) throw new Error(status.problem ?? 'Commit non possibile.');
      // An `extra` file is outside Portfolio/: only git knows if it changed.
      const changed = status.changes.length > 0 || (extra.length > 0
        && (await run(this.path!, ['status', '--porcelain=v1', '--', ...extra])) !== '');
      if (!changed) return 'Niente da salvare.';
      // Git rejects a path without files: Portfolio/ goes in only if it has changes.
      const paths = [...new Set([
        ...status.changes.map((file) => (file === BACKUP_CSV ? BACKUP_CSV : 'Portfolio')), ...extra,
      ])];
      await run(this.path!, ['add', '--', ...paths]);
      await run(this.path!, ['commit', '-m', message, '--', ...paths]);
      return 'Commit eseguito.';
    });
  }

  /** A file of a branch of origin, from the last fetch. Null on each error. */
  file(ref: string, path: string): Promise<string | null> {
    return serial(async () => {
      // Without a folder, git would run in the folder of the process.
      if (!this.path) return null;
      try {
        return await run(this.path, ['show', `refs/remotes/origin/${ref}:${path}`]);
      } catch {
        return null;
      }
    });
  }

  push(): Promise<string> {
    return serial(async () => {
      const { branch } = await usable(this.path);
      const path = this.path!;
      await run(path, ['fetch', '--no-tags', 'origin']);
      const { ahead, behind } = await usable(path);
      if (behind > 0) throw new Error(ahead > 0 ? DIVERGED : 'Il remoto ha commit nuovi: premi Aggiorna prima del push.');
      if (ahead === 0) return 'Niente da inviare.';
      const upstream = (await run(path, ['config', '--get', `branch.${branch}.merge`])).trim().replace(/^refs\/heads\//, '');
      await run(path, ['push', 'origin', `HEAD:refs/heads/${upstream}`]);
      return 'Push eseguito.';
    });
  }
}
