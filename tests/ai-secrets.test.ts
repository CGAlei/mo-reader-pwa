import 'fake-indexeddb/auto';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_AI_SECRETS } from '../src/domain/enrichment';
import { clearAiSecrets, loadAiSecrets, loadAiSecretsSavedAt, mergeAiSecrets, saveAiSecrets } from '../src/services/ai-settings';
import { clearAiSecretsDraft, loadAiSecretsDraft, saveAiSecretsDraft } from '../src/services/ai-secrets-draft';

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
    clear: () => values.clear(),
    key: (index: number) => [...values.keys()][index] ?? null,
    get length() { return values.size; },
  };
}

beforeAll(() => {
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('sessionStorage', memoryStorage());
});

beforeEach(async () => {
  await clearAiSecrets();
  clearAiSecretsDraft();
});

describe('credenciales de IA', () => {
  it('fusiona sin borrar con campos vacíos y conserva la fecha de guardado', async () => {
    await saveAiSecrets({ openRouterApiKey: 'or-vieja', azureSpeechApiKey: 'az-vieja', elevenLabsApiKey: 'el-vieja' }, 'device');
    const merged = await mergeAiSecrets({ openRouterApiKey: '', azureSpeechApiKey: 'az-nueva', elevenLabsApiKey: '  ' }, 'device');
    expect(merged).toEqual({ openRouterApiKey: 'or-vieja', azureSpeechApiKey: 'az-nueva', elevenLabsApiKey: 'el-vieja' });
    expect(await loadAiSecrets('device')).toEqual(merged);
    expect(await loadAiSecretsSavedAt()).not.toBeNull();
  });

  it('borra las credenciales y su fecha de guardado', async () => {
    await saveAiSecrets({ openRouterApiKey: 'or', azureSpeechApiKey: 'az', elevenLabsApiKey: 'el' }, 'device');
    await clearAiSecrets();
    expect(await loadAiSecrets('device')).toEqual(EMPTY_AI_SECRETS);
    expect(await loadAiSecretsSavedAt()).toBeNull();
  });

  it('en modo sesión no escribe ni deja fecha', async () => {
    await saveAiSecrets({ openRouterApiKey: 'or', azureSpeechApiKey: '', elevenLabsApiKey: '' }, 'session');
    expect(await loadAiSecretsSavedAt()).toBeNull();
    expect(await loadAiSecrets('device')).toEqual(EMPTY_AI_SECRETS);
  });
});

describe('borrador de credenciales', () => {
  it('guarda solo campos con contenido y se puede limpiar', () => {
    saveAiSecretsDraft({ openRouterApiKey: 'or-borrador', azureSpeechApiKey: '', elevenLabsApiKey: '' });
    expect(loadAiSecretsDraft()).toEqual({ openRouterApiKey: 'or-borrador', azureSpeechApiKey: '', elevenLabsApiKey: '' });
    clearAiSecretsDraft();
    expect(loadAiSecretsDraft()).toBeNull();
  });

  it('descarta un borrador sin claves', () => {
    saveAiSecretsDraft({ openRouterApiKey: '', azureSpeechApiKey: '', elevenLabsApiKey: '' });
    expect(loadAiSecretsDraft()).toBeNull();
  });
});
