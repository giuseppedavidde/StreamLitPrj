/** `dist-web-preview/`: the built web app with the synthetic GitHub of the tests. `dist-web` does not change. */
import { cp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installFakeGitHub } from './fake-github.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const preview = join(root, 'dist-web-preview');

await rm(preview, { recursive: true, force: true });
await cp(join(root, 'dist-web'), preview, { recursive: true });
await writeFile(join(preview, 'stub.js'), `(${installFakeGitHub.toString()})(window);
localStorage.setItem('portfolioReader.secret.githubToken', 'synthetic-token');
`);
const index = join(preview, 'index.html');
const html = await readFile(index, 'utf8');
await writeFile(index, html.replace('<script', '<script src="stub.js"></script>\n  <script'));
console.log('[preview] dist-web-preview ready');
