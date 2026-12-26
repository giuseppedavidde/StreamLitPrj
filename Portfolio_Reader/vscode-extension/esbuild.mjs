import { build, context } from 'esbuild';
import { cp, mkdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, 'dist');
const watch = process.argv.includes('--watch');

// A missing asset stops the build.
async function copyAssets() {
  const media = join(dist, 'media');
  await mkdir(media, { recursive: true });
  await cp(join(root, 'media', 'styles.css'), join(media, 'styles.css'));
  await cp(join(root, 'media', 'icon.png'), join(media, 'icon.png'));
  await cp(join(root, 'node_modules', 'plotly.js-dist-min', 'plotly.min.js'), join(media, 'plotly.min.js'));
}

async function main() {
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
    external: ['vscode'],
  };

  const webviewOptions = {
    ...common,
    entryPoints: [join(root, 'src', 'webview-ui', 'index.ts')],
    outfile: join(dist, 'webview.js'),
    platform: 'browser',
    format: 'iife',
    target: ['es2020'],
  };

  if (watch) {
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
