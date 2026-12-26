// Synthetic Yahoo and broker answers for `cloud-smoke.mjs`. Load it with `node --import`.
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const value = (amount) => ({ value: String(amount) });
const PRICES = { SMOKEA: [150, 'USD'], 'SMOKEB.MI': [120, 'EUR'], 'BTC-EUR': [40000, 'EUR'], 'USDEUR=X': [0.9, 'EUR'] };

globalThis.fetch = async (input) => {
  const url = new URL(String(input));
  if (url.host.endsWith('finance.yahoo.com')) {
    const found = PRICES[decodeURIComponent(url.pathname.split('/').at(-1))];
    if (!found) return json({}, 404);
    return json({ chart: { result: [{
      meta: { currency: found[1] },
      timestamp: [Date.parse('2026-01-02T15:00:00Z') / 1000], indicators: { quote: [{ close: [found[0]] }] },
    }] } });
  }
  if (url.host === 'ndcdyn.interactivebrokers.com') {
    return new Response(url.pathname.endsWith('SendRequest')
      ? '<FlexStatementResponse><Status>Success</Status><ReferenceCode>1</ReferenceCode></FlexStatementResponse>'
      : '<FlexQueryResponse><OpenPositions><OpenPosition symbol="SMOKEA" description="Smoke Alpha" assetCategory="STK" '
        + 'listingExchange="NASDAQ" currency="USD" position="4" costBasisMoney="98765" markPrice="150" />'
        + '</OpenPositions></FlexQueryResponse>');
  }
  if (url.host === 'api.public.bitpanda.com') {
    if (url.pathname.endsWith('/portfolio')) return json({ data: [{ asset_id: 'btc', balance: value(0.5) }] });
    if (url.pathname.endsWith('/assets')) return json({ data: [{ id: 'btc', symbol: 'BTC', name: 'Bitcoin', type: 'CRYPTOCOIN' }] });
    return json({ data: [] });
  }
  // eToro refuses the key: the run must still succeed.
  return json({}, 401);
};
