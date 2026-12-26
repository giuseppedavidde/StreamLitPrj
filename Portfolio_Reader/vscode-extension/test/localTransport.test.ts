import { describe, expect, it, vi } from 'vitest';
import type { HostMessage, WebviewMessage } from '../src/types';
import { createLocalTransport, type HostLike } from '../src/web/localTransport';

function setup() {
  let post: (message: HostMessage) => void = () => undefined;
  const handled: WebviewMessage[] = [];
  const host: HostLike = {
    attach: (fn) => {
      post = fn;
    },
    handleMessage: async (message) => {
      handled.push(message);
    },
  };
  const store = new Map<string, string>();
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
  };
  return { host, handled, storage, store, send: (message: HostMessage) => post(message) };
}

describe('createLocalTransport', () => {
  it('calls the host asynchronously', async () => {
    const { host, handled, storage } = setup();
    const transport = createLocalTransport(host, storage);
    transport.post({ type: 'ready' });
    expect(handled).toHaveLength(0);
    await Promise.resolve();
    expect(handled).toHaveLength(1);
  });

  it('delivers host messages to every handler', async () => {
    const { host, storage, send } = setup();
    const transport = createLocalTransport(host, storage);
    const first = vi.fn();
    const second = vi.fn();
    transport.onMessage(first);
    transport.onMessage(second);
    send({ type: 'toast', level: 'info', message: 'x' });
    await Promise.resolve();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('round-trips the state and survives invalid JSON', () => {
    const { host, storage, store } = setup();
    const transport = createLocalTransport(host, storage);
    transport.setState({ page: 'brokers' });
    expect(transport.getState()).toEqual({ page: 'brokers' });
    store.set('portfolioReader.uiState', '{bad');
    expect(transport.getState()).toBeUndefined();
  });
});
