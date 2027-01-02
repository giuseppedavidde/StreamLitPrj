import * as vscode from 'vscode';
import { PortfolioService } from './service';
import type { Page } from './types';
import { PORTFOLIO_VIEW_ID, PortfolioView } from './webview/panel';

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel('Portfolio Reader');
  const service = new PortfolioService(context, output);
  const view = new PortfolioView(context, service);
  context.subscriptions.push(output, service, view);

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(PORTFOLIO_VIEW_ID, view, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
  );

  const commands: Array<[string, Page]> = [
    ['portfolioReader.openDashboard', 'dashboard'],
    ['portfolioReader.addTransaction', 'operations'],
    ['portfolioReader.openChat', 'chat'],
  ];
  for (const [command, page] of commands) {
    context.subscriptions.push(
      vscode.commands.registerCommand(command, async () => {
        await view.reveal(page);
      }),
    );
  }

  context.subscriptions.push(
    vscode.commands.registerCommand('portfolioReader.syncBrokers', async () => {
      await view.reveal('brokers');
      await service.brokers.syncBrokers(true);
    }),
    vscode.commands.registerCommand('portfolioReader.importBrokerCsv', async () => {
      await view.reveal('brokers');
      try {
        await service.brokers.pickImport();
      } catch (error) {
        void vscode.window.showErrorMessage((error as Error).message);
      }
    }),
    vscode.commands.registerCommand('portfolioReader.bitpandaTypes', async () => {
      output.show();
      await service.brokers.showBitpandaTypes();
    }),
    // Internal command: Budget App runs it before a chat.
    vscode.commands.registerCommand('portfolioReader.refreshSummary', () => service.refreshSummary()),
  );

  const watched = ['csvPath', 'dataRepoPath', 'downloadsPath', 'instrumentAliases', 'brokerUrls', 'excludedInstruments'];
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (watched.some((key) => event.affectsConfiguration(`portfolioReader.${key}`))) void service.reload(false);
    }),
  );

  output.appendLine('[activate] Portfolio Reader pronto.');
}

export function deactivate(): void {
  // Disposables registered in context.subscriptions close the view.
}
