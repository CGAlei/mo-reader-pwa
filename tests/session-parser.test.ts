import { describe, expect, it } from 'vitest';
import { buildTimedSubtitleSegments, mergeTranslations, parseSessionJson } from '../src/domain/session-parser';
import { diagnoseJieba, segmentChineseWordTimingsWithJieba } from '../src/domain/chinese-segmentation';

describe('parseSessionJson', () => {
  it('normaliza word_segments y segmentos', () => {
    const result = parseSessionJson({
      word_segments: [
        { word: '欢迎', start: 0, end: 0.24 },
        { word: '来到', start: 0.24, end: 0.56 },
      ],
      segments: [{ text: '欢迎来到。', start: 0, end: 1 }],
    });

    expect(result.words).toEqual([
      { text: '欢迎', start: 0, end: 0.24 },
      { text: '来到', start: 0.24, end: 0.56 },
    ]);
    expect(result.segments[0].text).toBe('欢迎来到。');
    expect(result.warnings).toEqual([]);
  });

  it('recupera sesiones ElevenLabs guardadas con text en word_segments', () => {
    const result = parseSessionJson({
      word_segments: [{ text: '发现', start: 0.12, end: 0.56 }],
      segments: [{ text: '发现。', start: 0.12, end: 0.8 }],
    });

    expect(result.words).toEqual([{ text: '发现', start: 0.12, end: 0.56 }]);
    expect(result.warnings).toEqual([]);
  });

  it('reagrupa con Jieba una sesión ElevenLabs y conserva la puntuación', async () => {
    const text = '不知道你有没有发现，我们从小被灌输这种想法。';
    const parsed = parseSessionJson({
      word_segments: [...text].map((character, index) => ({ text: character, start: index * 0.1, end: (index + 1) * 0.1 })),
      segments: [{ text, start: 0, end: text.length * 0.1 }],
    });
    const words = await segmentChineseWordTimingsWithJieba(parsed.words);

    expect(words.length).toBeLessThan([...text].length);
    expect(words.map((word) => word.text)).toContain('发现');
    expect(words.map((word) => word.text)).toContain('我们');
    expect(words.map((word) => word.text)).toContain('，');
    expect(words.map((word) => word.text)).toContain('。');
    expect(words.map((word) => word.text).join('')).toBe(text);
  });

  it('diagnostica la carga real de Jieba con palabras compuestas', async () => {
    const diagnostic = await diagnoseJieba();

    expect(diagnostic.available).toBe(true);
    expect(diagnostic.tokens).toContain('发现');
    expect(diagnostic.tokens).toContain('我们');
  });

  it('soporta arrays heredados con timestamp en milisegundos', () => {
    const result = parseSessionJson([
      { word: '你好', timestamp: 500 },
      { word: '世界', timestamp: 1100 },
    ]);

    expect(result.words[0]).toEqual({ text: '你好', start: 0.5, end: 1.1 });
    expect(result.words[1].text).toBe('世界');
    expect(result.words[1].start).toBeCloseTo(1.1);
    expect(result.words[1].end).toBeCloseTo(1.9);
  });

  it('ordena silenciosamente las palabras por tiempo', () => {
    const result = parseSessionJson({
      word_segments: [
        { word: '后来', start: 1.2, end: 1.8 },
        { word: '首先', start: 0.1, end: 0.7 },
      ],
      segments: [{ text: '首先后来。', start: 0, end: 2 }],
    });

    expect(result.words.map((word) => word.text)).toEqual(['首先', '后来']);
    expect(result.warnings).toEqual([]);
  });

  it('fusiona traducciones por tiempo y usa el índice como respaldo', () => {
    const segments = [
      { text: '第一句', start: 0.08, end: 4.48 },
      { text: '第二句', start: 4.48, end: 10.48 },
    ];
    const result = mergeTranslations(segments, {
      segments: [
        { start: 0.1, end: 4.48, translation: 'Primera frase' },
        { start: 4.8, end: 10.48, translation: 'Segunda frase' },
      ],
    });

    expect(result.map((segment) => segment.translation)).toEqual(['Primera frase', 'Segunda frase']);
  });

  it('construye cláusulas temporizadas como el traductor del plugin', () => {
    const result = buildTimedSubtitleSegments([
      { text: '这是', start: 0, end: 1 }, { text: '第一句', start: 1, end: 2 }, { text: '。', start: 2, end: 2.1 },
      { text: '这是', start: 2.1, end: 3 }, { text: '第二句', start: 3, end: 4 }, { text: '。', start: 4, end: 4.1 },
    ]);
    expect(result).toEqual([
      { text: '这是第一句。', start: 0, end: 2.1 },
      { text: '这是第二句。', start: 2.1, end: 4.1 },
    ]);
  });

  it('no deja un segmento formado solo por puntuación al alcanzar el límite de longitud', () => {
    const longText = '甲'.repeat(40);
    const result = buildTimedSubtitleSegments([
      { text: longText, start: 0, end: 1 },
      { text: '。', start: 1, end: 1.1 },
      { text: '乙', start: 1.1, end: 1.3 },
      { text: '。', start: 1.3, end: 1.4 },
    ]);

    expect(result.map((segment) => segment.text)).toEqual([`${longText}。`, '乙。']);
    expect(result.some((segment) => !/[\p{Script=Han}\p{Letter}\p{Number}]/u.test(segment.text))).toBe(false);
  });

  it('descarta puntuación inicial que no tiene frase a la que unirse', () => {
    const result = buildTimedSubtitleSegments([
      { text: '。', start: 0, end: 0.1 },
      { text: '你好', start: 0.1, end: 0.5 },
      { text: '。', start: 0.5, end: 0.6 },
    ]);

    expect(result).toEqual([{ text: '你好。', start: 0.1, end: 0.6 }]);
  });

  it('usa segmentos más finos del archivo de traducción', () => {
    const result = mergeTranslations([{ text: 'texto completo', start: 0, end: 8 }], { segments: [
      { text: '第一句。', start: 0, end: 4, translation: 'Primera frase.' },
      { text: '第二句。', start: 4, end: 8, translation: 'Segunda frase.' },
    ] });
    expect(result.map((segment) => segment.translation)).toEqual(['Primera frase.', 'Segunda frase.']);
  });
});
