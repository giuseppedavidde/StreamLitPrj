import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface FakeChild extends EventEmitter {
  stdout: PassThrough;
  stderr: PassThrough;
  stdin: PassThrough;
  exitCode: number | null;
  signalCode: NodeJS.Signals | null;
  kill: ReturnType<typeof vi.fn>;
}

const spawnState = vi.hoisted(() => ({
  calls: [] as Array<{
    command: string;
    args: string[];
    options: Record<string, any>;
    systemPrompt: string;
    systemPromptPath: string;
    stdin: string;
    child: any;
  }>,
  script: null as null | ((child: any) => void),
}));

vi.mock('node:child_process', async () => {
  const { EventEmitter } = await import('node:events');
  const { PassThrough } = await import('node:stream');
  const { readFileSync } = await import('node:fs');
  return {
    spawn: vi.fn((command: string, args: string[], options: Record<string, unknown>) => {
      const child: any = new EventEmitter();
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.stdin = new PassThrough();
      child.exitCode = null;
      child.signalCode = null;
      child.kill = vi.fn();
      const path = args[args.indexOf('--system-prompt-file') + 1];
      const call = {
        command,
        args,
        options,
        systemPrompt: readFileSync(path, 'utf8'),
        systemPromptPath: path,
        stdin: '',
        child,
      };
      child.stdin.on('data', (chunk: Buffer) => {
        call.stdin += chunk.toString();
      });
      spawnState.calls.push(call);
      setImmediate(() => spawnState.script?.(child));
      return child;
    }),
  };
});

import {
  CLAUDE_CODE_BLOCKED_ENV,
  ClaudeCodeCliAgent,
  buildClaudeCodeArgs,
  claudeCodeChildEnv,
  parseClaudeStreamLine,
} from '../src/ai/claudecode';
import { envKeyFor, listProviderModels } from '../src/ai/provider';
import { PROVIDER_MODELS, PROVIDER_TYPES } from '../src/types';

const initLine = (source: string) =>
  JSON.stringify({ type: 'system', subtype: 'init', apiKeySource: source, session_id: 'x' });
const deltaLine = (text: string) =>
  JSON.stringify({
    type: 'stream_event',
    event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
  });
const resultLine = (result: string, isError = false) =>
  JSON.stringify({ type: 'result', subtype: isError ? 'error' : 'success', is_error: isError, result });

function finish(child: FakeChild, lines: string[], code: number, stderr = ''): void {
  for (const line of lines) child.stdout.write(`${line}\n`);
  child.stdout.end();
  if (stderr) child.stderr.write(stderr);
  child.stderr.end();
  child.exitCode = code;
  child.emit('close', code, null);
}

async function collect(gen: AsyncGenerator<string>): Promise<string[]> {
  const out: string[] = [];
  for await (const chunk of gen) out.push(chunk);
  return out;
}

beforeEach(() => {
  spawnState.calls.length = 0;
  spawnState.script = null;
});

describe('buildClaudeCodeArgs', () => {
  it('contains the safety flags', () => {
    const args = buildClaudeCodeArgs('haiku', '/x/sp.txt');
    expect(args).toContain('-p');
    const at = args.indexOf('--tools');
    expect(args[at + 1]).toBe('');
    expect(args[args.indexOf('--model') + 1]).toBe('haiku');
    expect(args[args.indexOf('--output-format') + 1]).toBe('stream-json');
    for (const flag of [
      '--no-session-persistence',
      '--safe-mode',
      '--restricted',
      '--strict-mcp-config',
      '--disable-slash-commands',
    ]) {
      expect(args).toContain(flag);
    }
    expect(args).not.toContain('--bare');
    expect(args.some((a) => a.startsWith('--dangerously') || a.startsWith('--allow-dangerously'))).toBe(false);
  });
});

describe('claudeCodeChildEnv', () => {
  it('removes billing variables and keeps the others', () => {
    const base: NodeJS.ProcessEnv = {
      PATH: '/bin',
      HOME: '/home/u',
      CLAUDE_CODE_OAUTH_TOKEN: 'tok',
      ANTHROPIC_CUSTOM_HEADERS: 'h',
    };
    for (const name of CLAUDE_CODE_BLOCKED_ENV) base[name] = '1';
    const snapshot = { ...base };
    const env = claudeCodeChildEnv(base);
    expect(env.PATH).toBe('/bin');
    expect(env.HOME).toBe('/home/u');
    expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBe('tok');
    expect(env.ANTHROPIC_CUSTOM_HEADERS).toBeUndefined();
    for (const name of CLAUDE_CODE_BLOCKED_ENV) expect(env[name]).toBeUndefined();
    expect(base).toEqual(snapshot);
  });
});

describe('ClaudeCodeCliAgent', () => {
  const oldKey = process.env.ANTHROPIC_API_KEY;
  afterEach(() => {
    if (oldKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = oldKey;
  });

  it('streams only text deltas and isolates the child', async () => {
    process.env.ANTHROPIC_API_KEY = 'sk-test';
    spawnState.script = (child) =>
      finish(
        child,
        [
          initLine('none'),
          deltaLine('Ciao'),
          deltaLine(' mondo'),
          JSON.stringify({
            type: 'stream_event',
            event: { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'hm' } },
          }),
          JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Ciao mondo' }] } }),
          resultLine('Ciao mondo'),
        ],
        0,
      );
    const agent = new ClaudeCodeCliAgent({ model: 'sonnet' });
    const chunks = await collect(agent.streamChat('SYSTEM TEXT', 'USER TEXT'));
    expect(chunks).toEqual(['Ciao', ' mondo']);
    const call = spawnState.calls[0];
    expect(call.command).toBe('claude');
    expect(call.options.env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(call.stdin).toBe('USER TEXT');
    expect(call.systemPrompt).toBe('SYSTEM TEXT');
    expect(call.args.join(' ')).not.toContain('USER TEXT');
    expect(call.options.shell).toBeFalsy();
  });

  it('categorize returns the result text and defaults to sonnet', async () => {
    spawnState.script = (child) =>
      finish(child, [initLine('none'), deltaLine('{"a"'), resultLine('{"a":1}')], 0);
    const agent = new ClaudeCodeCliAgent({ model: '' });
    expect(await agent.categorize('prompt')).toBe('{"a":1}');
    const args = spawnState.calls[0].args;
    expect(args[args.indexOf('--model') + 1]).toBe('sonnet');
  });

  it('rejects an unsafe model name', () => {
    expect(() => new ClaudeCodeCliAgent({ model: 'sonnet; rm -rf /' })).toThrow(
      'Modello Claude Code non valido',
    );
  });

  it('reports a missing CLI', async () => {
    spawnState.script = (child) => {
      const error = Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT' });
      child.emit('error', error);
      child.stdout.end();
    };
    const agent = new ClaudeCodeCliAgent({ model: 'sonnet' });
    const promise = agent.categorize('p');
    await expect(promise).rejects.toThrow('Claude Code CLI non trovato');
    await expect(agent.categorize('p')).rejects.toThrow('claude auth login');
  });

  it('reports a missing login', async () => {
    spawnState.script = (child) =>
      finish(child, [resultLine('Not logged in · Please run /login', true)], 1);
    const agent = new ClaudeCodeCliAgent({ model: 'sonnet' });
    await expect(agent.categorize('p')).rejects.toThrow('claude auth login');
  });

  it('reports the usage limit', async () => {
    spawnState.script = (child) =>
      finish(child, [resultLine('Claude AI usage limit reached|1765000000', true)], 1);
    const agent = new ClaudeCodeCliAgent({ model: 'sonnet' });
    await expect(agent.categorize('p')).rejects.toThrow('Limite di utilizzo dell’abbonamento Claude');
  });

  it('reports a non-zero exit without a result', async () => {
    spawnState.script = (child) => finish(child, [], 2, 'boom');
    const agent = new ClaudeCodeCliAgent({ model: 'sonnet' });
    await expect(agent.categorize('p')).rejects.toThrow('Claude Code terminato con codice 2: boom');
  });

  it('stops when the CLI reports an API key source', async () => {
    spawnState.script = (child) => {
      child.kill = vi.fn(() => {
        setImmediate(() => {
          child.stdout.end();
          child.emit('close', null, 'SIGKILL');
        });
      });
      child.stdout.write(`${initLine('ANTHROPIC_API_KEY')}\n`);
    };
    const agent = new ClaudeCodeCliAgent({ model: 'sonnet' });
    await expect(agent.categorize('p')).rejects.toThrow('invece dell’abbonamento');
    expect(spawnState.calls[0].child.kill).toHaveBeenCalledWith('SIGKILL');
  });

  it('times out', async () => {
    spawnState.script = (child) => {
      child.kill = vi.fn(() => {
        child.stdout.end();
        child.emit('close', null, 'SIGKILL');
      });
    };
    const agent = new ClaudeCodeCliAgent({ model: 'sonnet', timeoutMs: 20 });
    await expect(agent.categorize('p')).rejects.toThrow('Timeout di esecuzione superato');
  });

  it('removes the temp directory', async () => {
    spawnState.script = (child) => finish(child, [initLine('none'), resultLine('ok')], 0);
    const agent = new ClaudeCodeCliAgent({ model: 'sonnet' });
    await agent.categorize('p');
    const path = spawnState.calls[0].systemPromptPath;
    expect(existsSync(dirname(path))).toBe(false);
  });
});

describe('parseClaudeStreamLine', () => {
  it('ignores invalid and unrelated events', () => {
    expect(parseClaudeStreamLine('not json')).toBeNull();
    expect(parseClaudeStreamLine('')).toBeNull();
    expect(
      parseClaudeStreamLine(
        JSON.stringify({
          type: 'stream_event',
          event: { type: 'content_block_delta', delta: { type: 'input_json_delta', partial_json: '{' } },
        }),
      ),
    ).toBeNull();
  });

  it('parses init, delta and result', () => {
    expect(parseClaudeStreamLine(initLine('none'))).toEqual({ kind: 'init', apiKeySource: 'none' });
    expect(parseClaudeStreamLine(deltaLine('a'))).toEqual({ kind: 'delta', text: 'a' });
    expect(parseClaudeStreamLine(resultLine('r', true))).toEqual({
      kind: 'result',
      text: 'r',
      isError: true,
      subtype: 'error',
    });
  });
});

describe('claudecode catalog', () => {
  it('is registered', async () => {
    expect(PROVIDER_TYPES).toContain('claudecode');
    expect(PROVIDER_MODELS.claudecode[0]).toBe('sonnet');
    expect(envKeyFor('claudecode')).toBe('');
    expect(await listProviderModels('claudecode', '')).toEqual(PROVIDER_MODELS.claudecode);
  });
});

