import * as vscode from 'vscode';
import { CryptoService } from './service';
import { Dashboard } from './webview/panel';
import { SIDEBAR_ID, SidebarView } from './webview/sidebar';

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel('Crypto Tracker');
  const app: CryptoService = new CryptoService(context, output, () => dashboard.open());
  const dashboard = new Dashboard(context.extensionUri, app);
  context.subscriptions.push(
    output,
    app,
    dashboard,
    vscode.window.registerWebviewViewProvider(SIDEBAR_ID, new SidebarView(context.extensionUri, app), {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.commands.registerCommand('cryptoTracker.openDashboard', () => dashboard.open()),
    vscode.commands.registerCommand('cryptoTracker.pull', () => app.pull()),
    vscode.commands.registerCommand('cryptoTracker.push', () => app.push()),
    vscode.commands.registerCommand('cryptoTracker.addTransaction', () => dashboard.open('transaction')),
    vscode.commands.registerCommand('cryptoTracker.importBitpanda', async () => {
      dashboard.open('import');
      await app.importPick();
    }),
    vscode.commands.registerCommand('cryptoTracker.refresh', () => app.refresh()),
    vscode.commands.registerCommand('cryptoTracker.selectEnv', () => app.selectEnv()),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('cryptoTracker')) {
        void app.reconfigure(['envPath', 'github'].some((key) => event.affectsConfiguration(`cryptoTracker.${key}`)));
      }
    }),
  );
  output.appendLine('[activate] Crypto Tracker pronto.');
}

export function deactivate(): void {
  // Disposables in context.subscriptions close the views.
}
