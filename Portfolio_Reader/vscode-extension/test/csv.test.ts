import { describe, expect, it } from 'vitest';
import { formatNumber, parseCsv, serializeCsv, toNumber } from '../src/core/csv';
import { CSV } from './fixture';

const roundTrip = (text: string): string => serializeCsv(parseCsv(text));

describe('csv', () => {
  it('gives an identical text after a round trip', () => {
    expect(roundTrip(CSV)).toBe(CSV);
  });

  it('keeps CRLF and the BOM', () => {
    const text = `\uFEFF${CSV.replace(/\n/g, '\r\n')}`;
    expect(roundTrip(text)).toBe(text);
    expect(parseCsv(text)).toMatchObject({ eol: '\r\n', bom: true });
  });

  it('reads and writes quoted fields', () => {
    const text = 'a;b\n"x;y";"say ""hi"""\n';
    expect(parseCsv(text).rows).toEqual([['x;y', 'say "hi"']]);
    expect(roundTrip(text)).toBe(text);
  });

  it('pads short rows and rejects long rows', () => {
    expect(parseCsv('a;b;c\n1\n').rows).toEqual([['1', '', '']]);
    expect(() => parseCsv('a;b\n1;2;3\n')).toThrow('la riga dati 1 ha 3 campi');
  });

  it('rejects an empty file and an open quote', () => {
    expect(() => parseCsv('')).toThrow('Il CSV è vuoto.');
    expect(() => parseCsv('a\n"b')).toThrow('virgolette non chiuse');
  });

  it('converts numbers like the Python code', () => {
    expect([toNumber('1.5'), toNumber(' 2 '), toNumber('1e3'), toNumber(''), toNumber('abc'), toNumber(undefined)])
      .toEqual([1.5, 2, 1000, 0, 0, 0]);
    expect([formatNumber(5), formatNumber(2.5), formatNumber(0)]).toEqual(['5.0', '2.5', '0.0']);
  });
});
