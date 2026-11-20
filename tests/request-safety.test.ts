import { afterEach, describe, expect, it, vi } from 'vitest';
import { timedFetch } from '../src/services/request-safety';

describe('timedFetch', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('devuelve la respuesta cuando llega a tiempo', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('ok', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const response = await timedFetch('https://example.test/', { method: 'POST' }, { timeoutMs: 1_000 });
    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('cancela y explica cuando el proveedor no responde', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn((_url: unknown, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    }));
    vi.stubGlobal('fetch', fetchMock);
    const promise = timedFetch('https://example.test/', {}, { timeoutMs: 500, timeoutMessage: 'OpenRouter no respondió' });
    const expectation = expect(promise).rejects.toThrow('OpenRouter no respondió');
    await vi.advanceTimersByTimeAsync(600);
    await expectation;
  });

  it('respeta la cancelación externa sin marcar timeout', async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn((_url: unknown, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    }));
    vi.stubGlobal('fetch', fetchMock);
    const promise = timedFetch('https://example.test/', {}, { signal: controller.signal, timeoutMs: 5_000 });
    controller.abort();
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
  });
});
