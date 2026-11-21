import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { deleteSessionTranslation, loadSessionTranslation, saveSessionTranslation } from '../src/services/session-translations-storage';
import type { SessionTranslationResult } from '../src/services/session-translation';

const translation: SessionTranslationResult = {
  language: 'es',
  model: 'deepseek/deepseek-v4.1-flash',
  segments: [
    { start: 0, end: 2.5, text: '我们学习中文。', translation: 'Estudiamos chino.' },
    { start: 2.5, end: 5, text: '很有意思。', translation: 'Es muy interesante.' },
  ],
};

describe('traducción guardada en el dispositivo', () => {
  it('guarda, recupera y elimina una traducción por sesión', async () => {
    await saveSessionTranslation('sesion-uno', translation);
    const loaded = await loadSessionTranslation('sesion-uno');
    expect(loaded?.segments).toHaveLength(2);
    expect(loaded?.segments[1].translation).toBe('Es muy interesante.');

    await deleteSessionTranslation('sesion-uno');
    expect(await loadSessionTranslation('sesion-uno')).toBeNull();
  });

  it('devuelve null para una sesión sin traducción', async () => {
    expect(await loadSessionTranslation('sesion-inexistente')).toBeNull();
  });

  it('rechaza identificadores vacíos al guardar', async () => {
    await expect(saveSessionTranslation('   ', translation)).rejects.toThrow();
  });
});

describe('guardia de integridad al guardar', () => {
  it('acepta términos chinos acompañados de español y rechaza líneas sin traducir', async () => {
    const withTerm: SessionTranslationResult = {
      language: 'es',
      model: 'deepseek/deepseek-v4.1-flash',
      segments: [{ start: 0, end: 2, text: '新型啃老', translation: 'El nuevo "nuevo啃老" sigue creciendo.' }],
    };
    await saveSessionTranslation('sesion-termino', withTerm);
    expect((await loadSessionTranslation('sesion-termino'))?.segments[0].translation).toContain('nuevo啃老');

    const untranslated: SessionTranslationResult = {
      language: 'es',
      model: 'deepseek/deepseek-v4.1-flash',
      segments: [{ start: 0, end: 2, text: '新型啃老', translation: '新型啃老' }],
    };
    await expect(saveSessionTranslation('sesion-sucia', untranslated)).rejects.toThrow(/no válidas/);
    expect(await loadSessionTranslation('sesion-sucia')).toBeNull();
  });
});
