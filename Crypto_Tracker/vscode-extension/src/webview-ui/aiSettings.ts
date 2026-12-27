/** Provider, model and API key. The key goes to SecretStorage and never comes back. */
import { PROVIDER_LABELS, PROVIDER_MODELS, PROVIDER_TYPES, type AppState, type ProviderType, type WebviewMessage } from '../types';
import { clear, el } from './dom';

/** The labels of the reused list start with an emoji. */
const label = (type: ProviderType): string => PROVIDER_LABELS[type].replace(/^[^A-Za-z]+/, '');

export function createAiSettings(post: (message: WebviewMessage) => void): { root: HTMLElement; render(state: AppState): void } {
  const provider = el('select', { attrs: { name: 'provider' } },
    PROVIDER_TYPES.map((type) => el('option', { text: label(type), attrs: { value: type } })));
  const models = el('datalist', { attrs: { id: 'models' } });
  const model = el('input', { attrs: { name: 'model', list: 'models', autocomplete: 'off' } });
  const key = el('input', { attrs: { name: 'apiKey', type: 'password', autocomplete: 'off' } });
  const status = el('p', { className: 'muted' });
  let current = '';
  let saved: AppState['ai'] | null = null;
  const button = (text: string, onClick: () => void): HTMLButtonElement => {
    const node = el('button', { text, attrs: { type: 'button' } });
    node.addEventListener('click', onClick);
    return node;
  };
  const selected = (): ProviderType => provider.value as ProviderType;
  // The suggestions and the model always belong to the provider in the select, not to the saved one.
  const suggest = (): void => {
    const names = saved?.provider === selected() ? saved.models : PROVIDER_MODELS[selected()];
    clear(models);
    models.append(...names.map((name) => el('option', { attrs: { value: name } })));
  };
  provider.addEventListener('change', () => {
    model.value = saved?.provider === selected() ? saved.model : PROVIDER_MODELS[selected()][0] ?? '';
    suggest();
  });
  const root = el('details', { className: 'ai-settings' }, [
    el('summary', { text: 'Impostazioni AI' }),
    el('div', { className: 'settings' }, [
      el('label', { className: 'field' }, ['Provider', provider]),
      el('label', { className: 'field' }, ['Modello', model]),
      models,
      button('Applica', () => post({ type: 'setAiConfig', provider: selected(), model: model.value.trim() })),
    ]),
    el('div', { className: 'settings' }, [
      el('label', { className: 'field' }, ['Chiave API', key]),
      button('Salva chiave', () => {
        post({ type: 'setApiKey', provider: selected(), apiKey: key.value });
        key.value = '';
      }),
      button('Rimuovi chiave', () => post({ type: 'clearApiKey', provider: selected() })),
    ]),
    status,
  ]);
  return {
    root,
    render(state) {
      const { ai } = state;
      saved = ai;
      const next = `${ai.provider}|${ai.model}`;
      if (next !== current) {
        current = next;
        provider.value = ai.provider;
        model.value = ai.model;
      }
      suggest();
      const keyText = ai.keySet ? 'chiave presente' : ai.provider === 'claudecode' ? 'nessuna chiave necessaria' : 'chiave assente';
      status.textContent = `${label(ai.provider)}, modello ${ai.model}: ${keyText}.`;
    },
  };
}
