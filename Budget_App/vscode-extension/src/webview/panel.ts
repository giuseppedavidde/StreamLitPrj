import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import type { BudgetAppService } from '../appService';
import type { WebviewMessage } from '../types';

export type Page = 'dashboard' | 'data' | 'month' | 'chat';

export const BUDGET_VIEW_ID = 'budgetApp.dashboardView';

const BUDGET_PANEL_ID = 'budgetApp.panel';

// Shown only if the sidebar stays open.
const LAUNCHER_HTML = `<!DOCTYPE html>
<html lang="it">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'" />
</head>
<body>
  <p><a href="command:budget.openDashboard">Apri la dashboard</a></p>
</body>
</html>`;

/**
 * The app runs in an editor tab. The Activity Bar view only launches it:
 * VS Code has no event for the icon, but a click on it shows this view.
 */
export class BudgetView implements vscode.WebviewViewProvider, vscode.Disposable {
  private panel: vscode.WebviewPanel | null = null;
  private ready = false;
  private pendingNavigation: Page | null = null;
  private readyResolve: (() => void) | null = null;
  private readyPromise = new Promise<void>((resolve) => {
    this.readyResolve = resolve;
  });
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly service: BudgetAppService,
  ) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    view.webview.options = { enableCommandUris: ['budget.openDashboard'] };
    view.webview.html = LAUNCHER_HTML;
    view.onDidChangeVisibility(() => {
      if (view.visible) void this.launch();
    });
    void this.launch();
  }

  whenReady(): Promise<void> {
    return this.ready ? Promise.resolve() : this.readyPromise;
  }

  async reveal(page?: Page): Promise<void> {
    this.open();
    await Promise.race([
      this.whenReady(),
      new Promise<void>((resolve) => setTimeout(resolve, 5000)),
    ]);
    if (page) this.navigate(page);
  }

  navigate(page: Page): void {
    if (this.panel && this.ready) {
      this.post({ type: 'navigate', page });
    } else {
      this.pendingNavigation = page;
    }
  }

  dispose(): void {
    this.panel?.dispose();
    this.reset();
  }

  /** Opens the tab and closes the sidebar, so the tab gets the full width. */
  private async launch(): Promise<void> {
    this.open();
    await vscode.commands.executeCommand('workbench.action.closeSidebar');
  }

  private open(): void {
    if (this.panel) {
      this.panel.reveal();
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      BUDGET_PANEL_ID,
      'Budget App',
      vscode.ViewColumn.Active,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [
          vscode.Uri.joinPath(this.context.extensionUri, 'dist'),
          vscode.Uri.joinPath(this.context.extensionUri, 'media'),
        ],
      },
    );
    this.panel = panel;
    panel.iconPath = vscode.Uri.joinPath(this.context.extensionUri, 'media', 'icon.png');
    panel.webview.html = getHtml(panel.webview, this.context.extensionUri);

    this.service.attach((message) => this.post(message));

    panel.webview.onDidReceiveMessage(
      async (message: WebviewMessage) => {
        if (message.type === 'ready') this.ready = true;
        await this.service.handleMessage(message);
        if (message.type === 'ready') {
          this.readyResolve?.();
          this.readyResolve = null;
          if (this.pendingNavigation) {
            const page = this.pendingNavigation;
            this.pendingNavigation = null;
            this.post({ type: 'navigate', page });
          }
        }
      },
      null,
      this.disposables,
    );

    panel.onDidDispose(
      () => {
        if (this.panel === panel) this.reset();
      },
      null,
      this.disposables,
    );
  }

  private post(message: unknown): void {
    void Promise.resolve(this.panel?.webview.postMessage(message)).catch(() => undefined);
  }

  private reset(): void {
    this.service.detach();
    this.panel = null;
    this.ready = false;
    this.pendingNavigation = null;
    this.readyPromise = new Promise<void>((resolve) => {
      this.readyResolve = resolve;
    });
    for (const disposable of this.disposables) disposable.dispose();
    this.disposables.length = 0;
  }
}

export function getHtml(webview: vscode.Webview, extensionUri: vscode.Uri): string {
  const nonce = randomBytes(16).toString('hex');
  const scriptUri = webview.asWebviewUri(
    vscode.Uri.joinPath(extensionUri, 'dist', 'webview.js'),
  );
  const plotlyUri = webview.asWebviewUri(
    vscode.Uri.joinPath(extensionUri, 'dist', 'media', 'plotly.min.js'),
  );
  const styleUri = webview.asWebviewUri(
    vscode.Uri.joinPath(extensionUri, 'dist', 'media', 'styles.css'),
  );
  const iconUri = webview.asWebviewUri(
    vscode.Uri.joinPath(extensionUri, 'dist', 'media', 'icon.png'),
  );
  const csp = [
    "default-src 'none'",
    `img-src ${webview.cspSource} data: blob:`,
    `style-src ${webview.cspSource} 'unsafe-inline'`,
    `script-src 'nonce-${nonce}' ${webview.cspSource}`,
    `font-src ${webview.cspSource} data:`,
    `connect-src 'none'`,
  ].join('; ');

  return `<!DOCTYPE html>
<html lang="it">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="${csp}" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="icon" href="${iconUri}" />
  <link rel="stylesheet" href="${styleUri}" />
  <title>Budget App</title>
</head>
<body>
  <div id="root"><div class="boot">Caricamento Budget App…</div></div>
  <script nonce="${nonce}" src="${plotlyUri}"></script>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}
