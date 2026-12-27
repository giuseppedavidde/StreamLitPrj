/** Italian number and date texts. */
const locale = 'it-IT';
const number = (value: number, options: Intl.NumberFormatOptions): string =>
  value.toLocaleString(locale, { useGrouping: true, ...options });

export function eur(value: number, decimals = 0): string {
  return `${number(value, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })} €`;
}

/** Small coin prices keep their significant digits. */
export function price(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return 'n/d';
  const size = Math.abs(value);
  if (size >= 1000) return eur(value);
  if (size >= 1 || size === 0) return eur(value, 2);
  return `${number(value, { maximumSignificantDigits: 3 })} €`;
}

export function percent(value: number): string {
  return `${number(value, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
}

export function signedPercent(value: number): string {
  return `${value > 0 ? '+' : ''}${percent(value)}`;
}

export function amount(value: number): string {
  return number(value, { maximumFractionDigits: 8 });
}

export function multiplier(value: number): string {
  return `${number(value, { maximumFractionDigits: 1, minimumFractionDigits: 1 })}×`;
}

export function day(iso: string): string {
  return new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
}

export function moment(iso: string): string {
  return new Date(iso).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}
