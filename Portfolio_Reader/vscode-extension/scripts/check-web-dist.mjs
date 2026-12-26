/** `dist-web` is public: only these files, and no GitHub token in the code. */
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const distWeb = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist-web');
const ALLOWED = ['.nojekyll', 'app.js', 'icon.png', 'icon.svg', 'index.html', 'manifest.webmanifest', 'plotly.min.js', 'styles.css'];
const TOKEN = /gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}/;

let files;
try {
  files = await readdir(distWeb, { recursive: true });
} catch {
  console.error('[check-web-dist] dist-web not found. Run "node esbuild.mjs --web" first.');
  process.exit(1);
}

const errors = [
  ...files.filter((file) => !ALLOWED.includes(file)).map((file) => `unexpected file: ${file}`),
  ...ALLOWED.filter((file) => !files.includes(file)).map((file) => `missing file: ${file}`),
];
for (const name of ['app.js', 'index.html']) {
  if (files.includes(name) && TOKEN.test(await readFile(join(distWeb, name), 'utf8'))) errors.push(`GitHub token in ${name}`);
}
for (const error of errors) console.error(`[check-web-dist] ${error}`);
if (errors.length > 0) process.exit(1);
console.log(`[check-web-dist] ok (${files.length} files)`);
