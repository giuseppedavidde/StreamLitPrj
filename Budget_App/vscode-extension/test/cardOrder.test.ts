import { describe, expect, it } from 'vitest';
import { DASHBOARD_CARD_IDS, mergeCardOrder, moveCard } from '../src/webview-ui/cardOrder';

const DEFAULTS = [...DASHBOARD_CARD_IDS];

describe('DASHBOARD_CARD_IDS', () => {
  it('has no duplicates', () => {
    expect(new Set(DEFAULTS).size).toBe(DEFAULTS.length);
  });

  it('starts with filters, month, wealth', () => {
    expect(DEFAULTS.slice(0, 3)).toEqual(['filters', 'month', 'wealth']);
  });

  it('puts breakdown directly before stats', () => {
    expect(DEFAULTS.indexOf('breakdown') + 1).toBe(DEFAULTS.indexOf('stats'));
  });
});

describe('mergeCardOrder', () => {
  it('returns the default order for empty or invalid input', () => {
    expect(mergeCardOrder(undefined, DASHBOARD_CARD_IDS)).toEqual(DEFAULTS);
    expect(mergeCardOrder([], DASHBOARD_CARD_IDS)).toEqual(DEFAULTS);
    expect(mergeCardOrder('x', DASHBOARD_CARD_IDS)).toEqual(DEFAULTS);
    expect(mergeCardOrder(null, DASHBOARD_CARD_IDS)).toEqual(DEFAULTS);
    expect(mergeCardOrder({}, DASHBOARD_CARD_IDS)).toEqual(DEFAULTS);
  });

  it('keeps a full saved permutation unchanged', () => {
    const saved = ['yoy', ...DEFAULTS.filter((id) => id !== 'yoy')];
    expect(mergeCardOrder(saved, DASHBOARD_CARD_IDS)).toEqual(saved);
  });

  it('ignores unknown ids, duplicates and non-string values', () => {
    const saved = ['obsolete-card', 'yoy', 'yoy', 42, null, ...DEFAULTS.filter((id) => id !== 'yoy')];
    expect(mergeCardOrder(saved, DASHBOARD_CARD_IDS)).toEqual([
      'yoy',
      ...DEFAULTS.filter((id) => id !== 'yoy'),
    ]);
  });

  it('inserts a missing id directly after its default predecessor', () => {
    const saved = DEFAULTS.filter((id) => id !== 'heatmap');
    const merged = mergeCardOrder(saved, DASHBOARD_CARD_IDS);
    expect(merged.indexOf('heatmap')).toBe(merged.indexOf('net-savings') + 1);
  });

  it('inserts a missing first id at index 0', () => {
    const saved = DEFAULTS.filter((id) => id !== 'filters').reverse();
    expect(mergeCardOrder(saved, DASHBOARD_CARD_IDS)[0]).toBe('filters');
  });
});

describe('moveCard', () => {
  it('moves a card before the target', () => {
    expect(moveCard(['a', 'b', 'c'], 'c', 'a', 'before')).toEqual(['c', 'a', 'b']);
  });

  it('moves a card after the target', () => {
    expect(moveCard(['a', 'b', 'c'], 'a', 'c', 'after')).toEqual(['b', 'c', 'a']);
  });

  it('returns an equal copy when dragged id and target id are the same', () => {
    const order = ['a', 'b', 'c'];
    const result = moveCard(order, 'b', 'b', 'before');
    expect(result).toEqual(order);
    expect(result).not.toBe(order);
  });

  it('returns an equal copy for an unknown id', () => {
    const order = ['a', 'b', 'c'];
    expect(moveCard(order, 'x', 'a', 'before')).toEqual(order);
    expect(moveCard(order, 'a', 'x', 'after')).toEqual(order);
  });

  it('does not change the input array', () => {
    const order = ['a', 'b', 'c'];
    moveCard(order, 'c', 'a', 'before');
    expect(order).toEqual(['a', 'b', 'c']);
  });
});
