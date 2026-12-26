import { build, context } from 'esbuild';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, 'dist');
const watch = process.argv.includes('--watch');
const web = process.argv.includes('--web');
const distWeb = join(root, 'dist-web');
const cloud = process.argv.includes('--cloud');

/** The automatic refresh of the GitHub Action: one file, no assets. */
async function buildCloud() {
  await build({
    bundle: true,
    sourcemap: false,
    logLevel: 'info',
    entryPoints: [join(root, 'src', 'cloud', 'main.ts')],
    outfile: join(root, 'dist-cloud', 'refresh.cjs'),
    platform: 'node',
    format: 'cjs',
    target: ['node22'],
  });
}

/** The static web app. Only these files are public. */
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
    format: 'iife',
    target: ['es2020'],
    define: { 'process.env.NODE_ENV': '"production"', __APP_VERSION__: JSON.stringify(pkg.version) },
  });
  const assets = [
    ['web', 'index.html'], ['web', 'manifest.webmanifest'], ['media', 'icon.png'], ['media', 'icon.svg'],
    ['media', 'styles.css'], ['node_modules', 'plotly.js-dist-min', 'plotly.min.js'],
  ];
  for (const parts of assets) await cp(join(root, ...parts), join(distWeb, parts.at(-1)));
  await writeFile(join(distWeb, '.nojekyll'), '');
  console.log('[build] web done');
}

// A missing asset stops the build.
async function copyAssets() {
  const media = join(dist, 'media');
  await mkdir(media, { recursive: true });
  await cp(join(root, 'media', 'styles.css'), join(media, 'styles.css'));
  await cp(join(root, 'media', 'icon.png'), join(media, 'icon.png'));
  await cp(join(root, 'node_modules', 'plotly.js-dist-min', 'plotly.min.js'), join(media, 'plotly.min.js'));
}

async function main() {
  if (cloud) {
    await buildCloud();
    return;
  }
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
