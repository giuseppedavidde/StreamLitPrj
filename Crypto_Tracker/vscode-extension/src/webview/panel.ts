import * as vscode from 'vscode';
import type { CryptoService } from '../service';
import type { FocusSection, HostMessage, WebviewMessage } from '../types';
import { setup } from './common';

/** One dashboard panel. A second open command shows the same panel. */
export class Dashboard implements vscode.Disposable {
  private panel: vscode.WebviewPanel | null = null;
  private ready = false;
  private pending: FocusSection | null = null;

  constructor(private readonly extensionUri: vscode.Uri, private readonly service: CryptoService) {}

  open(section?: FocusSection): void {
    if (this.panel) {
      this.panel.reveal();
      if (section) this.focus(section);
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      'cryptoTracker.dashboard', 'Crypto Tracker', vscode.ViewColumn.Active, { retainContextWhenHidden: true },
    );
    this.panel = panel;
    this.ready = false;
    this.pending = section ?? null;
    setup(panel.webview, this.extensionUri, 'panel');
    const post = (message: HostMessage): void => {
      void Promise.resolve(panel.webview.postMessage(message)).catch(() => undefined);
    };
    const detach = this.service.attach(post);
    const listener = panel.webview.onDidReceiveMessage(async (message: WebviewMessage) => {
      const handled = this.service.handle(message, post);
      if (message?.type === 'ready') {
        this.ready = true;
        if (this.pending) this.focus(this.pending);
        this.pending = null;
      }
      await handled;
    });
    panel.onDidDispose(() => {
      detach();
      listener.dispose();
      this.panel = null;
    });
  }

  private focus(section: FocusSection): void {
    if (!this.ready) this.pending = section;
    else void this.panel?.webview.postMessage({ type: 'focus', section } satisfies HostMessage);
  }

  dispose(): void {
    this.panel?.dispose();
  }
}
