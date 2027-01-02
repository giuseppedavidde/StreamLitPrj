/** Broker page, custody strip, view selector and live warnings. Broker data goes into the DOM as text only. */
import { GUIDES } from '../brokers/guides';
import { BROKER_IDS, type BrokerId, type Owner, type OwnerSplit } from '../brokers/types';
import type { AutoInfo } from '../core/autoState';
import type { Allocation } from '../core/live';
import { OWNERS, parseQuantity, partKey, shareTolerance, splitShares } from '../core/split';
import type { BrokerCard, BrokersState, CsvUpdatePreview, ImportPreview } from '../types';
import type { UiContext } from './context';
import { clear, el, fmtEur, type Child } from './dom';

const openGuides = new Set<BrokerId>();
let focused: BrokerId | null = null;
const splitDrafts = new Map<string, Partial<Record<Owner, string>>>(); // by partKey

const FORMATS = {
  'traderepublic/transactions': 'Trade Republic, transazioni',
  'flatex/transactions': 'Flatex, Depotumsätze',
  'flatex/holdings': 'Flatex, Depotbestand',
} as const;

const day = (value: string | null): string => (value ? new Date(value).toLocaleDateString('it-IT') : '');
const time = (value: string): string =>
  new Date(value).toLocaleString('it-IT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const quantity = (value: number): string => value.toLocaleString('it-IT', { maximumFractionDigits: 8 });
// No thousands separator: the split input reads `1.234` as a decimal number.
const plain = (value: number): string => value.toLocaleString('it-IT', { maximumFractionDigits: 8, useGrouping: false });

function button(label: string, onClick: () => void, className = 'btn small'): HTMLButtonElement {
  const node = el('button', { className, text: label, attrs: { type: 'button' } });
  node.addEventListener('click', onClick);
  return node;
}

function status(card: BrokerCard, web: boolean): { text: string; tone: string } {
  if (card.syncing) return { text: 'Sincronizzazione in corso', tone: '' };
  if (card.error) return { text: 'Errore', tone: 'bad' };
  if (card.syncedAt && card.stale) return { text: 'Dati da aggiornare', tone: 'stale' };
  if (card.syncedAt) return { text: 'Aggiornato', tone: 'good' };
  if (GUIDES[card.id].kind === 'file') return { text: 'Nessun file importato', tone: '' };
  if (web) return { text: 'Nessun dato nel repository', tone: '' };
  return { text: card.configured ? 'Configurato, ancora senza dati' : 'Da configurare', tone: '' };
}

// Custody strip

export function renderStrip(ctx: UiContext, state: BrokersState): HTMLElement {
  interface Segment { id: BrokerId | 'csv'; name: string; value: number | null; note: string; fill: 'solid' | 'stale' | 'empty' }
  const segments: Segment[] = state.brokers.map((card) => {
    const hasData = card.value !== null && card.value > 0;
    let note = !card.syncedAt ? status(card, ctx.state.platform === 'web').text
      : `${card.stale ? 'vecchi, ' : ''}dati del ${day(card.asOf ?? card.syncedAt)}`;
    if (card.value !== null && card.value < 0) note += ', valore netto negativo';
    return {
      id: card.id, name: GUIDES[card.id].label, value: card.value, note,
      fill: !hasData ? 'empty' : card.stale || card.error ? 'stale' : 'solid',
    };
  });
  if (state.csvValue !== null && state.csvValue > 0) {
    segments.push({ id: 'csv', name: 'Solo CSV', value: state.csvValue, note: 'dal tuo file', fill: 'solid' });
  }
  const total = segments.reduce((sum, segment) => sum + Math.max(0, segment.value ?? 0), 0);
  const items = segments.map((segment) => {
    const share = segment.fill !== 'empty' && total > 0 ? (segment.value! / total) * 100 : 0;
    const percent = share > 0 ? ` · ${share.toFixed(share < 10 ? 1 : 0)}%` : '';
    const node = el('button', {
      className: `strip-item broker-${segment.id} ${segment.fill}`,
      attrs: { type: 'button', 'data-broker': segment.id },
    }, [
      el('span', { className: 'strip-bar' }),
      el('span', { className: 'strip-name', text: segment.name }),
      el('span', { className: 'strip-value', text: segment.value === null ? '—' : `${fmtEur(segment.value)}${percent}` }),
      el('span', { className: 'strip-note', text: segment.note }),
    ]);
    node.style.setProperty('--share', share.toFixed(3));
    node.addEventListener('click', () => {
      focused = segment.id === 'csv' ? null : segment.id;
      ctx.state.page = 'brokers';
      ctx.persist();
      ctx.renderAll();
    });
    return node;
  });
  return el('div', { className: 'strip', attrs: { role: 'group', 'aria-label': 'Valore per broker' } }, items);
}

// Dashboard parts

export function viewSelector(ctx: UiContext): HTMLElement {
  const current = ctx.state.brokers?.view ?? 'live';
  const options = [['live', 'Live'], ['csv', 'CSV (backup)']] as const;
  return el('div', { className: 'view-switch', attrs: { role: 'group', 'aria-label': 'Fonte dei dati' } },
    options.map(([view, label]) => {
      const node = button(label, () => ctx.post({ type: 'setView', view }), `tab ${current === view ? 'active' : ''}`);
      node.setAttribute('aria-pressed', String(current === view));
      return node;
    }));
}

export function liveWarnings(state: BrokersState): HTMLElement[] {
  const warnings: string[] = [];
  for (const card of state.brokers) {
    const name = GUIDES[card.id].label;
    if (card.error) warnings.push(`${name}: ${card.error}`);
    if (card.stale) warnings.push(`${name}: dati del ${day(card.asOf ?? card.syncedAt)}, da aggiornare.`);
    const problems = card.issues.length + card.skipped.filter((item) => item.instrument).length;
    if (problems > 0) {
      warnings.push(`${name}: ${problems === 1 ? '1 posizione' : `${problems} posizioni`} da controllare nella pagina Broker.`);
    }
  }
  const free = state.allocations.filter((item) => item.free > 0);
  if (free.length > 0 && state.brokers.some((card) => card.syncedAt)) {
    const list = free.map((item) => `${item.symbol} (${quantity(item.free)} quote)`).join(', ');
    warnings.push(`Contano dal CSV, perché nessun broker con dati le ha: ${list}.`);
  }
  const exceeded = [...new Set(state.allocations.filter((item) => item.excess > 0).map((item) => item.symbol))];
  if (exceeded.length > 0) {
    warnings.push(`Le quantità scelte a mano superano quelle del CSV per ${exceeded.join(', ')}: `
      + 'quantità ridotte in proporzione. Controllale nella pagina Broker.');
  }
  return warnings.map((text) => el('div', { className: 'alert warn', text }));
}

// Broker page

function autoLines(auto: AutoInfo | null | undefined): HTMLElement[] {
  if (!auto) return [];
  const when = new Date(auto.checkedAt).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' });
  return [
    el('p', { className: 'muted', text: `Ultimo aggiornamento automatico: ${when}` }),
    ...auto.problems.map((text) => el('p', { className: 'bad', text })),
  ];
}

/** Web app: the repository is read through the GitHub API, so there are no git commands. */
function cloudBar(ctx: UiContext, state: BrokersState): HTMLElement {
  const { cloud } = ctx.state;
  const published = cloud?.publishedAt
    ? `pubblicati il ${new Date(cloud.publishedAt).toLocaleString('it-IT')}` : 'non ancora pubblicati';
  return el('section', { className: 'repo-bar', attrs: { 'aria-label': 'Dati su GitHub' } }, [
    el('div', { className: 'repo-text' }, [
      el('h2', { text: 'Dati su GitHub' }),
      el('p', { className: 'repo-path', text: `${cloud?.repo ?? ''} · ${published}` }),
      ...autoLines(state.auto),
      cloud?.error ? el('p', { className: 'bad', text: cloud.error }) : null,
    ]),
    el('div', { className: 'page-actions' }, [button('Aggiorna', () => ctx.post({ type: 'gitFetch' }))]),
  ]);
}

function repoBar(ctx: UiContext, state: BrokersState): HTMLElement {
  const { git } = state;
  const words: string[] = [];
  if (git.problem) words.push(git.problem);
  else {
    words.push(`Branch ${git.branch ?? '—'}`);
    words.push(git.ahead === 0 && git.behind === 0 ? 'allineato con GitHub'
      : `${git.ahead} commit da inviare, ${git.behind} da scaricare`);
  }
  if (git.branch) {
    words.push(git.changes.length === 0 ? 'nessun file da salvare' : `${git.changes.length} file da salvare`);
    if (git.otherChanges > 0) words.push(`${git.otherChanges} altre modifiche fuori da Portfolio (non le tocco)`);
  }
  return el('section', { className: 'repo-bar', attrs: { 'aria-label': 'Dati su GitHub' } }, [
    el('div', { className: 'repo-text' }, [
      el('h2', { text: 'Dati su GitHub' }),
      el('p', { className: git.problem ? 'bad' : '', text: words.join(' · ') }),
      ...autoLines(state.auto),
      git.path ? el('p', { className: 'muted repo-path', text: git.path }) : null,
      git.changes.length > 0
        ? el('details', {}, [
          el('summary', { text: 'File modificati' }),
          el('ul', {}, git.changes.map((file) => el('li', { text: file }))),
        ])
        : null,
    ]),
    el('div', { className: 'page-actions' }, [
      button('Aggiorna', () => ctx.post({ type: 'gitFetch' })),
      button('Commit', () => ctx.post({ type: 'gitCommit' })),
      button('Push', () => ctx.post({ type: 'gitPush' })),
      button('Pubblica per il web', () => ctx.post({ type: 'publishWeb' })),
      button('Scegli cartella', () => ctx.post({ type: 'pickDataRepo' }), 'btn small ghost'),
    ]),
  ]);
}

function dataTable(head: string[], rows: string[][]): HTMLElement {
  const cells = (tag: 'td' | 'th', values: string[]): HTMLElement => el('tr', {}, values.map((text) => el(tag, { text })));
  return el('div', { className: 'table-scroll' }, [
    el('table', { className: 'data-table' }, [
      el('thead', {}, [cells('th', head)]),
      el('tbody', {}, rows.map((row) => cells('td', row))),
    ]),
  ]);
}

function previewPanel(ctx: UiContext, preview: ImportPreview): HTMLElement {
  const confirm = button('Conferma', () => {
    if (ctx.state.platform === 'web') confirm.disabled = true;
    ctx.post({ type: 'importConfirm' });
  }, 'btn primary');
  return el('section', { className: 'import-preview' }, [
    el('h2', { text: 'Anteprima importazione' }),
    el('p', { className: 'muted', text: 'Nulla è stato scritto. Controlla le quantità e poi conferma.' }),
    dataTable(['File', 'Formato', 'Periodo', 'Righe', 'Nuove', 'Già presenti'], preview.files.map((file) => [
      file.name, FORMATS[file.format], `${day(file.from)} – ${day(file.to)}`,
      String(file.rows), String(file.newRows), String(file.duplicates),
    ])),
    preview.quantities.length > 0
      ? dataTable(['Titolo', 'Strumento', 'Quote prima', 'Quote dopo'], preview.quantities.map((item) => [
        item.name, item.instrument, quantity(item.before), quantity(item.after),
      ]))
      : null,
    preview.ignored.length > 0
      ? el('p', { text: `Righe non gestite: ${preview.ignored.map((item) => `${item.type} (${item.count})`).join(', ')}` })
      : null,
    preview.issues.length > 0 ? el('ul', { className: 'notes' }, preview.issues.map((text) => el('li', { text }))) : null,
    el('div', { className: 'button-row' }, [
      confirm,
      button('Annulla', () => ctx.post({ type: 'importCancel' }), 'btn ghost'),
    ]),
  ]);
}

const KINDS = { new: 'Nuovo', changed: 'Modificato', sold: 'Venduto, azzerato' } as const;
const LOCATIONS = {
  commit: 'Il CSV è nel repository dati: dopo la scrittura usa Commit e Push. La copia di backup resta sul PC, se il CSV è nella radice.',
  repo: 'Il CSV è nel repository dati ma fuori da Portfolio: il pulsante Commit non lo include.',
  local: 'Il CSV resta su questo PC: Commit e Push non lo includono.',
} as const;

function csvPanel(ctx: UiContext, state: BrokersState, preview: CsvUpdatePreview): HTMLElement {
  const euro = (value: number | null): string => (value === null ? 'n/d' : fmtEur(value));
  const list = (title: string, items: CsvUpdatePreview['kept']): Child => (items.length === 0 ? null : el('div', {}, [
    el('h3', { text: title }),
    el('ul', { className: 'notes' }, items.map((item) => el('li', { text: `${item.symbol}: ${item.reason}.` }))),
  ]));
  const old = state.brokers.filter((card) => card.syncedAt && (card.stale || card.error))
    .map((card) => `${GUIDES[card.id].label} (dati del ${day(card.asOf ?? card.syncedAt)})`);
  const { changes } = preview;
  return el('section', { className: 'import-preview csv-update' }, [
    el('h2', { text: 'Anteprima del nuovo CSV' }),
    el('p', {
      className: 'muted',
      text: changes.length > 0 ? 'Nulla è stato scritto. Controlla le righe e poi scrivi.' : 'Nessuna riga da aggiornare.',
    }),
    old.length > 0
      ? el('div', { className: 'alert warn', text: `Uso dati vecchi o con l'ultima sincronizzazione fallita: ${old.join(', ')}.` })
      : null,
    changes.some((item) => item.kind === 'new')
      ? el('p', { text: 'Titoli nuovi: controlla che non siano già nel CSV con un altro codice.' }) : null,
    changes.length > 0
      ? dataTable(['Titolo', 'Stato', 'Quote prima', 'Quote dopo', 'Costo prima', 'Costo dopo', 'Dove sono'], changes.map((item) => [
        item.symbol, KINDS[item.kind], quantity(item.before), quantity(item.after), euro(item.costBefore), euro(item.costAfter),
        [
          ...item.brokers.map(([broker, value]) => `${GUIDES[broker].label} ${quantity(value)}`),
          ...(item.rest > 0 ? [`Senza broker ${quantity(item.rest)}`] : []),
          ...(item.note ? [item.note] : []),
        ].join(' · ') || 'In nessun broker',
      ]))
      : null,
    changes.length > 0
      ? el('p', { text: `Capitale investito nel CSV: prima ${euro(preview.costBefore)}, dopo ${euro(preview.costAfter)}.` }) : null,
    list('Non aggiornati nel CSV', preview.kept),
    list('Solo nella vista Live', preview.excluded),
    el('p', { className: 'muted repo-path', text: `${preview.path}. ${LOCATIONS[preview.location]}` }),
    el('div', { className: 'button-row' }, [
      changes.length > 0
        ? button('Scrivi nel CSV', () => ctx.post({ type: 'csvUpdateConfirm' }), 'btn primary') : null,
      button(changes.length > 0 ? 'Annulla' : 'Chiudi', () => ctx.post({ type: 'csvUpdateCancel' }), 'btn ghost'),
    ]),
  ]);
}

function csvBar(ctx: UiContext, state: BrokersState): HTMLElement {
  const action = button('Aggiorna il CSV', () => ctx.post({ type: 'csvUpdatePreview' }), 'btn small primary');
  action.disabled = !ctx.state.portfolio.filePath || !state.brokers.some((card) => card.syncedAt)
    || state.brokers.some((card) => card.syncing);
  return el('section', { className: 'repo-bar csv-bar', attrs: { 'aria-label': 'CSV di riserva' } }, [
    el('div', { className: 'repo-text' }, [
      el('h2', { text: 'CSV di riserva' }),
      el('p', {
        className: 'muted',
        text: 'Porta nel CSV le quote e i costi dei broker, così la vista CSV resta valida anche senza chiavi o API. Prima vedi un\'anteprima.',
      }),
    ]),
    el('div', { className: 'page-actions' }, [action]),
  ]);
}

function guide(ctx: UiContext, id: BrokerId): HTMLElement {
  const info = GUIDES[id];
  const list = (steps: string[]): HTMLElement => el('ol', {}, steps.map((text) => el('li', { text })));
  const { assistant } = info;
  const body = assistant
    ? [
      el('h3', { text: 'Con l’assistente AI' }),
      el('p', { text: assistant.intro }),
      el('blockquote', { className: 'guide-prompt', text: assistant.prompt }),
      button('Copia testo', () => ctx.post({ type: 'copyGuidePrompt', broker: id })),
      el('h3', { text: 'In alternativa, a mano' }),
      list(assistant.manual),
      el('h3', { text: 'Poi, in entrambi i casi' }),
      list(info.steps),
    ]
    : [list(info.steps)];
  return el('div', { className: 'guide', attrs: { id: `guide-${id}` } }, [
    ...body,
    el('p', { className: 'muted', text: `Non verificato: ${info.unverified}` }),
  ]);
}

/** Web app: the browser file dialog. */
function pickFiles(ctx: UiContext): void {
  const input = el('input', { attrs: { type: 'file', accept: '.csv,text/csv', multiple: '' } });
  input.addEventListener('change', () => {
    void Promise.all([...(input.files ?? [])].map(async (file) => ({
      name: file.name, modified: file.lastModified, bytes: new Uint8Array(await file.arrayBuffer()),
    }))).then((files) => {
      if (files.length > 0) ctx.post({ type: 'importFiles', files });
    }).catch(() => ctx.toast('error', 'File non leggibile.'));
  });
  input.click();
}

function brokerRow(ctx: UiContext, card: BrokerCard): HTMLElement {
  const web = ctx.state.platform === 'web';
  const info = GUIDES[card.id];
  const state = status(card, web);
  const open = openGuides.has(card.id);
  const meta: string[] = [];
  if (card.asOf) meta.push(`Dati del ${day(card.asOf)}`);
  // In the web app, the time of a file import is not known.
  if (card.syncedAt && !(web && info.kind === 'file')) meta.push(`${info.kind === 'api' ? 'sincronizzato' : 'importato'} il ${time(card.syncedAt)}`);
  if (card.syncedAt) meta.push(card.positions === 1 ? '1 posizione' : `${card.positions} posizioni`);
  if (card.value !== null) meta.push(fmtEur(card.value));

  const actions: Child[] = [];
  const main = card.configured ? 'btn small' : 'btn small primary';
  if (info.kind === 'api' && !web) {
    actions.push(button('Configura', () => ctx.post({ type: 'brokerConfigure', broker: card.id }), main));
    if (card.configured) {
      const sync = button('Sincronizza', () => ctx.post({ type: 'brokerSync', broker: card.id }), 'btn small primary');
      sync.disabled = card.syncing;
      actions.push(sync, button('Rimuovi', () => ctx.post({ type: 'brokerRemove', broker: card.id }), 'btn small ghost'));
    }
  } else if (info.kind === 'file') {
    actions.push(button('Importa CSV', () => (web ? pickFiles(ctx) : ctx.post({ type: 'importPick' })), 'btn small primary'));
  }
  if (card.id === 'bitpanda' && !web) actions.push(button('Costo depositi', () => ctx.post({ type: 'depositCost' })));
  actions.push(button('Apri sito', () => ctx.post({ type: 'brokerOpen', broker: card.id }), 'btn small ghost'));
  const toggle = button('Guida', () => {
    if (open) openGuides.delete(card.id);
    else openGuides.add(card.id);
    ctx.renderMain();
  }, 'btn small ghost');
  toggle.setAttribute('aria-expanded', String(open));
  if (!web || info.kind === 'file') actions.push(toggle);

  const opening = (instrument: string): HTMLElement | null =>
    !web && (card.id === 'traderepublic' || card.id === 'flatex')
      ? button('Saldo iniziale', () => ctx.post({ type: 'opening', broker: card.id, instrument }))
      : null;
  const notes = [
    ...card.issues.map((item) => el('li', {}, [el('span', { text: `${item.name}: ${item.text}` }), opening(item.instrument)])),
    ...card.skipped.map((item) => el('li', { className: item.instrument ? '' : 'muted' }, [
      el('span', { text: `Escluso ${item.label}: ${item.reason}` }),
      item.instrument ? opening(item.instrument) : null,
    ])),
  ];
  return el('li', { className: `broker-row broker-${card.id}`, attrs: { 'data-broker': card.id, tabindex: '-1' } }, [
    el('div', { className: 'broker-head' }, [
      el('div', {}, [
        el('h2', { text: info.label }),
        el('p', { className: `broker-status ${state.tone}`, text: state.text }),
        meta.length > 0 ? el('p', { className: 'muted', text: meta.join(' · ') }) : null,
      ]),
      el('div', { className: 'page-actions' }, actions),
    ]),
    card.error ? el('div', { className: 'alert error', text: card.error }) : null,
    notes.length > 0 ? el('ul', { className: 'notes' }, notes) : null,
    open ? guide(ctx, card.id) : null,
  ]);
}

const ownerName = (owner: Owner): string => (owner === 'manual' ? 'Nessun broker (resta dal CSV)' : GUIDES[owner].label);

/** Editor of the quantities of one part. Input events change only the draft, the status and `Salva`. */
function splitEditor(
  ctx: UiContext, state: BrokersState, part: Allocation, draft: Partial<Record<Owner, string>>, index: number,
): HTMLElement {
  const key = partKey(part);
  const column = part.part;
  const line = el('p', { className: 'split-status', attrs: { role: 'status' } });
  const close = (): void => {
    splitDrafts.delete(key);
    ctx.renderMain();
  };
  /** Quantities above 0, or null if one text is invalid. */
  const read = (): Partial<Record<Owner, number>> | null => {
    const result: Partial<Record<Owner, number>> = {};
    for (const owner of OWNERS) {
      const value = parseQuantity(draft[owner] ?? '');
      if (value === null) return null;
      if (value > 0) result[owner] = value;
    }
    return result;
  };
  const save = button('Salva', () => {
    const values = read();
    if (!values) return;
    const split: OwnerSplit | null = Object.keys(values).length > 0 ? values : null;
    ctx.post({ type: 'assignPart', symbol: part.symbol, part: column, split });
    close();
  }, 'btn small primary');
  const update = (): void => {
    const values = read();
    const result = values ? splitShares(values, part.shares) : null;
    const bad = !result || result.excess > 0;
    line.textContent = !result
      ? 'Quantità non valida: usa solo cifre e una virgola o un punto, massimo 8 decimali.'
      : result.excess > 0 ? `Superi le quote del CSV di ${plain(result.excess)}.`
        : `Restano in automatico: ${plain(result.free)} di ${plain(part.shares)}`;
    line.classList.toggle('bad', bad);
    save.disabled = bad;
  };
  const fields = OWNERS.map((owner) => {
    const id = `split-${index}-${owner}`;
    const input = el('input', {
      className: 'control',
      attrs: { id, type: 'text', inputmode: 'decimal', 'data-split': `${key}|${owner}` },
    });
    input.value = draft[owner] ?? '';
    input.addEventListener('input', () => {
      draft[owner] = input.value;
      update();
    });
    let hint = '';
    if (owner !== 'manual') {
      const held = state.held[part.symbol]?.[owner];
      hint = held !== undefined ? `ne ha ${plain(held)} in tutto`
        : state.brokers.find((card) => card.id === owner)?.syncedAt ? 'non presente nei suoi dati' : 'nessun dato';
      input.setAttribute('aria-describedby', `${id}-hint`);
    }
    return el('div', { className: 'split-line' }, [
      el('label', { text: ownerName(owner), attrs: { for: id } }),
      input,
      el('span', { className: 'muted', text: hint, attrs: { id: `${id}-hint` } }),
    ]);
  });
  update();
  return el('tr', { className: 'split-row' }, [
    el('td', { attrs: { colspan: '4' } }, [
      ...fields,
      line,
      el('div', { className: 'button-row' }, [save, button('Annulla', close, 'btn small ghost')]),
    ]),
  ]);
}

/** Text of the owners of one CSV part: automatic, manual and remainder. */
function ownership(state: BrokersState, item: Allocation): HTMLElement[] {
  const describe = ([owner, value]: [Owner, number]): string => {
    if (owner === 'manual') return `Nessun broker ${plain(value)}`;
    const card = state.brokers.find((entry) => entry.id === owner);
    const label = GUIDES[owner].label;
    if (!card?.syncedAt) return `${label} ${plain(value)} (nessun dato: contano dal CSV)`;
    const held = state.held[item.symbol]?.[owner] ?? 0;
    const old = card.stale || card.error ? ' (dati vecchi)' : '';
    // Almost equal: show only the broker quantity.
    if (Math.abs(held - value) <= shareTolerance(value)) return `${label} ${plain(held)}${old}`;
    return `${label} ${plain(value)}${held > value ? ` · il broker ne ha ${plain(held)}, contano tutte` : ` (ne ha solo ${plain(held)})`}${old}`;
  };
  const lines: HTMLElement[] = [];
  if (item.auto.length > 0) lines.push(el('div', { text: `Automatico: ${item.auto.map(describe).join(' · ')}` }));
  if (item.manual.length > 0) lines.push(el('div', { text: `Scelta manuale: ${item.manual.map(describe).join(' · ')}` }));
  if (item.excess > 0) lines.push(el('div', { className: 'bad', text: `Superano il CSV di ${plain(item.excess)}` }));
  if (item.free > 0) {
    lines.push(el('div', {
      className: 'muted',
      text: lines.length > 0 ? `Restano dal CSV: ${plain(item.free)}` : 'In nessun broker con dati: contano tutte dal CSV.',
    }));
  }
  return lines;
}

function ownerTable(ctx: UiContext, state: BrokersState): HTMLElement {
  const rows = state.allocations.flatMap((item, index) => {
    const key = partKey(item);
    const stored = state.assignments[item.symbol]?.[item.part];
    const draft = splitDrafts.get(key);
    const toggle = button('Correggi a mano', () => {
      if (draft) splitDrafts.delete(key);
      else {
        const values: Partial<Record<Owner, string>> = {};
        if (typeof stored === 'string') values[stored] = plain(item.shares);
        else for (const [owner, value] of Object.entries(stored ?? {}) as [Owner, number][]) values[owner] = plain(value);
        splitDrafts.set(key, values);
      }
      ctx.renderMain();
    }, 'btn small ghost');
    toggle.setAttribute('aria-expanded', String(draft !== undefined));
    toggle.setAttribute('aria-label', `Correggi a mano ${item.symbol}`);
    const reset = stored ? button('Torna automatico', () => {
      splitDrafts.delete(key);
      ctx.post({ type: 'assignPart', symbol: item.symbol, part: item.part, split: null });
    }, 'btn small ghost') : null;
    const row = el('tr', { attrs: { 'data-symbol': item.symbol } }, [
      el('td', { text: item.symbol }),
      el('td', { text: item.part === 'Others' ? 'Colonna Others' : 'Senza colonna' }),
      el('td', { text: quantity(item.shares) }),
      el('td', {}, [...ownership(state, item), ctx.state.platform === 'web' ? null : el('div', {}, [toggle, reset])]),
    ]);
    return draft ? [row, splitEditor(ctx, state, item, draft, index)] : [row];
  });
  return el('section', { className: 'owners' }, [
    el('h2', { text: 'Quote del CSV senza broker' }),
    el('p', {
      className: 'muted',
      text: 'Abbinamento automatico: le quote che un broker possiede già non contano due volte. Il resto conta dal CSV. Non devi scegliere nulla.',
    }),
    el('div', { className: 'table-scroll' }, [
      el('table', { className: 'data-table' }, [
        el('thead', {}, [el('tr', {}, ['Titolo', 'Origine', 'Quote', 'Dove sono'].map((text) => el('th', { text })))]),
        el('tbody', {}, rows),
      ]),
    ]),
  ]);
}

export function renderBrokers(root: HTMLElement, ctx: UiContext): void {
  // A new message rebuilds the page: keep the focus of a split input.
  const active = document.activeElement;
  const typing = active instanceof HTMLInputElement && active.dataset.split
    ? { split: active.dataset.split, caret: active.selectionStart } : null;
  clear(root);
  root.append(el('div', { className: 'page-head' }, [
    el('div', {}, [
      el('h1', { text: 'Broker' }),
      el('p', { className: 'muted', text: 'Da dove arrivano i numeri e quanto sono recenti.' }),
    ]),
  ]));
  const state = ctx.state.brokers;
  if (!state) {
    root.append(el('p', { className: 'muted', text: 'Lettura dei broker in corso…' }));
    return;
  }
  if (ctx.state.platform === 'web') root.append(cloudBar(ctx, state));
  else root.append(repoBar(ctx, state), csvBar(ctx, state));
  if (ctx.state.csvUpdate) root.append(csvPanel(ctx, state, ctx.state.csvUpdate));
  if (state.preview) root.append(previewPanel(ctx, state.preview));
  if (state.found.length > 0) {
    root.append(el('section', { className: 'found' }, [
      el('h2', { text: 'Nuovi export nella cartella dei download' }),
      el('ul', { className: 'notes' }, state.found.map((file) => el('li', {}, [
        el('span', { text: `${file.name} (${FORMATS[file.format]})` }),
        button('Vedi anteprima', () => ctx.post({ type: 'importFound', name: file.name })),
      ]))),
    ]));
  }
  root.append(el('ul', { className: 'broker-list' }, state.brokers.map((card) => brokerRow(ctx, card))));
  if (state.allocations.length > 0) root.append(ownerTable(ctx, state));
  if (state.differences.length > 0) {
    root.append(el('section', {}, [
      el('h2', { text: 'Differenze tra CSV e import' }),
      el('ul', { className: 'notes' }, state.differences.map((item) => el('li', {
        text: `${GUIDES[item.broker].label}, ${item.symbol}: nel CSV ${quantity(item.csv)}, importate ${quantity(item.imported)}.`,
      }))),
    ]));
  }
  if (focused) {
    const row = root.querySelector<HTMLElement>(`.broker-row[data-broker="${focused}"]`);
    focused = null;
    row?.focus();
    row?.scrollIntoView?.({ block: 'start' });
  }
  if (typing) {
    const input = [...root.querySelectorAll<HTMLInputElement>('input[data-split]')]
      .find((node) => node.dataset.split === typing.split);
    input?.focus({ preventScroll: true });
    if (typing.caret !== null) input?.setSelectionRange(typing.caret, typing.caret);
  }
}
