import { describe, expect, it } from 'vitest';
import { followUpPrompt, reportPrompt } from '../src/ai/prompts';
import { analyze } from '../src/core/ta';
import { golden } from './golden';

describe('prompts', () => {
  const analysis = analyze('BTC', golden.ta[0].bars)!;
  const { system, user } = reportPrompt({
    knowledge: 'KB-TEXT', budget: 500,
    assets: [
      { symbol: 'BTC', analysis, holding: { cost: 100, shares: 2, invested: 200 } },
      { symbol: 'NEW', analysis: null, holding: null },
    ],
  });

  it('has the rules of the Python prompt', () => {
    expect(system).toContain('Sei un Crypto Asset Allocator specializzato.');
    expect(system).toContain('KB-TEXT\n\nREGOLE AGGIUNTIVE:\n- Ignora il PE Ratio (NVT)');
    expect(system).toContain("REGOLA PRIORITARIA: Se il prezzo attuale di un token è SOTTO il prezzo medio di carico");
    expect(user).toContain('Ho un BUDGET totale di 500.0 EUR.');
    expect(user).toContain('OBIETTIVO PRIMARIO');
  });

  it('writes each asset as Python does', () => {
    expect(user).toContain('\n\n--- ASSET: BTC ---\nPrezzo Attuale: ');
    expect(user).toContain('SMA50: ');
    expect(user).toContain('Quantità detenuta: 2.000000 | Investito: 200.00 EUR | Prezzo Medio di Carico: 100.0000 EUR');
    expect(user).toMatch(/Sconto\/Premio vs Carico: [+-]\d+\.\d{2}%/);
    expect(user).toContain('Prezzo Attuale: N/A\nSMA50: N/A | SMA200: N/A');
    expect(user).toContain('Smart DCA Multiplier Consigliato: 1.0x');
    expect(user).toContain('Token NEW non presente nel portafoglio attuale.');
  });

  it('builds the follow-up context', () => {
    const text = followUpPrompt('REPORT', [{ role: 'user', content: 'uno' }], 'due');
    expect(text).toContain('questo report:\n\nREPORT\n\nUSER: uno\n\nNuova domanda dell\'utente: due');
    expect(text.endsWith('Rispondi in modo preciso e conciso, in italiano.')).toBe(true);
  });
});
