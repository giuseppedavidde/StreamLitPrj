/** Synthetic export files. */
export const TR_HEADER = 'datetime,date,account_type,category,type,asset_class,name,symbol,shares,price,amount,fee,tax,currency,original_amount,original_currency,fx_rate,description,transaction_id,counterparty_name,counterparty_iban,payment_reference,mcc_code';

export function trRow(over: Partial<Record<string, string>>): string {
  const values: Record<string, string> = {
    datetime: '2026-01-02T10:00:00Z', date: '2026-01-02', account_type: 'DEFAULT', category: 'TRADING', type: 'BUY',
    asset_class: 'STOCK', name: 'Alpha', symbol: 'XX0000000001', shares: '2', price: '50', amount: '-100', fee: '-1',
    tax: '', currency: 'EUR', transaction_id: 'T1', ...over,
  };
  return TR_HEADER.split(',').map((column) => values[column] ?? '').join(',');
}
export const trCsv = (...rows: string[]): string => `${TR_HEADER}\n${rows.join('\n')}\n`;

export const FLATEX_A = 'Nummer;Buchtag;Valuta;ISIN;Bezeichnung;Nominal;;Buchungsinformationen;TA-Nr.;Kurs;;Depot';
export const FLATEX_B = 'Buchungstag;Valuta;Bezeichnung;ISIN;Nominal (Stk.);;Betrag;;Kurs;;Devisenkurs;TA.-Nr.;Buchungsinformation';
export const flatexA = (date: string, isin: string, shares: string, text: string, ta: string, price = '10,50'): string =>
  `12345678;${date};${date};${isin};Gamma;${shares};Stk.;${text};${ta};${price};EUR;9876543`;
export const HOLDINGS = 'Bezeichnung;ISIN;Kategorie;Stk./Nominale;Einstandswert;';
