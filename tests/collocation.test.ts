import { describe, expect, it } from 'vitest';
import { buildCollocationCycle, collocationAudioSignature, collocationKey, collocationSetKey, parseCollocationSet } from '../src/domain/collocation';
import { DEFAULT_AI_SETTINGS } from '../src/domain/enrichment';
import { normalizeCollocationListeningSettings } from '../src/services/collocation-listening';

const usage = { prompt_tokens: 120, completion_tokens: 80, cost: 0.001 };

function item(text: string, category = 'communication') {
  return { text, pinyin: 'pīnyīn', translation: 'traducción', category };
}

describe('modelo de combinaciones (搭配)', () => {
  it('genera claves deterministas por palabra y combinación', () => {
    expect(collocationSetKey(' 犀利 ')).toBe('犀利');
    expect(collocationKey('犀利', '言辞犀利')).toBe('犀利\u0000言辞犀利');
  });

  it('valida un conjunto natural de tres combinaciones', () => {
    const set = parseCollocationSet({ items: [item('言辞犀利'), item('目光犀利', 'perception'), item('分析犀利', 'work')] }, { word: '犀利', model: 'test/model', usage });
    expect(set.items).toHaveLength(3);
    expect(set.items[0].id).toBe(collocationKey('犀利', '言辞犀利'));
    expect(set.items[1].category).toBe('perception');
    expect(set.generation.costUsd).toBe(0.001);
  });

  it('descarta combinaciones sin la palabra, demasiado largas o duplicadas', () => {
    const set = parseCollocationSet({
      items: [
        item('言辞犀利'),
        item('目光犀利'),
        item('这一句话完全没有目标词'),
        item('言辞犀利'),
      ],
    }, { word: '犀利', model: 'test/model' });
    expect(set.items.map((entry) => entry.text)).toEqual(['言辞犀利', '目光犀利']);
  });

  it('exige al menos dos combinaciones válidas', () => {
    expect(() => parseCollocationSet({ items: [item('言辞犀利'), item('sin palabra')] }, { word: '犀利', model: 'test/model' })).toThrow(/suficientes/);
    expect(() => parseCollocationSet({ items: [] }, { word: '犀利', model: 'test/model' })).toThrow();
  });

  it('la firma de audio cambia con la voz configurada', () => {
    const base = collocationAudioSignature({ text: '言辞犀利' }, DEFAULT_AI_SETTINGS);
    const changed = collocationAudioSignature({ text: '言辞犀利' }, { ...DEFAULT_AI_SETTINGS, azureVoice: 'zh-CN-YunxiNeural' });
    expect(base).not.toBe(changed);
  });

  it('baraja sin repetir el último elemento al iniciar un ciclo nuevo', () => {
    const keys = ['a', 'b', 'c'];
    const cycle = buildCollocationCycle(keys, 'b', () => 0);
    expect([...cycle].sort()).toEqual([...keys].sort());
    expect(cycle[0]).not.toBe('b');
    expect(new Set(cycle).size).toBe(3);
  });

  it('es una permutación completa de las claves', () => {
    const keys = ['x', 'y', 'z', 'w'];
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const cycle = buildCollocationCycle(keys, null);
      expect([...cycle].sort()).toEqual([...keys].sort());
    }
  });

  it('normaliza las opciones de la escucha de combinaciones', () => {
    expect(normalizeCollocationListeningSettings(null)).toEqual({ version: 1, sessionSize: 20, timerMinutes: 20, order: 'random' });
    expect(normalizeCollocationListeningSettings({ sessionSize: 35, timerMinutes: 45, order: 'favorites' })).toEqual({ version: 1, sessionSize: 35, timerMinutes: 45, order: 'favorites' });
    const invalid = normalizeCollocationListeningSettings({ sessionSize: 7 as never, timerMinutes: 5 as never, order: 'otro' as never });
    expect(invalid.sessionSize).toBe(20);
    expect(invalid.timerMinutes).toBe(20);
    expect(invalid.order).toBe('random');
  });
});