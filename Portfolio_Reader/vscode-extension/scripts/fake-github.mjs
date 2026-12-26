/**
 * In-memory GitHub API and Bitpanda ticker with synthetic data, for tests and the preview.
 * The preview serializes the function: its body must not use a value from outside.
 */
export function installFakeGitHub(target, options = {}) {
  const now = new Date().toISOString();
  const header = 'Symbol;Name;Shares;Share cost (USD);Share cost (EUR);Invested (USD);Invested (EUR);Total Invested (USD);'
    + 'Total Invested (EUR);Last Purchase (YY-MM-DD);Category;TR Investment;TR Shares ;TR  Average Cost;Flatex Investment ;'
    + 'Flatex Shares;Flatex Average Cost;Others Investment;Others Shares;Others Average Cost';
  const trHeader = 'datetime,date,account_type,category,type,asset_class,name,symbol,shares,price,amount,fee,tax,currency,'
    + 'original_amount,original_currency,fx_rate,description,transaction_id,counterparty_name,counterparty_iban,'
    + 'payment_reference,mcc_code';
  const position = (over) => ({
    isin: null, category: 'Stock', currency: 'USD', price: null, priceSource: 'yahoo', issue: null, ...over,
  });
  const snapshot = (broker, positions) =>
    JSON.stringify({ broker, asOf: now.slice(0, 10), syncedAt: now, positions, skipped: [] });
  const files = new Map([
    ['My_Portfolio.csv', `${header}
AAA;Alpha Corp;10.0;100.0;;1000.0;0.0;1000.0;3050.0;13/09/2021;Stock;;;;;;;;;
BBB.MI;Beta ETF;30.0;;101.66666666666667;0.0;3050.0;;;2025-01-10;ETF;1000.0;10.0;100.0;2050.0;20.0;102.5;;;
`],
    ['Portfolio/ibkr/snapshot.json', snapshot('ibkr', [
      position({ symbol: 'AAA', name: 'Alpha Corp', shares: 4, invested: 400, price: { value: 150, currency: 'USD' } }),
      position({
        symbol: 'ZZZ990115C00030000', name: 'Zeta call', category: 'Altro', shares: -2, invested: -500,
        price: { value: 1.5, currency: 'USD' }, priceSource: 'broker',
        option: { underlying: 'ZZZ', right: 'C', strike: 30, expiry: '2099-01-15', multiplier: 100 },
      }),
    ])],
    ['Portfolio/bitpanda/snapshot.json', snapshot('bitpanda', [position({
      symbol: 'BTC-EUR', name: 'Bitcoin', category: 'Crypto', shares: 0.5, currency: 'EUR', invested: 10000,
      price: { value: 40000, currency: 'EUR' }, priceSource: 'broker',
    })])],
    ['Portfolio/trade-republic/transactions/2026-01-02_2026-01-02_00000000.csv', `${trHeader}
2026-01-02T10:00:00Z,2026-01-02,DEFAULT,TRADING,BUY,STOCK,Gamma,XX0000000001,2,50,-100,-1,,EUR,,,,,T1,,,,
`],
    ['Portfolio/web/state.json', JSON.stringify({
      version: 1, publishedAt: now, openings: {}, assignments: {}, excluded: [], aliases: {},
      market: {
        quotes: [['AAA', { price: 150, currency: 'USD' }], ['BBB.MI', { price: 120, currency: 'EUR' }]],
        rates: { EUR: 1, USD: 0.9 }, tickers: [],
      },
    })],
  ]);
  const requests = [];
  const sha = (text) => {
    let hash = 2166136261;
    for (let i = 0; i < text.length; i += 1) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619) >>> 0;
    return `${hash.toString(16).padStart(8, '0')}${text.length.toString(16)}`;
  };
  const treeSha = () => sha([...files].map(([path, text]) => path + sha(text)).join('|'));
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
  const encode = (text) => btoa(String.fromCharCode(...new TextEncoder().encode(text)));
  const decode = (base64) => new TextDecoder('utf-8', { ignoreBOM: true })
    .decode(Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)));
  const prefix = '/repos/giuseppedavidde/Data_for_Analysis';

  target.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? 'GET';
    const authorization = init.headers?.Authorization ?? null;
    requests.push({ method, host: url.host, path: url.pathname, authorization });
    if (url.host === 'api.bitpanda.com') return json({ BTC: { EUR: '50000' } });
    if (url.host !== 'api.github.com' || !url.pathname.startsWith(prefix)) return json({}, 404);
    if (authorization !== 'Bearer synthetic-token') return json({}, 401);
    const route = url.pathname.slice(prefix.length);
    // The branch of the GitHub Action exists only with the option `auto` (the text of `auto.json`).
    if (route === '/git/trees/portfolio-auto') {
      return options.auto === undefined ? json({}, 404)
        : json({ truncated: false, tree: [{ path: 'auto.json', type: 'blob', sha: sha(options.auto) }] });
    }
    if (route.startsWith('/git/trees/')) {
      return json({ truncated: false, tree: [...files].map(([path, text]) => ({ path, type: 'blob', sha: sha(text) })) });
    }
    if (route.startsWith('/git/blobs/')) {
      const found = [...files.values(), ...(options.auto === undefined ? [] : [options.auto])].find((text) => sha(text) === route.slice('/git/blobs/'.length));
      return found === undefined ? json({}, 404) : json({ content: encode(found) });
    }
    if (route.startsWith('/contents/') && method === 'PUT') {
      if (options.readOnly) return json({}, 403);
      const path = decodeURIComponent(route.slice('/contents/'.length));
      const body = JSON.parse(init.body);
      const old = files.get(path);
      if (old !== undefined && !body.sha) return json({}, 422);
      if (body.sha && (old === undefined || body.sha !== sha(old))) return json({}, 409);
      files.set(path, decode(body.content));
      return json({ commit: { tree: { sha: treeSha() } } }, old === undefined ? 201 : 200);
    }
    return json({}, 404);
  };
  return { files, requests };
}
