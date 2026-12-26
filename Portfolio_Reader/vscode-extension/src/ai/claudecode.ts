import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { StreamingLlmClient } from './client';

export const CLAUDE_CODE_DEFAULT_MODEL = 'sonnet';

export const CLAUDE_CODE_BLOCKED_ENV = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_BASE_URL',
  'ANTHROPIC_BEDROCK_BASE_URL',
  'ANTHROPIC_VERTEX_PROJECT_ID',
  'ANTHROPIC_FOUNDRY_API_KEY',
  'ANTHROPIC_FOUNDRY_BASE_URL',
  'ANTHROPIC_FOUNDRY_RESOURCE',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDE_CODE_USE_FOUNDRY',
  'CLAUDE_CODE_SKIP_BEDROCK_AUTH',
  'CLAUDE_CODE_SKIP_VERTEX_AUTH',
  'CLAUDE_CODE_SIMPLE',
  'AWS_BEARER_TOKEN_BEDROCK',
  'CLAUDECODE',
] as const;

export function claudeCodeChildEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base };
  for (const name of CLAUDE_CODE_BLOCKED_ENV) delete env[name];
  for (const name of Object.keys(env)) {
    if (name.startsWith('ANTHROPIC_') || name.startsWith('CLAUDE_CODE_USE_')) delete env[name];
  }
  return env;
}

export function buildClaudeCodeArgs(model: string, systemPromptFile: string): string[] {
  return [
    '-p',
    '--output-format', 'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--model', model,
    '--system-prompt-file', systemPromptFile,
    '--tools', '',
    '--no-session-persistence',
    '--safe-mode',
    '--restricted',
    '--strict-mcp-config',
    '--disable-slash-commands',
  ];
}

export type ClaudeStreamEvent =
  | { kind: 'init'; apiKeySource?: string }
  | { kind: 'delta'; text: string }
  | { kind: 'result'; text: string; isError: boolean; subtype: string };

export function parseClaudeStreamLine(line: string): ClaudeStreamEvent | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed) as unknown;
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const record = parsed as Record<string, unknown>;
  if (record.type === 'system' && record.subtype === 'init') {
    const source = record.apiKeySource;
    return typeof source === 'string' ? { kind: 'init', apiKeySource: source } : { kind: 'init' };
  }
  if (record.type === 'stream_event') {
    const event = record.event;
    if (!event || typeof event !== 'object') return null;
    const ev = event as Record<string, unknown>;
    if (ev.type !== 'content_block_delta') return null;
    const delta = ev.delta;
    if (!delta || typeof delta !== 'object') return null;
    const d = delta as Record<string, unknown>;
    if (d.type === 'text_delta' && typeof d.text === 'string' && d.text) {
      return { kind: 'delta', text: d.text };
    }
    return null;
  }
  if (record.type === 'result') {
    return {
      kind: 'result',
      text: typeof record.result === 'string' ? record.result : '',
      isError: record.is_error === true,
      subtype: typeof record.subtype === 'string' ? record.subtype : '',
    };
  }
  return null;
}

export function claudeCodeErrorMessage(detail: string, code: number | null): string {
  const text = detail.slice(0, 500);
  if (/usage limit|limit reached|hit your limit|rate.?limit|too many requests|429/i.test(text)) {
    return `Limite di utilizzo dell’abbonamento Claude raggiunto. Attendi il reset indicato da Claude Code oppure scegli un altro provider. Dettaglio: ${text}`;
  }
  if (/not logged in|\/login|invalid api key|authentication|unauthorized|oauth|401/i.test(text)) {
    return 'Claude Code non è autenticato con l’abbonamento Claude. Esegui `claude auth login` in un terminale con il tuo account claude.ai e riprova.';
  }
  return text
    ? `Claude Code terminato con codice ${code}: ${text}`
    : `Claude Code terminato con codice ${code}.`;
}

export interface ClaudeCodeConfig {
  model: string;
  timeoutMs?: number;
  binary?: string;
  cwd?: string;
}

const SECURE_MODEL_RE = /^[A-Za-z0-9._:[\]-]+$/;

const CATEGORIZE_SYSTEM_PROMPT =
  'Rispondi solo con il contenuto richiesto dal prompt, nel formato richiesto, senza commenti aggiuntivi.';

interface RunState {
  result: Extract<ClaudeStreamEvent, { kind: 'result' }> | null;
}

export class ClaudeCodeCliAgent implements StreamingLlmClient {
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly binary: string;
  private readonly cwd?: string;

  constructor(config: ClaudeCodeConfig) {
    this.model = config.model.trim() || CLAUDE_CODE_DEFAULT_MODEL;
    if (!SECURE_MODEL_RE.test(this.model)) {
      throw new Error(`Modello Claude Code non valido: ${config.model}`);
    }
    this.timeoutMs = config.timeoutMs ?? 300_000;
    this.binary = config.binary ?? 'claude';
    this.cwd = config.cwd;
  }

  async categorize(prompt: string): Promise<string> {
    const state: RunState = { result: null };
    const deltas: string[] = [];
    for await (const event of this.run(CATEGORIZE_SYSTEM_PROMPT, prompt, state)) {
      if (event.kind === 'delta') deltas.push(event.text);
    }
    const text = state.result?.text ?? '';
    if (text.trim()) return text;
    const joined = deltas.join('');
    if (joined.trim()) return joined;
    throw new Error('Nessun output ricevuto da Claude Code.');
  }

  async *streamChat(system: string, user: string): AsyncGenerator<string> {
    const state: RunState = { result: null };
    for await (const event of this.run(system, user, state)) {
      if (event.kind === 'delta') yield event.text;
    }
  }

  // Yields only delta events. The last result event goes into `state`.
  private async *run(
    system: string,
    prompt: string,
    state: RunState,
  ): AsyncGenerator<ClaudeStreamEvent> {
    const tempDir = mkdtempSync(join(tmpdir(), 'portfolio-claudecode-'));
    const promptFile = join(tempDir, 'system-prompt.txt');
    let closedResult: { code: number | null; signal: NodeJS.Signals | null; spawnError?: Error } | null = null;
    let timedOut = false;
    let billingBlocked = '';
    let stderr = '';
    try {
      writeFileSync(promptFile, system, 'utf8');
      const child = spawn(this.binary, buildClaudeCodeArgs(this.model, promptFile), {
        cwd: this.cwd ?? tempDir,
        env: claudeCodeChildEnv(process.env),
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      child.stdin?.on('error', () => {
        // EPIPE must not crash the host
      });
      child.stdin?.end(prompt, 'utf8');

      const timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGKILL');
      }, this.timeoutMs);
      child.stderr?.on('data', (chunk: Buffer) => {
        if (stderr.length < 8000) stderr += chunk.toString();
      });
      child.on('error', () => {
        // handled by close/error below
      });
      const closed = new Promise<{ code: number | null; signal: NodeJS.Signals | null; spawnError?: Error }>(
        (resolve) => {
          child.once('close', (code, signal) => resolve({ code, signal }));
          child.once('error', (error) => resolve({ code: null, signal: null, spawnError: error }));
        },
      );

      try {
        if (!child.stdout) {
          throw new Error('stdout di Claude Code non disponibile.');
        }
        const reader = createInterface({ input: child.stdout });
        for await (const rawLine of reader) {
          const event = parseClaudeStreamLine(rawLine);
          if (!event) continue;
          if (event.kind === 'init') {
            if (event.apiKeySource !== undefined && event.apiKeySource !== 'none') {
              billingBlocked = event.apiKeySource;
              child.kill('SIGKILL');
              break;
            }
          } else if (event.kind === 'delta') {
            yield event;
          } else {
            state.result = event;
          }
        }
      } finally {
        clearTimeout(timer);
        if (child.exitCode === null && child.signalCode === null) {
          child.kill('SIGKILL');
        }
      }
      closedResult = await closed;
    } finally {
      try {
        rmSync(tempDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }

    if (billingBlocked) {
      throw new Error(
        `Claude Code sta usando una API key (${billingBlocked}) invece dell’abbonamento Claude. Richiesta interrotta per evitare costi a consumo. Rimuovi la API key dalla configurazione di Claude Code ed esegui \`claude auth login\`.`,
      );
    }
    const { code, spawnError } = closedResult;
    if (spawnError) {
      if ((spawnError as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new Error(
          `Claude Code CLI non trovato (${this.binary}). Installa Claude Code (https://claude.com/claude-code), esegui \`claude auth login\` con il tuo account claude.ai, oppure imposta il percorso in portfolioReader.claudeCode.path.`,
        );
      }
      throw new Error(`Claude Code: ${spawnError.message}`);
    }
    if (timedOut) {
      throw new Error(`Timeout di esecuzione superato (${Math.round(this.timeoutMs / 1000)}s).`);
    }
    if (state.result?.isError) {
      throw new Error(claudeCodeErrorMessage(state.result.text || stderr.trim(), code));
    }
    if (code !== 0 && !state.result) {
      throw new Error(claudeCodeErrorMessage(stderr.trim(), code));
    }
  }
}
