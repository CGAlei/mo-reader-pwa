import { describe, expect, it } from 'vitest';
import { parseDictionaryJson, parseDictionaryText } from '../src/domain/dictionary-parser';

describe('parseDictionaryJson', () => {
  it('indexa las palabras de maindata por hanzi', () => {
    const result = parseDictionaryJson({
      words: [{ hanzi: '欢迎', pinyin: 'huānyíng', meaning: 'dar la bienvenida', hoverCount: 3 }],
    });

    expect(result.get('欢迎')).toEqual({
      hanzi: '欢迎',
      pinyin: 'huānyíng',
      meaning: 'dar la bienvenida',
      hoverCount: 3,
      lexicalStatus: 'reviewed',
      lexicalSource: { kind: 'legacy' },
    });
  });

  it('acepta el contrato léxico v1 en JSONL', () => {
    const result = parseDictionaryText(JSON.stringify({
      schemaVersion: 1,
      hanzi: '肌肉',
      pinyin: 'jī ròu',
      pinyinToneless: 'ji rou',
      meaningsEs: ['músculo', 'musculatura'],
      status: 'provisional',
      source: { kind: 'llm', provider: 'openrouter', model: 'qwen/qwen3-8b' },
    }));

    expect(result.get('肌肉')).toMatchObject({
      hanzi: '肌肉',
      pinyin: 'jī ròu',
      meaning: 'músculo / musculatura',
      lexicalStatus: 'provisional',
    });
  });
});
