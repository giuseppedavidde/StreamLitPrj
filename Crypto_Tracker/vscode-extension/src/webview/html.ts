/** Page of both webviews. No `vscode` import: the preview uses it too. */
export type Surface = 'sidebar' | 'panel';

export interface HtmlOptions { cspSource: string; nonce: string; scriptUri: string; styleUri: string; surface: Surface }

export function buildHtml({ cspSource, nonce, scriptUri, styleUri, surface }: HtmlOptions): string {
  const csp = `default-src 'none'; style-src ${cspSource}; script-src 'nonce-${nonce}'; connect-src 'none'; img-src 'none'; font-src 'none'; base-uri 'none'; form-action 'none'`;
  return `<!DOCTYPE html>
<html lang="it">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="${csp}" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="stylesheet" href="${styleUri}" />
  <title>Crypto Tracker</title>
</head>
<body data-surface="${surface}">
  <main id="root"><p>Caricamento Crypto Tracker…</p></main>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}
