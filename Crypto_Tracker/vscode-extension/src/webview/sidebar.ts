import * as vscode from 'vscode';
import type { CryptoService } from '../service';
import type { HostMessage, WebviewMessage } from '../types';
import { setup } from './common';

export const SIDEBAR_ID = 'cryptoTracker.sidebar';

export class SidebarView implements vscode.WebviewViewProvider {
  constructor(private readonly extensionUri: vscode.Uri, private readonly service: CryptoService) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    setup(view.webview, this.extensionUri, 'sidebar');
    const post = (message: HostMessage): void => {
      void Promise.resolve(view.webview.postMessage(message)).catch(() => undefined);
    };
    const detach = this.service.attach(post);
    const listener = view.webview.onDidReceiveMessage((message: WebviewMessage) => this.service.handle(message, post));
    view.onDidDispose(() => {
      detach();
      listener.dispose();
    });
  }
}
