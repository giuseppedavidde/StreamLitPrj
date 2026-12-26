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
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('portfolioReader.csvPath')) void service.reload(false);
    }),
  );

  output.appendLine('[activate] Portfolio Reader pronto.');
}

export function deactivate(): void {
  // Disposables registered in context.subscriptions close the view.
}
