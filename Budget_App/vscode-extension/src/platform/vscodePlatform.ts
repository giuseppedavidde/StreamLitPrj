import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import * as vscode from 'vscode';
import { PROVIDER_TYPES, type AiConfig, type ProviderType } from '../types';
import { DotEnv } from '../env';
import { AiProvider, envKeyFor, listProviderModels } from '../ai/provider';
import { OpenCodeCliAgent } from '../ai/opencode';
import { ClaudeCodeCliAgent } from '../ai/claudecode';
import type { StreamingLlmClient } from '../ai/client';
import { resolveNodePdfAssets } from '../importer/pdfNode';
import { utf8Encode } from '../util/bytes';
import type { Platform } from '../core/platform';
import { openFileDb, readJsonFile } from './fileDbStorage';
import { createPortfolioReader, findPortfolioSummary } from './portfolioFile';

export function createVscodePlatform(
  context: vscode.ExtensionContext,
  extensionPath: string,
  output: vscode.OutputChannel,
): Platform {
  const roots = (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.fsPath);
  roots.push(extensionPath);
  const dotenv = new DotEnv(roots);

  const workspaceRoot = (): string | undefined =>
    vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  const config = () => vscode.workspace.getConfiguration('budgetApp');
  const claudeCodePath = (): string => config().get<string>('claudeCode.path')?.trim() || 'claude';
  const seedPath = (): string =>
    vscode.Uri.joinPath(context.extensionUri, 'media', 'merchant_seed.json').fsPath;

  const readPortfolioSummary = createPortfolioReader({
    locate: () => {
      const portfolio = vscode.workspace.getConfiguration('portfolioReader');
      const csv = portfolio.get<string>('csvPath')?.trim();
      const folders = (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.fsPath);
      return findPortfolioSummary(portfolio.get<string>('dataRepoPath')?.trim() ?? '', csv ? [...folders, csv] : folders);
    },
    refresh: () => vscode.commands.executeCommand('portfolioReader.refreshSummary'),
  });

  return {
    kind: 'vscode',
    version: String(context.extension.packageJSON.version ?? '0.1.0'),
    secretStoreLabel: 'SecretStorage',
    cloudUserAgent: 'budget-app-manager',
    features: { chat: true },
    ai: {
      providers: PROVIDER_TYPES,
      async credential(provider: ProviderType): Promise<string> {
        if (provider === 'claudecode') return '';
        const secret = await context.secrets.get(`budgetApp.apiKey.${provider}`);
        if (secret) return secret;
        const envName = envKeyFor(provider);
        return dotenv.get(envName) ?? process.env[envName] ?? '';
      },
      async createClient(aiConfig: AiConfig, key: string): Promise<StreamingLlmClient> {
        if (aiConfig.provider === 'opencode') {
          return new OpenCodeCliAgent({
            model: aiConfig.model,
            timeoutMs: 300_000,
            apiKey: key,
            cwd: workspaceRoot() ?? extensionPath,
          });
        }
        if (aiConfig.provider === 'claudecode') {
          return new ClaudeCodeCliAgent({
            model: aiConfig.model,
            timeoutMs: 300_000,
            binary: claudeCodePath(),
          });
        }
        return new AiProvider(aiConfig, key, { timeoutMs: 300_000 });
      },
      listModels(provider: ProviderType, key: string): Promise<string[]> {
        return listProviderModels(provider, key);
      },
    },
    async openDb() {
      const configured = config().get<string>('dbPath')?.trim();
      const dbPath =
        configured && configured.length > 0
          ? configured
          : vscode.Uri.joinPath(context.globalStorageUri, 'budget.db').fsPath;
      const wasmPath = vscode.Uri.joinPath(context.extensionUri, 'dist', 'sql-wasm.wasm').fsPath;
      if (!existsSync(wasmPath)) {
        throw new Error(`File sql-wasm.wasm mancante: ${wasmPath}. Esegui "npm run build".`);
      }
      return openFileDb({ dbPath, seedPath: seedPath(), wasmPath });
    },
    async localCsvSeeds(dbLocation: string) {
      const root = workspaceRoot();
      const candidates = [
        join(dirname(dbLocation), 'budget_database.csv'),
        root ? join(root, 'budget_database.csv') : '',
      ].filter(Boolean);
      return candidates
        .filter((candidate) => existsSync(candidate))
        .map((candidate) => ({
          label: candidate,
          content: new Uint8Array(readFileSync(candidate)),
        }));
    },
    async loadMerchantSeed(): Promise<unknown> {
      return readJsonFile(seedPath());
    },
    readPortfolioSummary,
    getConfig<T>(key: string): T | undefined {
      return config().get<T>(key);
    },
    async updateConfig(key: string, value: unknown): Promise<void> {
      await config().update(key, value, vscode.ConfigurationTarget.Global);
    },
    getState<T>(key: string): T | undefined {
      return context.globalState.get<T>(key);
    },
    async updateState(key: string, value: unknown): Promise<void> {
      await context.globalState.update(key, value);
    },
    async getSecret(key: string): Promise<string | undefined> {
      return context.secrets.get(key);
    },
    async storeSecret(key: string, value: string): Promise<void> {
      await context.secrets.store(key, value);
    },
    async deleteSecret(key: string): Promise<void> {
      await context.secrets.delete(key);
    },
    envValue(name: string): string | undefined {
      return dotenv.get(name) ?? process.env[name];
    },
    async pickImportFile() {
      const picked = await vscode.window.showOpenDialog({
        canSelectMany: false,
        openLabel: 'Analizza estratto conto',
        filters: { 'Estratto conto': ['csv', 'pdf'] },
      });
      const file = picked?.[0];
      if (!file) return null;
      return {
        name: file.fsPath.split(/[\\/]/).pop() ?? 'statement.csv',
        bytes: new Uint8Array(readFileSync(file.fsPath)),
      };
    },
    async saveFile(fileName, content, options) {
      const base = workspaceRoot() ?? homedir();
      const target = await vscode.window.showSaveDialog({
        defaultUri: vscode.Uri.file(join(base, fileName)),
        filters: { [options.label]: options.extensions },
        saveLabel: options.saveLabel,
      });
      if (!target) return null;
      await vscode.workspace.fs.writeFile(
        target,
        typeof content === 'string' ? utf8Encode(content) : content,
      );
      return target.fsPath;
    },
    resolvePdfAssets() {
      return resolveNodePdfAssets(vscode.Uri.joinPath(context.extensionUri, 'dist').fsPath);
    },
    log(line: string): void {
      output.appendLine(line);
    },
  };
}
