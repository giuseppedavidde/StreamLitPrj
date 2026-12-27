/** Prompts of the AI report, copied from `Crypto_Tracker.py`. */
import { pyFloat } from '../core/pynum';
import type { Analysis } from '../core/ta';
import type { ChatMessage } from '../types';

export interface PromptAsset {
  symbol: string;
  analysis: Analysis | null;
  holding: { cost: number | null; shares: number | null; invested: number | null } | null;
}

const signed = (value: number): string => `${value >= 0 ? '+' : ''}${value.toFixed(2)}`;

function summaryOf({ symbol, analysis, holding }: PromptAsset, budget: number): string {
  const number = (value: number | null | undefined): string => (value == null ? 'N/A' : pyFloat(value));
  let text = `\n\n--- ASSET: ${symbol} ---\n`;
  text += `Prezzo Attuale: ${number(analysis?.currentPrice)}\n`;
  text += `SMA50: ${number(analysis?.ema50)} | SMA200: ${number(analysis?.sma200)}\n`;
  text += `Volume Trend [HIGH/LOW]: ${analysis?.volumeTrend ?? 'N/A'} | Volatilità Daily: ${analysis?.dailyVolatility ?? 'N/A'}\n`;
  text += `Smart DCA Multiplier Consigliato: ${pyFloat(analysis?.smartDca.multiplier ?? 1)}x\n`;
  text += `Segnali Macro Innescati: ${(analysis?.smartDca.signals ?? []).join(', ')}\n`;
  if (!holding) return `${text}📌 PORTAFOGLIO: Token ${symbol} non presente nel portafoglio attuale.\n`;
  const cost = holding.cost;
  const price = analysis?.currentPrice;
  if (!cost || cost <= 0 || !price || holding.shares === null || holding.invested === null) {
    return `${text}📌 PORTAFOGLIO: Dati di carico non disponibili per ${symbol}\n`;
  }
  const newShares = holding.shares + budget / price;
  const newAverage = newShares > 0 ? (holding.invested + budget) / newShares : cost;
  text += `📌 PORTAFOGLIO ATTUALE: Quantità detenuta: ${holding.shares.toFixed(6)} | Investito: ${holding.invested.toFixed(2)} EUR | Prezzo Medio di Carico: ${cost.toFixed(4)} EUR\n`;
  text += `📊 Sconto/Premio vs Carico: ${signed(((price - cost) / cost) * 100)}%\n`;
  text += `🔮 Simulazione (se tutto il budget fosse qui): Nuovo PM Carico = ${newAverage.toFixed(4)} EUR (variazione ${signed(((newAverage - cost) / cost) * 100)}%)\n`;
  return text;
}

export function reportPrompt(input: { knowledge: string; budget: number; assets: readonly PromptAsset[] }): { system: string; user: string } {
  const { knowledge } = input;
  const summary = input.assets.map((asset) => summaryOf(asset, input.budget)).join('');
  return {
    system: `Sei un Crypto Asset Allocator specializzato. La tua conoscenza base è la seguente:\n\n${knowledge}\n\nREGOLE AGGIUNTIVE:\n- Ignora il PE Ratio (NVT) se non disponibile on-chain.\n- Decidi importi precisi in EUR per ogni token in base al budget totale, usando le formule (Volatilità, SMA50/200, Volume Trend, Moltiplicatori Smart DCA) spiegate nel testo.\n- REGOLA PRIORITARIA: Se il prezzo attuale di un token è SOTTO il prezzo medio di carico dell'investitore, quel token rappresenta un'opportunità di 'averaging down'. PREDILIGI l'allocazione verso i token dove lo sconto rispetto al prezzo di carico è maggiore, perché l'obiettivo è abbassare il più possibile il prezzo medio di carico nel breve termine.\n- Calcola e mostra sempre il NUOVO prezzo medio di carico stimato dopo l'allocazione suggerita.`,
    user: `Ho un BUDGET totale di ${pyFloat(input.budget)} EUR.\nI token candidati e le loro metriche sono i seguenti:\n${summary}\n\nAnalizza tutti i token secondo i criteri della knowledge. OBIETTIVO PRIMARIO: Abbassare il più possibile il prezzo medio di carico complessivo del portafoglio nel breve termine. Fornisci un portafoglio di ripartizione con importi EUR precisi, spiegando il ragionamento per ognuno e mostrando il NUOVO prezzo medio di carico stimato dopo l'acquisto.`,
  };
}

export function followUpPrompt(report: string, history: readonly ChatMessage[], question: string): string {
  let context = `Sei un Crypto Asset Allocator. Hai appena generato questo report:\n\n${report}\n\n`;
  for (const message of history) context += `${message.role.toUpperCase()}: ${message.content}\n`;
  return `${context}\nNuova domanda dell'utente: ${question}\n\nRispondi in modo preciso e conciso, in italiano.`;
}
