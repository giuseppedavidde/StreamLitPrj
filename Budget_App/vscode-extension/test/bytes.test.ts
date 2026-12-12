import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { base64ToBytes, bytesToBase64, utf8Decode, utf8Encode } from '../src/util/bytes';

describe('base64 helpers', () => {
  it('round-trips an empty array', () => {
    expect(bytesToBase64(new Uint8Array())).toBe('');
    expect(base64ToBytes('')).toEqual(new Uint8Array());
  });

  it('round-trips all 256 byte values', () => {
    const bytes = Uint8Array.from({ length: 256 }, (_, index) => index);
    const text = bytesToBase64(bytes);
    expect(text).toBe(Buffer.from(bytes).toString('base64'));
    expect(base64ToBytes(text)).toEqual(bytes);
  });

  it('round-trips 100000 random bytes', () => {
    const bytes = new Uint8Array(randomBytes(100_000));
    const text = bytesToBase64(bytes);
    expect(text).toBe(Buffer.from(bytes).toString('base64'));
    expect(base64ToBytes(text)).toEqual(bytes);
  });

  it('ignores whitespace in base64 text', () => {
    expect(base64ToBytes('AQID\nBA==\n')).toEqual(new Uint8Array([1, 2, 3, 4]));
  });
});

describe('utf8 helpers', () => {
  it('round-trips accented text', () => {
    const text = 'àèì €';
    expect(utf8Decode(utf8Encode(text))).toBe(text);
    expect(Buffer.from(utf8Encode(text)).toString('utf8')).toBe(text);
  });
});
