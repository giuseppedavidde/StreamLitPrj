/** One file of a GitHub repository, through the contents API. */
import type { ProblemAction } from './types';

export type GitHubErrorKind =
  | 'noToken' | 'badToken' | 'rateLimit' | 'forbidden' | 'notFound' | 'conflict' | 'network' | 'invalid';

const ERRORS: Record<GitHubErrorKind, { message: string; action: ProblemAction | null }> = {
  noToken: { message: 'Manca il token GitHub: aggiungi GITHUB_TOKEN al file .env oppure seleziona il file.', action: 'selectEnv' },
  badToken: { message: 'Il token GitHub è scaduto o non valido. Creane uno nuovo e aggiorna il file .env.', action: 'selectEnv' },
  rateLimit: { message: 'GitHub limita le richieste. Attendi, poi riprova.', action: 'pull' },
  forbidden: { message: 'Accesso negato: il token richiede il permesso «Contents: read and write».', action: 'selectEnv' },
  notFound: { message: 'File non trovato: controlla il repository, il percorso e l’accesso del token.', action: 'openSettings' },
  conflict: { message: 'Il file è cambiato su GitHub. Scarica di nuovo: le modifiche locali restano.', action: 'pull' },
  network: { message: 'GitHub non risponde. La copia salvata resta disponibile: riprova.', action: 'pull' },
  invalid: { message: 'La risposta di GitHub non è utilizzabile (file troppo grande o non UTF-8).', action: 'openSettings' },
};

/** The message comes from the status only: no body, header or cause can leak a secret. */
export class GitHubError extends Error {
  readonly action: ProblemAction | null;
  constructor(readonly kind: GitHubErrorKind) {
    super(ERRORS[kind].message);
    this.name = 'GitHubError';
    this.action = ERRORS[kind].action;
  }
}

export interface GitHubOptions {
  repository: string;
  path: string;
  token: () => string | undefined;
  fetch?: typeof fetch;
}

const TIMEOUT_MS = 15_000;

export class GitHubFile {
  constructor(private readonly options: GitHubOptions) {}

  async get(): Promise<{ sha: string; text: string }> {
    const data = (await this.request('GET')) as { sha?: unknown; content?: unknown; encoding?: unknown };
    if (typeof data?.sha !== 'string' || typeof data.content !== 'string' || data.encoding !== 'base64') {
      throw new GitHubError('invalid');
    }
    try {
      const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.from(data.content, 'base64'));
      return { sha: data.sha, text };
    } catch {
      throw new GitHubError('invalid');
    }
  }

  /** Returns the new sha. A write always needs the sha of the last read. */
  async put(text: string, sha: string, message: string): Promise<string> {
    if (!sha) throw new GitHubError('conflict');
    const data = (await this.request('PUT', { message, content: Buffer.from(text, 'utf8').toString('base64'), sha })) as
      { content?: { sha?: unknown } };
    const next = data?.content?.sha;
    if (typeof next !== 'string') throw new GitHubError('network');
    return next;
  }

  private async request(method: 'GET' | 'PUT', body?: object): Promise<unknown> {
    const token = this.options.token();
    if (!token) throw new GitHubError('noToken');
    const { repository, path } = this.options;
    if (!/^[\w.-]+\/[\w.-]+$/.test(repository) || !path || path.split('/').includes('..')) {
      throw new GitHubError('notFound');
    }
    const url = `https://api.github.com/repos/${repository}/contents/${path.split('/').map(encodeURIComponent).join('/')}`;
    let response: Response;
    let data: unknown;
    try {
      response = await (this.options.fetch ?? fetch)(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'crypto-tracker-vscode',
        },
        cache: 'no-store',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      data = response.ok ? await response.json() : null;
    } catch {
      throw new GitHubError('network');
    }
    if (response.ok) return data;
    throw new GitHubError(kindOf(response));
  }
}

function kindOf(response: Response): GitHubErrorKind {
  const { status, headers } = response;
  if (status === 401) return 'badToken';
  if (status === 429 || (status === 403 && (headers.get('x-ratelimit-remaining') === '0' || headers.has('retry-after')))) {
    return 'rateLimit';
  }
  if (status === 403) return 'forbidden';
  if (status === 404) return 'notFound';
  if (status === 409) return 'conflict';
  if (status >= 500) return 'network';
  return 'invalid';
}
