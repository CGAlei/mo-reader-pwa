import { describe, expect, it } from 'vitest';
import {
  buildTutorCycle,
  cleanComparisonWords,
  parseTutorExplanation,
  tutorExplanationKey,
  validateTutorExplanation,
  type TutorExplanationRecord,
} from '../src/domain/tutor';
import { buildTutorPrompt } from '../src/services/tutor-ai';

describe('tutor domain', () => {
  it('limpia y deduplica palabras de comparación', () => {
    const cleaned = cleanComparisonWords(['  表现 ', '展示', '呈现', '表现', ''], '呈现');
    expect(cleaned).toEqual(['展示', '表现']);
  });

  it('calcula la clave de explicación con orden determinista', () => {
    const key1 = tutorExplanationKey('呈现', ['展示', '表现']);
    const key2 = tutorExplanationKey('呈现', ['表现', '展示']);
    expect(key1).toBe('呈现\u0000展示,表现');
    expect(key2).toBe('呈现\u0000展示,表现');
  });

  it('incluye la pregunta del usuario en la clave y no sobrescribe variantes', () => {
    const plain = tutorExplanationKey('呈现', ['展示']);
    const withQuery = tutorExplanationKey('呈现', ['展示'], '¿Se usa en textos formales?');
    const sameQuery = tutorExplanationKey('呈现', ['展示'], '  ¿Se usa en textos   formales? ');
    expect(withQuery).toBe(sameQuery);
    expect(withQuery).not.toBe(plain);
    expect(tutorExplanationKey('呈现', ['展示'], '   ')).toBe(plain);
  });

  it('valida un registro de explicación del tutor correcto', () => {
    const record: TutorExplanationRecord = {
      version: 1,
      id: '呈现\u0000展示',
      targetWord: '呈现',
      targetPinyin: 'chéngxiàn',
      comparisonWords: ['展示'],
      explanationZh: '“呈现”常用于客观显现某种状态或趋势，具有自然展现的画面感，与“展示”的主动摆出有所不同。',
      huamianZh: '事物本身状态如画卷般缓缓显现',
      distinctionsEs: 'Presentar un estado de forma natural vs mostrar activamente.',
      generatedAt: '2026-11-02T00:00:00.000Z',
      hasAudio: false,
    };
    expect(validateTutorExplanation(record)).toBe(true);
  });

  it('rechaza registros incompletos o mal estructurados', () => {
    expect(validateTutorExplanation(null)).toBe(false);
    expect(validateTutorExplanation({ version: 1, id: 'a' })).toBe(false);
    expect(validateTutorExplanation({ version: 1, id: 'a', targetWord: 'a', explanationZh: '', huamianZh: 'b', comparisonWords: [] })).toBe(false);
  });

  it('parsea correctamente la salida estructurada de OpenRouter', () => {
    const raw = {
      explanationZh: '讲解：我们来看“呈现”。这个词的重心在于事物由于内在发展，而把某种面貌、状态自然地显露在你眼前。它带有一种客观、沉稳的画面感，比如数据呈现出增长趋势，或者眼前呈现出一派繁荣景象。',
      huamianZh: '画卷展开，景象自然浮现于眼前',
      distinctionsEs: 'Diferencia sutil en la naturalidad del despliegue frente a la acción voluntaria.',
    };
    const parsed = parseTutorExplanation(raw, {
      targetWord: '呈现',
      targetPinyin: 'chéngxiàn',
      comparisonWords: ['展示'],
      model: 'qwen/qwen3.8-flash',
    });
    expect(parsed.targetWord).toBe('呈现');
    expect(parsed.comparisonWords).toEqual(['展示']);
    expect(parsed.huamianZh).toBe('画卷展开，景象自然浮现于眼前');
    expect(parsed.distinctionsEs).toContain('Diferencia sutil');
  });

  it('construye ciclos aleatorios de escucha sin repetir la última clave consecutivamente', () => {
    const keys = ['key1', 'key2', 'key3', 'key4'];
    const cycle = buildTutorCycle(keys, 'key1', () => 0.5);
    expect(cycle).toHaveLength(4);
    expect(cycle[0]).not.toBe('key1');
  });

  it('acepta explicaciones largas del nuevo formato enriquecido', () => {
    const longExplanation = '逆天'.repeat(500);
    const parsed = parseTutorExplanation({ explanationZh: longExplanation, huamianZh: '老天都想不到的画面', distinctionsEs: 'Diferencia clave.' }, { targetWord: '逆天', model: 'test/model' });
    expect(parsed.explanationZh.length).toBeGreaterThan(240);
  });

  it('el prompt del tutor menciona la estructura pedida y cada palabra de comparación', () => {
    const prompt = buildTutorPrompt('逆天', 'nìtiān', ['颠覆', '离谱']);
    expect(prompt).toContain('颠覆');
    expect(prompt).toContain('离谱');
    expect(prompt).toContain('画面');
    expect(prompt).toContain('什么时候别用');
  });
});
