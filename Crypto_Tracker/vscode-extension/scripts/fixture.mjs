// Synthetic AppState for the preview and the webview smoke test. It uses the real core modules.
import { build } from 'esbuild';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..');

export async function bundle(contents) {
  const result = await build({
    stdin: { contents, resolveDir: root, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', write: false,
  });
  return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);
}

export async function sampleState() {
  const core = await bundle(`
    export { evaluate, totals } from './src/core/holdings';
    export { portfolioHistory } from './src/core/history';
    export { PROVIDER_MODELS } from './src/types';
  `);
  // symbol, shares, average cost, price (null = no price), multiplier, signals
  const assets = [
    ['BTC', 0.0421, 61200, 52340, 2.0, ['Vicino/Sotto 200WMA']],
    ['SOL', 9.4, 142.5, 63.1, 2.5, ['Weekly RSI Estremo Ipervenduto (27.4)', 'Sotto EMA20 Weekly']],
    ['ADA', 1850, 0.92, 0.2113, 2.0, ['Weekly RSI Sottovalutato (36.2)', 'Sotto EMA20 Weekly']],
    ['XRP', 610, 0.55, 1.842, 0.5, ['Mayer > 2.0 (2.14)']],
    ['DOGE', 5200, 0.0863, 0.0991, 1.0, ['Nessun segnale macro di rilievo']],
    ['AVAX', 21.5, 38.4, 9.87, 1.5, ['Sotto EMA20 Weekly']],
    ['SHIB', 4200000, 0.0000265, 0.00000296, 1.5, ['Sotto EMA20 Weekly']],
    ['DOT', 6.2, 27.9, 1.12, 1.5, ['Sotto EMA20 Weekly']],
    ['NEWC', 40, 2.5, null, 1.0, ['Dati insufficienti: peso neutro']],
  ];
  const holdings = assets.map(([symbol, shares, cost]) => ({
    symbol, name: `${symbol} Crypto`, shares, cost, invested: shares * cost, lastBuy: '', lastStaking: '',
  }));
  const prices = new Map(assets.filter((asset) => asset[3] !== null).map((asset) => [asset[0], asset[3]]));
  const rows = core.evaluate(holdings, prices);

  let seed = 7;
  const random = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  const series = new Map(assets.filter((asset) => asset[3] !== null).map(([symbol, , cost, price]) => {
    const bars = [];
    for (let day = 0; day <= 2200; day += 1) {
      const t = day / 2200;
      const wave = 1 + 0.55 * Math.sin(t * 9) * (1 - t) + (random() - 0.5) * 0.08 * (day < 2200 ? 1 : 0);
      bars.push({ date: new Date(Date.UTC(2020, 11, 20) + day * 86400000).toISOString().slice(0, 10), close: (cost * 0.5 * (1 - t) + price * t) * wave });
    }
    return [symbol, bars];
  }));

  return {
    source: 'github', repository: 'owner/data', path: 'Crypto_Portfolio_csv.csv', pulledAt: '2026-03-10T08:30:00Z',
    canPush: true, busy: null, problem: null, rows, totals: core.totals(rows), dustPercent: 2, pricesAt: '2026-03-10T08:31:00Z',
    signals: assets.map(([symbol, , , price, multiplier, signals]) => ({ symbol, multiplier, signals, hasData: price !== null, lastClose: price })),
    history: core.portfolioHistory(series, new Map(rows.map((row) => [row.symbol, row.shares]))),
    operations: [{ id: 'a', kind: 'transaction', label: 'Acquisto SOL: 0.8 per 50 € (2026-03-09)', error: null }],
    changes: [{ symbol: 'SOL', isNew: false, cells: [{ column: 'Shares', before: '8.6', after: '9.4' }, { column: 'Invested (EUR)', before: '1289.5', after: '1339.5' }] }],
    importPlan: {
      fileName: 'bitpanda-export.csv',
      warnings: ['Il file contiene vendite o prelievi. Le regole di importazione sommano il loro importo in EUR o la loro quantità: controlla i totali.'],
      changes: [
        { symbol: 'BTC', before: { shares: 0.0421, cost: 61200, invested: 2576.5 }, after: { shares: 0.0455, cost: 60400, invested: 2748.2 }, lastTrade: '2026-03-01', preselected: true, note: null },
        { symbol: 'SOL', before: { shares: 9.4, cost: 142.5, invested: 1339.5 }, after: { shares: 8.9, cost: 141, invested: 1254.9 }, lastTrade: '2026-02-11', preselected: false, note: 'Il file ha meno quantità: possono mancare le ricompense di staking.' },
      ],
    },
    dca: { budget: 500, symbols: ['BTC', 'SOL', 'ADA'] },
    report: { text: '## Ripartizione\n\n| Asset | EUR |\n|---|---|\n| BTC | 160 |\n| SOL | 200 |\n| ADA | 140 |\n\n**SOL** ha lo sconto maggiore sul costo di carico.', running: false, error: null },
    chat: [{ role: 'user', content: 'Perché più SOL?' }, { role: 'assistant', content: 'Ha il moltiplicatore più alto.' }],
    ai: { provider: 'opencode', model: 'deepseek-v4-pro', keySet: true, envKeyAvailable: false, models: core.PROVIDER_MODELS.opencode },
  };
}
