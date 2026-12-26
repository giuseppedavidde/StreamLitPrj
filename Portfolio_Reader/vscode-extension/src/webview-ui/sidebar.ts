import { PROVIDER_LABELS, PROVIDER_MODELS, PROVIDER_TYPES, type ProviderType } from '../types';
import { confirmThen, el, fmtNum, clear } from './dom';
import type { Page, UiContext } from './context';

const NAV: Array<{ page: Page; label: string }> = [
  { page: 'dashboard', label: '📊 Dashboard' },
  { page: 'brokers', label: '🏦 Broker' },
  { page: 'operations', label: '➕ Operazioni' },
  { page: 'stock', label: '🔎 Analisi titolo' },
  { page: 'chat', label: '💬 Assistant AI' },
];

function field(label: string, control: HTMLElement): HTMLElement {
  return el('label', { className: 'field' }, [el('span', { text: label }), control]);
}

function passwordInput(placeholder: string): HTMLInputElement {
  return el('input', {
    className: 'control',
    attrs: { type: 'password', placeholder, autocomplete: 'off' },
  }) as HTMLInputElement;
}

// Mobile layout of the web app: the sections stay hidden until the user opens them.
let mobileExpanded = false;

function refreshButton(ctx: UiContext): HTMLButtonElement {
  const refresh = el('button', { className: 'link', text: 'Aggiorna', attrs: { type: 'button' } });
  refresh.addEventListener('click', () => ctx.post({ type: 'refreshAll' }));
  return refresh;
}

/** Web app: data source and token, instead of the CSV file and the AI settings. */
function cloudSections(root: HTMLElement, ctx: UiContext): void {
  const toggle = el('button', { className: 'btn small sidebar-toggle', text: '⚙️ Impostazioni', attrs: { type: 'button' } });
  toggle.addEventListener('click', () => {
    mobileExpanded = !mobileExpanded;
    root.classList.toggle('expanded', mobileExpanded);
  });
  root.append(toggle);
  const { cloud } = ctx.state;
  if (cloud?.tokenSet) {
    const remove = el('button', { className: 'btn small ghost', text: 'Rimuovi token', attrs: { type: 'button' } });
    remove.addEventListener('click', () => confirmThen(remove, () => ctx.post({ type: 'clearGithubToken' })));
    const published = cloud.publishedAt ? new Date(cloud.publishedAt).toLocaleString('it-IT') : 'mai';
    const auto = cloud.auto
      ? new Date(cloud.auto.checkedAt).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' }) : 'non attivo';
    root.append(el('details', { className: 'expander sidebar-expander sidebar-section', attrs: { open: 'true' } }, [
      el('summary', { text: '☁️ Dati su GitHub' }),
      el('div', { className: 'expander-body' }, [
        el('div', { className: 'kv' }, [el('span', { text: 'Repository' }), el('code', { text: cloud.repo })]),
        el('div', { className: 'kv' }, [el('span', { text: 'Pubblicati' }), el('span', { text: published })]),
        el('p', { className: 'muted', text: `Aggiornamento automatico: ${auto}` }),
        cloud.error ? el('div', { className: 'alert error', text: cloud.error }) : null,
        cloud.busy ? el('p', { className: 'muted', text: 'Lettura in corso…' }) : null,
        refreshButton(ctx),
        remove,
      ]),
    ]));
  }
  root.append(el('div', { className: 'sidebar-footer sidebar-section' }, [el('span', { text: 'Il token resta in questo browser.' })]));
}

export function renderSidebar(root: HTMLElement, ctx: UiContext): void {
  clear(root);
  const { state } = ctx;
  const web = state.platform === 'web';
  if (web) root.classList.toggle('expanded', mobileExpanded);

  root.append(
    el('div', { className: 'brand' }, [
      el('div', { className: 'brand-icon', text: '📈' }),
      el('div', {}, [
        el('div', { className: 'brand-title', text: 'Portfolio Reader' }),
        el('div', { className: 'brand-sub', text: `v${state.version}` }),
      ]),
    ]),
  );

  const nav = el('nav', { className: 'nav' });
  for (const item of NAV.filter((entry) => !web || (entry.page !== 'stock' && entry.page !== 'chat'))) {
    const button = el('button', {
      className: `nav-item ${state.page === item.page ? 'active' : ''}`,
      text: item.label,
      attrs: { type: 'button' },
    });
    button.addEventListener('click', () => {
      state.page = item.page;
      ctx.persist();
      ctx.renderAll();
    });
    nav.append(button);
  }
  root.append(nav);

  if (web) {
    cloudSections(root, ctx);
    return;
  }

  const open = el('button', { className: 'btn small', text: '📂 Apri CSV', attrs: { type: 'button' } });
  open.addEventListener('click', () => ctx.post({ type: 'openCsv' }));
  root.append(
    el('details', { className: 'expander sidebar-expander', attrs: { open: 'true' } }, [
      el('summary', { text: '📄 File CSV' }),
      el('div', { className: 'expander-body' }, [
        el('div', { className: 'kv' }, [el('span', { text: 'File' }), el('code', { text: state.portfolio.filePath ?? 'nessuno' })]),
        el('div', { className: 'kv' }, [el('span', { text: 'Righe' }), el('span', { text: fmtNum(state.portfolio.rows.length) })]),
        open,
      ]),
    ]),
  );

  // AI configuration
  const aiDetails = el('details', {
    className: 'expander sidebar-expander',
    attrs: { open: 'true' },
  });
  aiDetails.append(el('summary', { text: '🤖 AI Configuration' }));
  const aiBody = el('div', { className: 'expander-body' });

  const providerSelect = el('select', { className: 'control' });
  for (const provider of PROVIDER_TYPES) {
    const option = el('option', { text: PROVIDER_LABELS[provider] });
    option.value = provider;
    option.selected = provider === state.ai.provider;
    providerSelect.append(option);
  }

  const modelSelect = el('select', { className: 'control' });
  const fillModels = (provider: ProviderType): void => {
    clear(modelSelect);
    const models = [
      ...(provider === state.ai.provider ? state.ai.models : PROVIDER_MODELS[provider]),
    ];
    if (provider === state.ai.provider && state.ai.model && !models.includes(state.ai.model)) {
      models.unshift(state.ai.model);
    }
    for (const model of models) {
      const option = el('option', { text: model });
      option.value = model;
      modelSelect.append(option);
    }
    modelSelect.value = provider === state.ai.provider ? state.ai.model : models[0] ?? '';
  };
  fillModels(state.ai.provider);

  providerSelect.addEventListener('change', () => {
    const provider = providerSelect.value as ProviderType;
    fillModels(provider);
    const model = PROVIDER_MODELS[provider][0] ?? '';
    ctx.post({ type: 'setAiConfig', provider, model });
  });
  modelSelect.addEventListener('change', () => {
    ctx.post({
      type: 'setAiConfig',
      provider: state.ai.provider,
      model: modelSelect.value,
    });
  });

  const customModel = el('input', {
    className: 'control',
    attrs: { type: 'text', placeholder: 'Modello personalizzato (opzionale)' },
  }) as HTMLInputElement;
  const saveModel = el('button', { className: 'btn small', text: 'Salva modello', attrs: { type: 'button' } });
  saveModel.addEventListener('click', () => {
    const model = customModel.value.trim() || modelSelect.value;
    if (!model) {
      ctx.toast('warn', 'Seleziona o inserisci un modello.');
      return;
    }
    ctx.post({ type: 'setAiConfig', provider: state.ai.provider, model });
    customModel.value = '';
  });

  const keyInput = passwordInput('API key (salvata in SecretStorage)');
  const saveKey = el('button', { className: 'btn small', text: 'Salva key', attrs: { type: 'button' } });
  saveKey.addEventListener('click', () => {
    const value = keyInput.value.trim();
    if (!value) {
      ctx.toast('warn', 'Inserisci una API key.');
      return;
    }
    ctx.post({ type: 'setApiKey', provider: state.ai.provider, apiKey: value });
    keyInput.value = '';
  });
  const clearKey = el('button', { className: 'btn small ghost', text: 'Rimuovi', attrs: { type: 'button' } });
  clearKey.addEventListener('click', () => {
    ctx.post({ type: 'clearApiKey', provider: state.ai.provider });
  });

  const keyStatus = el('div', { className: `status-line ${state.ai.keySet ? 'ok' : 'warn'}` }, [
    el('span', { text: state.ai.keySet ? '✅ API key presente' : '⚠️ API key assente' }),
    state.ai.envKeyAvailable ? el('span', { className: 'muted', text: ' (fallback .env disponibile)' }) : null,
  ]);

  if (state.ai.provider === 'claudecode') {
    aiBody.append(
      field('Provider', providerSelect),
      field('Model', modelSelect),
      el('div', { className: 'inline-form' }, [customModel, saveModel]),
      el('div', { className: 'status-line ok' }, [
        el('span', { text: '✅ Abbonamento Claude tramite Claude Code CLI (nessuna API key)' }),
      ]),
    );
  } else {
    aiBody.append(
      field('Provider', providerSelect),
      field('Model', modelSelect),
      el('div', { className: 'inline-form' }, [customModel, saveModel]),
      field('API key', el('div', { className: 'inline-form' }, [keyInput, saveKey, clearKey])),
      keyStatus,
    );
  }

  if (state.ai.provider === 'opencode') {
    aiBody.append(
      el('p', {
        className: 'hint',
        text: 'OpenCode Go usa la CLI locale (modello opencode-go/*, timeout 300 s). L’agente viene ricreato a ogni cambio di provider, modello o API key.',
      }),
    );
  }

  if (state.ai.provider === 'claudecode') {
    aiBody.append(
      el('p', {
        className: 'hint',
        text: 'Claude Code usa la CLI locale (claude -p) con il tuo abbonamento Claude (login claude.ai). Nessuna API key e nessun costo a consumo: l’estensione rimuove le variabili ANTHROPIC_* e simili dall’ambiente della CLI. Strumenti, hook, MCP e CLAUDE.md sono disattivati. Modello consigliato: sonnet, perché i limiti del piano Pro sono bassi. Se la CLI non è autenticata, esegui claude auth login. Timeout 300 s.',
      }),
    );
  }

  aiDetails.append(aiBody);
  root.append(aiDetails);

  root.append(el('div', { className: 'sidebar-footer' }, [el('span', { text: 'Dati locali, nessuna CDN.' }), refreshButton(ctx)]));
}
