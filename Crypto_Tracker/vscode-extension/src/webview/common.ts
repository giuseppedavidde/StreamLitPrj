import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { buildHtml, type Surface } from './html';

export function setup(webview: vscode.Webview, extensionUri: vscode.Uri, surface: Surface): void {
  const dist = vscode.Uri.joinPath(extensionUri, 'dist');
  webview.options = { enableScripts: true, localResourceRoots: [dist] };
  webview.html = buildHtml({
    cspSource: webview.cspSource,
    nonce: randomBytes(16).toString('hex'),
    scriptUri: String(webview.asWebviewUri(vscode.Uri.joinPath(dist, 'webview.js'))),
    styleUri: String(webview.asWebviewUri(vscode.Uri.joinPath(dist, 'media', 'styles.css'))),
    surface,
  });
}
