import { build } from 'esbuild';
import { cp, mkdir, rm, access, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, 'dist');
const watch = process.argv.includes('--watch');
const web = process.argv.includes('--web');
const distWeb = join(root, 'dist-web');

async function copyIfExists(from, to) {
  try {
    await access(from);
    await cp(from, to, { recursive: true });
    return true;
  } catch {
    console.warn(`[build] optional asset missing: ${from}`);
    return false;
  }
}

async function copyRequired(from, to) {
  await access(from);
  await cp(from, to, { recursive: true });
}

async function copyWebAssets() {
  await copyRequired(join(root, 'web', 'index.html'), join(distWeb, 'index.html'));
  await copyRequired(join(root, 'web', 'manifest.webmanifest'), join(distWeb, 'manifest.webmanifest'));
  await copyRequired(join(root, 'web', 'icon.svg'), join(distWeb, 'icon.svg'));
  await copyRequired(join(root, 'media', 'icon.png'), join(distWeb, 'icon.png'));
  await copyRequired(join(root, 'media', 'styles.css'), join(distWeb, 'styles.css'));
  await copyRequired(join(root, 'media', 'merchant_seed.json'), join(distWeb, 'merchant_seed.json'));
  await copyRequired(join(root, 'node_modules', 'plotly.js-dist-min', 'plotly.min.js'), join(distWeb, 'plotly.min.js'));
  await copyRequired(join(root, 'node_modules', 'sql.js', 'dist', 'sql-wasm-browser.wasm'), join(distWeb, 'sql-wasm-browser.wasm'));
  await copyRequired(join(root, 'node_modules', 'pdfjs-dist', 'legacy', 'build', 'pdf.worker.min.mjs'), join(distWeb, 'pdf.worker.mjs'));
  await copyRequired(join(root, 'node_modules', 'pdfjs-dist', 'cmaps'), join(distWeb, 'pdfjs', 'cmaps'));
  await copyRequired(join(root, 'node_modules', 'pdfjs-dist', 'standard_fonts'), join(distWeb, 'pdfjs', 'standard_fonts'));
  await writeFile(join(distWeb, '.nojekyll'), '');
}

async function buildWeb() {
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  await rm(distWeb, { recursive: true, force: true });
  await build({
    bundle: true,
    sourcemap: false,
    minify: true,
    logLevel: 'info',
    entryPoints: [join(root, 'src', 'web', 'main.ts')],
    outfile: join(distWeb, 'app.js'),
    platform: 'browser',
    format: 'esm',
    target: ['es2020'],
    define: {
      'process.env.NODE_ENV': '"production"',
      __APP_VERSION__: JSON.stringify(pkg.version),
    },
  });
  await copyWebAssets();
  console.log('[build] web done');
}

async function copyAssets() {
  await mkdir(join(dist, 'media'), { recursive: true });
  await copyIfExists(join(root, 'media', 'styles.css'), join(dist, 'media', 'styles.css'));
  await copyIfExists(join(root, 'media', 'merchant_seed.json'), join(dist, 'media', 'merchant_seed.json'));
  await copyIfExists(join(root, 'media', 'icon.png'), join(dist, 'media', 'icon.png'));
  await copyIfExists(join(root, 'media', 'examples'), join(dist, 'media', 'examples'));
  await copyIfExists(join(root, 'node_modules', 'plotly.js-dist-min', 'plotly.min.js'), join(dist, 'media', 'plotly.min.js'));
  await copyIfExists(join(root, 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm'), join(dist, 'sql-wasm.wasm'));
  await copyIfExists(join(root, 'node_modules', 'pdfjs-dist', 'legacy', 'build', 'pdf.worker.min.mjs'), join(dist, 'pdf.worker.mjs'));
  await copyIfExists(join(root, 'node_modules', 'pdfjs-dist', 'cmaps'), join(dist, 'pdfjs', 'cmaps'));
  await copyIfExists(join(root, 'node_modules', 'pdfjs-dist', 'standard_fonts'), join(dist, 'pdfjs', 'standard_fonts'));
}

async function main() {
  if (web) {
    await buildWeb();
    return;
  }
  if (!watch) {
    await rm(dist, { recursive: true, force: true });
  }
  await mkdir(dist, { recursive: true });

  const common = {
    bundle: true,
    sourcemap: true,
    logLevel: 'info',
    define: { 'process.env.NODE_ENV': '"production"' },
  };

  const extensionOptions = {
    ...common,
    entryPoints: [join(root, 'src', 'extension.ts')],
    outfile: join(dist, 'extension.js'),
    platform: 'node',
    format: 'cjs',
    target: ['node18'],
    external: ['vscode', 'canvas'],
  };

  const webviewOptions = {
    ...common,
    entryPoints: [join(root, 'src', 'webview-ui', 'index.ts')],
    outfile: join(dist, 'webview.js'),
    platform: 'browser',
    format: 'iife',
    target: ['es2020'],
    external: ['plotly.js-dist-min'],
  };

  if (watch) {
    const { context } = await import('esbuild');
    const ctxA = await context(extensionOptions);
    const ctxB = await context(webviewOptions);
    await copyAssets();
    await Promise.all([ctxA.watch(), ctxB.watch()]);
    console.log('[build] watching...');
    return;
  }

  await Promise.all([build(extensionOptions), build(webviewOptions)]);
  await copyAssets();
  console.log('[build] done');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
