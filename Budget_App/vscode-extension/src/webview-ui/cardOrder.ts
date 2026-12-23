export const DASHBOARD_CARD_IDS = [
  'filters',
  'month',
  'insights',
  'runrate',
  'breakdown',
  'stats',
  'patrimonio',
  'investments',
  'cashflow',
  'waterfall',
  'transactions',
  'benchmark',
  'savings',
  'net-savings',
  'heatmap',
  'category-trend',
  'yoy',
] as const;

export type DashboardCardId = (typeof DASHBOARD_CARD_IDS)[number];

export type DropPosition = 'before' | 'after';

/**
 * Merges a saved card order with the default order.
 * Ignores ids that are not in `defaults`, duplicates and non-string values.
 * Inserts each missing default id directly after its nearest default predecessor
 * that is in the result, or at index 0 when no predecessor is in the result.
 */
export function mergeCardOrder(saved: unknown, defaults: readonly string[]): string[] {
  const known = new Set(defaults);
  const result: string[] = [];
  if (Array.isArray(saved)) {
    for (const id of saved) {
      if (typeof id === 'string' && known.has(id) && !result.includes(id)) result.push(id);
    }
  }
  defaults.forEach((id, index) => {
    if (result.includes(id)) return;
    let insertAt = 0;
    for (let previous = index - 1; previous >= 0; previous -= 1) {
      const position = result.indexOf(defaults[previous]!);
      if (position >= 0) {
        insertAt = position + 1;
        break;
      }
    }
    result.splice(insertAt, 0, id);
  });
  return result;
}

/** Returns a new order with `draggedId` before or after `targetId`. Does not change `order`. */
export function moveCard(
  order: readonly string[],
  draggedId: string,
  targetId: string,
  position: DropPosition,
): string[] {
  if (draggedId === targetId || !order.includes(draggedId) || !order.includes(targetId)) {
    return [...order];
  }
  const result = order.filter((id) => id !== draggedId);
  const targetIndex = result.indexOf(targetId);
  result.splice(position === 'before' ? targetIndex : targetIndex + 1, 0, draggedId);
  return result;
}
