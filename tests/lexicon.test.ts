import { describe, expect, it } from 'vitest';
import { normalizePinyinToneless, validateLexicalEntry } from '../src/domain/lexicon';

describe('contrato léxico', () => {
  it('acepta sílabas cuyo único carácter latino lleva tono', () => {
    expect(validateLexicalEntry({ schemaVersion: 1, hanzi: '呃', pinyin: 'è', pinyinToneless: 'e', meaningsEs: ['eh'], status: 'reviewed', source: { kind: 'legacy' } }).pinyin).toBe('è');
  });

  it('normaliza pinyin para búsqueda sencilla', () => {
    expect(normalizePinyinToneless('lǜ sè')).toBe('lv se');
  });

  it('limita, deduplica y marca como provisional una ficha generada', () => {
    const result = validateLexicalEntry({
      schemaVersion: 1,
      hanzi: '肌肉',
      pinyin: 'jī ròu',
      meaningsEs: ['músculo', 'músculo', 'musculatura', 'tejido muscular'],
      source: { kind: 'llm', provider: 'openrouter', model: 'test' },
    });

    expect(result.meaningsEs).toEqual(['músculo', 'musculatura', 'tejido muscular']);
    expect(result.pinyinToneless).toBe('ji rou');
    expect(result.status).toBe('provisional');
  });

  it('rechaza una ficha sin significado español', () => {
    expect(() => validateLexicalEntry({ hanzi: '肌肉', pinyin: 'jī ròu', meaningsEs: ['肌肉'] })).toThrow();
  });
});
