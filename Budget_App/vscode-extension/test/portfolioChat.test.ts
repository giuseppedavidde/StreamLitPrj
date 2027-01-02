import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BudgetService } from '../src/core/budgetService';
import type { Platform } from '../src/core/platform';
import { openFileDb } from '../src/platform/fileDbStorage';
import type { HostMessage } from '../src/types';

const summary = readFileSync(resolve('../../Portfolio_Reader/vscode-extension/test/portfolio-summary.v1.json'), 'utf8');
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function chat(enabled: boolean, file: string | null) {
  const dir = mkdtempSync(join(tmpdir(), 'budget-chat-test-'));
  dirs.push(dir);
  const seedPath = join(dir, 'merchant_seed.json');
  writeFileSync(seedPath, '[]');
  const systems: string[] = [];
  const readPortfolioSummary = vi.fn(async () => file);
  const platform = {
    features: { chat: true },
    ai: {
      providers: ['opencode'],
      credential: async () => '',
      createClient: async () => ({
        async *streamChat(system: string) {
          systems.push(system);
          yield 'ok';
        },
      }),
    },
    openDb: () => openFileDb({
      dbPath: join(dir, 'budget.db'), seedPath, wasmPath: resolve('node_modules/sql.js/dist/sql-wasm.wasm'),
    }),
    localCsvSeeds: async () => [],
    readPortfolioSummary,
    getConfig: (key: string) => (key === 'portfolio.enabled' ? enabled : undefined),
    getState: () => undefined,
    log: () => undefined,
  } as unknown as Platform;
  const messages: HostMessage[] = [];
  const service = new BudgetService(platform);
  service.attach((message) => messages.push(message));
  await service.handleMessage({ type: 'chatSend', requestId: 'r1', text: 'Domanda' });
  service.dispose();
  return { system: systems[0]!, messages, readPortfolioSummary };
}

describe('chat with the portfolio', () => {
  it('adds the summary when the setting is on', async () => {
    expect((await chat(true, summary)).system).toContain('<portfolio_data>');
  });

  // The Claude safeguards refuse a prompt that asks for the reasoning of the model.
  it('does not ask the model to write its reasoning', async () => {
    const { system } = await chat(true, summary);
    expect(system).not.toMatch(/thinking|ragionamento/i);
  });

  it('does not read the summary when the setting is off', async () => {
    const result = await chat(false, summary);
    expect(result.system).not.toContain('PORTAFOGLIO INVESTIMENTI');
    expect(result.readPortfolioSummary).not.toHaveBeenCalled();
  });

  it('tells the AI that the data is missing', async () => {
    const result = await chat(true, null);
    expect(result.system).toContain('dati non disponibili');
    expect(result.messages.some((message) => message.type === 'chatDone')).toBe(true);
  });
});
