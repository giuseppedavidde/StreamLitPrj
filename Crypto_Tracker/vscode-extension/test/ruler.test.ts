import { describe, expect, it } from 'vitest';
import { rulerLayout } from '../src/webview-ui/ruler';
import { row } from './rows';

describe('rulerLayout', () => {
  it('uses one scale and sorts from the lowest', () => {
    const layout = rulerLayout([row('UP', 120), row('DOWN', 60), row('NOPRICE', null), row('FREE', 5, 100, 0)], 2);
    expect(layout.scale).toBe(50);
    expect(layout.main.map((r) => r.symbol)).toEqual(['DOWN', 'UP', 'NOPRICE', 'FREE']);
    expect(layout.main.map((r) => Number(r.position.toFixed(6)))).toEqual([0.1, 0.7, 0.5, 0.5]);
    expect(layout.main.map((r) => r.reason)).toEqual([null, null, 'prezzo non disponibile', 'nessun costo di carico']);
  });

  it('keeps small positions apart, and they do not change the scale', () => {
    const layout = rulerLayout([row('BIG', 108, 100), row('TINY', 1, 1)], 2);
    expect([layout.scale, layout.main.map((r) => r.symbol), layout.dust.map((r) => r.symbol)]).toEqual([10, ['BIG'], ['TINY']]);
    expect(layout.dust[0]!.edge).toBe('left');
  });

  it('shows all rows when all are small', () => {
    const rows = Array.from({ length: 60 }, (_, i) => row(`C${i}`, 90));
    expect(rulerLayout(rows, 2).main).toHaveLength(60);
    expect(rulerLayout(rows, 2).dust).toHaveLength(0);
  });

  it('puts an outlier at the edge with an arrow', () => {
    const layout = rulerLayout([row('MOON', 450, 10), row('BIG', 100, 1000), row('TINY', 400, 1)], 2);
    expect(layout.scale).toBe(100);
    const moon = layout.main.find((r) => r.symbol === 'MOON')!;
    expect([moon.position, moon.edge, moon.pct]).toEqual([1, 'right', 350]);
    expect(layout.dust[0]!.edge).toBe('right');
  });
});
