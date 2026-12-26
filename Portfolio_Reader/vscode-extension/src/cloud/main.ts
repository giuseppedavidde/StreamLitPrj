/** Entry of the GitHub Action: `node refresh.cjs <data folder> <previous file> <output file>`. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { refresh, SetupError } from './refresh';

async function main(): Promise<void> {
  const [root, previous, output] = process.argv.slice(2) as [string, string, string];
  const { text, report } = await refresh(root, existsSync(previous) ? readFileSync(previous, 'utf8') : null, process.env, {
    fetch: (input, init) => fetch(input, init),
    now: () => new Date(),
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  });
  writeFileSync(output, text);
  console.log(report.join('\n'));
}

main().catch((error: unknown) => {
  process.exitCode = 1;
  // Other errors can contain a symbol: the log of the Action gets a fixed text.
  console.error(error instanceof SetupError ? error.message : 'Aggiornamento non riuscito: restano i dati precedenti.');
});
