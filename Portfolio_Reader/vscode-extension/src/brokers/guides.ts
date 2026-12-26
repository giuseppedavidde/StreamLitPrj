/** Export and key guides. Used by the host (URL) and by the webview (text). */
import type { BrokerId } from './types';

export interface BrokerGuide {
  label: string;
  url: string;
  kind: 'api' | 'file';
  steps: string[];
  /** A text for the AI assistant of the broker. `manual` is the alternative; `steps` follow both. */
  assistant?: { intro: string; prompt: string; manual: string[] };
  /** What nobody tested in a real account. */
  unverified: string;
}

export const GUIDES: Record<BrokerId, BrokerGuide> = {
  ibkr: {
    label: 'IBKR (Mexem)',
    url: 'https://portal.mexem.com/sso/Login',
    kind: 'api',
    steps: [
      'Salva la Flex Query e copia il Query ID.',
      'Apri le impostazioni di Flex Web Service Configuration e attiva lo stato.',
      'Imposta Expires After a 1 Year, salva e copia il Current Token.',
      'Qui premi Configura e incolla il token e il Query ID.',
    ],
    assistant: {
      intro: 'Incolla questo testo nell\'assistente AI di Mexem.',
      prompt: 'Crea una Activity Flex Query. Aggiungi la sezione Open Positions, scegli l\'opzione Summary e premi Select All. '
        + 'Scegli il formato XML e il periodo Last Business Day.',
      manual: [
        'Apri Performance & Reports > Flex Queries e premi + accanto a Activity Flex Query.',
        'Aggiungi la sezione Open Positions, scegli l\'opzione Summary e premi Select All.',
        'Per le opzioni controlla che siano selezionati: Asset Class, Symbol, Underlying Symbol, Put/Call, Strike, Expiry, '
          + 'Multiplier, Quantity, Mark Price, Cost Basis Money, Currency, Report Date.',
        'Scegli il formato XML e il periodo Last Business Day.',
      ],
    },
    unverified: 'Il percorso dei menu a mano viene da una guida MEXEM di terze parti e non è stato provato in un account.',
  },
  bitpanda: {
    label: 'Bitpanda',
    url: 'https://app.bitpanda.com/my-account/apikey',
    kind: 'api',
    steps: [
      'Crea una nuova API key.',
      'Seleziona i permessi balance, trading e transaction.',
      'Non selezionare nessun permesso che finisce con -write.',
      'Copia la chiave: è visibile una sola volta e dura al massimo 1 anno.',
      'Qui premi Configura e incolla la chiave.',
    ],
    unverified: 'Fonte: documentazione ufficiale. I dati reali possono differire.',
  },
  etoro: {
    label: 'eToro',
    url: 'https://www.etoro.com/settings/trade',
    kind: 'api',
    steps: [
      'Apri Settings > Trading > API Key Management e premi Create New Key.',
      'Scegli l\'ambiente Real e il permesso Read.',
      'Inserisci il codice ricevuto via SMS.',
      'Copia la Public API Key e la User Key.',
      'Qui premi Configura e incolla le due chiavi.',
    ],
    unverified: 'Il menu viene dalla documentazione ufficiale. L\'indirizzo diretto risponde, ma la pagina non è stata provata in un account.',
  },
  traderepublic: {
    label: 'Trade Republic',
    url: 'https://app.traderepublic.com/',
    kind: 'file',
    steps: [
      'Nell\'app apri il profilo > Kontoauszüge (Statements) > Transaktionsexport > Teilen (Share).',
      'Scegli una data iniziale precedente al primo acquisto e, come data finale, oggi.',
      'Premi Erstellen (Create) e copia il CSV sul PC.',
      'Non aprire e salvare il file con Excel.',
      'Qui premi Importa CSV.',
    ],
    unverified: 'I nomi dei menu vengono da guide di terze parti. Non ho trovato una fonte per i nomi in italiano.',
  },
  flatex: {
    label: 'Flatex',
    url: 'https://www.flatex.de/login',
    kind: 'file',
    steps: [
      'Usa la WebFiliale classica: Konto & Depot > Depotumsätze.',
      'Seleziona il periodo e premi Übernehmen.',
      'Apri il menu con i tre puntini > Export CSV. Se puoi scegliere, usa la variante con il numero di transazione.',
      'Per uno storico lungo esporta più file.',
      'Qui premi Importa CSV. Il file Depotbestand è facoltativo.',
      'Attenzione: il CSV dei Depotumsätze non contiene le commissioni, quindi il costo le esclude.',
    ],
    unverified: 'Fonti discordanti: una guida dice che la vista classica mostra solo 5 anni, una fonte recente dice che l\'export CSV non esiste.',
  },
};
