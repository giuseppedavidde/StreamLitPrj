import { readdir } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const distWeb = join(root, 'dist-web');
const FORBIDDEN_SUFFIXES = ['.db', '.sqlite', '.csv', '.bak', '.env'];
const REQUIRED = ['index.html', 'app.js', 'sql-wasm-browser.wasm', 'pdf.worker.mjs', 'plotly.min.js'];

async function walk(dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await walk(full)));
    else files.push(full);
  }
  return files;
}

let files;
try {
  files = (await walk(distWeb)).map((file) => relative(distWeb, file));
} catch {
  console.error('[check-web-dist] dist-web not found. Run "node esbuild.mjs --web" first.');
  process.exit(1);
}

let failed = false;
for (const file of files) {
  const name = file.split(/[\\/]/).pop() ?? file;
  const lower = name.toLowerCase();
  if (FORBIDDEN_SUFFIXES.some((suffix) => lower.endsWith(suffix)) || lower.includes('budget_database')) {
    console.error(`[check-web-dist] forbidden data file: ${file}`);
    failed = true;
  }
}
for (const required of REQUIRED) {
  if (!files.includes(required)) {
    console.error(`[check-web-dist] missing file: ${required}`);
    failed = true;
  }
}
if (failed) process.exit(1);
console.log(`[check-web-dist] ok (${files.length} files)`);
