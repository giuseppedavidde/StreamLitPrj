/** The private data repository through the GitHub REST API. No error text holds the token or a response body. */
import { base64ToBytes, bytesToBase64 } from './bytes';

export const REPO = 'giuseppedavidde/Data_for_Analysis';
export const BRANCH = 'main';
const API = `https://api.github.com/repos/${REPO}`;
const TIMEOUT_MS = 30_000;
const UNKNOWN = 'Esito del salvataggio sconosciuto: premi Aggiorna e controlla prima di riprovare.';

function failure(response: Response, write: boolean): string {
  const { status } = response;
  if (status === 401) return 'Token GitHub non valido o scaduto.';
  if ((status === 403 || status === 429) && response.headers.get('x-ratelimit-remaining') === '0') {
    return 'Limite di richieste GitHub raggiunto: riprova più tardi.';
  }
  if (status === 403 && write) return 'Il token non può scrivere: serve Contents: Read and write.';
  if (status === 404) return 'Repository non trovato: controlla l\'accesso del token.';
  if ((status === 409 || status === 422) && write) return 'Il file è cambiato su GitHub: premi Aggiorna, controlla e riprova.';
  return `Errore GitHub (HTTP ${status}).`;
}

/** An HTTP error of GitHub. */
export class GitHubError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export class GitHubRepo {
  constructor(private readonly token: string, private readonly fetchImpl: typeof fetch) {}

  private async request<T>(path: string, body?: unknown): Promise<T> {
    const write = body !== undefined;
    const offline = write ? UNKNOWN : 'GitHub non raggiungibile: controlla la connessione e riprova.';
    let response: Response;
    try {
      response = await this.fetchImpl(`${API}${path}`, {
        method: write ? 'PUT' : 'GET',
        // An old entry of the browser cache can give an old SHA.
        cache: 'no-store',
        headers: {
          Authorization: `Bearer ${this.token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
        },
        body: write ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new Error(offline);
    }
    if (!response.ok) throw new GitHubError(failure(response, write), response.status);
    try {
      return (await response.json()) as T;
    } catch {
      throw new Error(offline);
    }
  }

  /** Path to blob SHA of all files. */
  async tree(ref: string = BRANCH): Promise<Map<string, string>> {
    const data = await this.request<{ truncated?: boolean; tree: { path: string; type: string; sha: string }[] }>(
      `/git/trees/${encodeURIComponent(ref)}?recursive=1`,
    );
    if (data.truncated) throw new Error('Repository troppo grande: GitHub non dà la lista completa dei file.');
    return new Map(data.tree.filter((item) => item.type === 'blob').map((item) => [item.path, item.sha]));
  }

  async bytes(sha: string): Promise<Uint8Array> {
    const data = await this.request<{ content: string }>(`/git/blobs/${encodeURIComponent(sha)}`);
    return base64ToBytes(data.content);
  }

  /** Creates or replaces one file. Returns the tree SHA of the new commit. */
  async put(path: string, bytes: Uint8Array, message: string, sha?: string): Promise<string> {
    const url = `/contents/${path.split('/').map(encodeURIComponent).join('/')}`;
    const data = await this.request<{ commit: { tree: { sha: string } } }>(
      url, { message, content: bytesToBase64(bytes), branch: BRANCH, ...(sha ? { sha } : {}) },
    );
    return data.commit.tree.sha;
  }
}
