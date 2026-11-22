import { describe, expect, it } from 'vitest';
import type { SubtitleSegment, WordTiming } from '../src/domain/models';
import {
  buildSentenceUnits,
  countWordOccurrences,
  normalizeSentenceText,
  sentenceContainsWord,
} from '../src/domain/sentence-units';

function word(text: string, start: number, end = start + 0.2): WordTiming {
  return { text, start, end };
}

function words(...items: Array<[string, number, number?]>): WordTiming[] {
  return items.map(([text, start, end]) => word(text, start, end));
}

describe('segmentación de oraciones', () => {
  it('cierra la oración en el punto final', () => {
    const units = buildSentenceUnits(words(
      ['今天', 0, 0.4],
      ['很', 0.4, 0.6],
      ['热', 0.6, 0.8],
      ['。', 0.8, 0.9],
      ['我们', 1, 1.3],
      ['去', 1.3, 1.5],
      ['吧', 1.5, 1.7],
      ['。', 1.7, 1.8],
    ));

    expect(units.map((unit) => unit.text)).toEqual(['今天很热。', '我们去吧。']);
    expect(units[0].start).toBe(0);
    expect(units[0].end).toBe(0.9);
    expect(units[1].start).toBe(1);
    expect(units[1].end).toBe(1.8);
  });

  it('no corta en comas, punto y coma ni enumeraciones', () => {
    const units = buildSentenceUnits(words(
      ['甲', 0, 0.2],
      ['，', 0.2, 0.3],
      ['乙', 0.3, 0.5],
      ['；', 0.5, 0.6],
      ['丙', 0.6, 0.8],
      ['、', 0.8, 0.9],
      ['丁', 0.9, 1.1],
      ['。', 1.1, 1.2],
    ));

    expect(units).toHaveLength(1);
    expect(units[0].text).toBe('甲，乙；丙、丁。');
    expect(units[0].words).toEqual(['甲', '乙', '丙', '丁']);
  });

  it('corta en dos puntos', () => {
    const units = buildSentenceUnits(words(
      ['他', 0, 0.2],
      ['说', 0.2, 0.4],
      ['：', 0.4, 0.5],
      ['好', 0.5, 0.7],
      ['。', 0.7, 0.8],
    ));

    expect(units.map((unit) => unit.text)).toEqual(['他说：', '好。']);
  });

  it('incluye las comillas de cierre en la oración', () => {
    const units = buildSentenceUnits(words(
      ['“', 0, 0.1],
      ['好', 0.1, 0.3],
      ['。', 0.3, 0.4],
      ['”', 0.4, 0.5],
    ));

    expect(units).toHaveLength(1);
    expect(units[0].text).toBe('“好。”');
    expect(units[0].normalizedText).toBe('"好."');
  });

  it('no corta un punto decimal', () => {
    const units = buildSentenceUnits(words(
      ['圆周率', 0, 0.4],
      ['是', 0.4, 0.5],
      ['3.', 0.5, 0.6],
      ['5', 0.6, 0.7],
      ['。', 0.7, 0.8],
    ));

    expect(units).toHaveLength(1);
    expect(units[0].text).toBe('圆周率是3.5。');
  });

  it('no corta puntos suspensivos', () => {
    const units = buildSentenceUnits(words(
      ['等', 0, 0.2],
      ['等', 0.2, 0.4],
      ['…', 0.4, 0.5],
      ['。', 0.5, 0.6],
    ));

    expect(units).toHaveLength(1);
    expect(units[0].text).toBe('等等…。');
  });

  it('corta en un salto de párrafo', () => {
    const units = buildSentenceUnits(words(
      ['第一段', 0, 0.4],
      ['\n', 0.4, 0.5],
      ['第二段', 0.6, 1],
      ['。', 1, 1.1],
    ));

    expect(units.map((unit) => unit.text)).toEqual(['第一段', '第二段。']);
  });

  it('guarda una sola oración aunque la palabra se repita', () => {
    const units = buildSentenceUnits(words(
      ['啃老', 0, 0.3],
      ['啃老', 0.3, 0.6],
      ['啃老', 0.6, 0.9],
      ['。', 0.9, 1],
    ));

    expect(units).toHaveLength(1);
    expect(countWordOccurrences(units[0], '啃老')).toBe(3);
    expect(sentenceContainsWord(units[0], '啃老')).toBe(true);
    expect(sentenceContainsWord(units[0], '老')).toBe(false);
  });

  it('usa los segmentos cuando la sesión no tiene puntuación', () => {
    const segments: SubtitleSegment[] = [
      { start: 0, end: 0.4, text: '今天', translation: 'Hoy' },
      { start: 0.4, end: 0.9, text: '很热', translation: 'hace calor' },
    ];
    const units = buildSentenceUnits(words(
      ['今天', 0, 0.4],
      ['很热', 0.4, 0.9],
    ), segments);

    expect(units.map((unit) => unit.text)).toEqual(['今天', '很热']);
    expect(units.map((unit) => unit.translation)).toEqual(['Hoy', 'hace calor']);
  });

  it('une las traducciones que caen dentro de la oración', () => {
    const segments: SubtitleSegment[] = [
      { start: 0, end: 0.35, text: '甲乙', translation: 'Uno' },
      { start: 0.35, end: 0.7, text: '丙丁。', translation: 'Dos' },
    ];
    const units = buildSentenceUnits(words(
      ['甲', 0, 0.2],
      ['乙', 0.2, 0.35],
      ['丙', 0.35, 0.5],
      ['丁', 0.5, 0.6],
      ['。', 0.6, 0.7],
    ), segments);

    expect(units).toHaveLength(1);
    expect(units[0].translation).toBe('Uno Dos');
  });

  it('deduplica oraciones con el mismo texto normalizado', () => {
    const units = buildSentenceUnits(words(
      ['你好', 0, 0.3],
      ['。', 0.3, 0.4],
      ['你好', 1, 1.3],
      ['.', 1.3, 1.4],
    ));

    expect(units).toHaveLength(1);
    expect(units[0].text).toBe('你好。');
  });
});

describe('normalización de oraciones', () => {
  it('unifica comillas, puntuación y espacios', () => {
    expect(normalizeSentenceText('  “你好。”  ')).toBe('"你好."');
    expect(normalizeSentenceText('A，B。')).toBe('a,b.');
    expect(normalizeSentenceText('甲、乙；丙：丁')).toBe('甲,乙;丙:丁');
  });

  it('considera iguales dos oraciones que solo cambian el punto', () => {
    expect(normalizeSentenceText('你好。')).toBe(normalizeSentenceText('你好.'));
  });
});

describe('apariciones y límites de audio', () => {
  it('cuenta por subcadena cuando el tokenizador partió la palabra', () => {
    const units = buildSentenceUnits(words(
      ['新', 0, 0.2],
      ['型', 0.2, 0.4],
      ['啃', 0.4, 0.6],
      ['老', 0.6, 0.8],
      ['。', 0.8, 0.9],
    ));

    expect(units[0].words).toEqual(['新', '型', '啃', '老']);
    expect(countWordOccurrences(units[0], '啃老')).toBe(1);
    expect(countWordOccurrences(units[0], '型啃')).toBe(1);
  });

  it('no inventa apariciones de un carácter que no está como token', () => {
    const units = buildSentenceUnits(words(
      ['你好', 0, 0.4],
      ['。', 0.4, 0.5],
    ));

    expect(countWordOccurrences(units[0], '你')).toBe(0);
  });

  it('añade margen antes y después de la oración', () => {
    const units = buildSentenceUnits(words(
      ['你好', 10, 10.4],
      ['。', 10.4, 10.5],
    ));

    expect(units[0].audioStart).toBeCloseTo(9.85, 5);
    expect(units[0].audioEnd).toBeCloseTo(10.8, 5);
  });

  it('recorta el margen para no invadir la oración vecina', () => {
    const units = buildSentenceUnits(words(
      ['今天', 0, 0.4],
      ['很热', 0.4, 0.8],
      ['。', 0.8, 0.9],
      ['我们', 1, 1.3],
      ['去吧', 1.3, 1.7],
      ['。', 1.7, 1.8],
    ));

    expect(units[0].audioEnd).toBeLessThanOrEqual(units[1].start);
    expect(units[1].audioStart).toBeGreaterThanOrEqual(units[0].end);
    expect(units[0].audioEnd).toBeCloseTo(0.96, 5);
    expect(units[1].audioStart).toBeCloseTo(0.94, 5);
  });

  it('parte una oración demasiado larga para no generar un audio eterno', () => {
    const longWords = Array.from({ length: 30 }, (_, index) => word(`字${index}`, index * 0.2, index * 0.2 + 0.2));
    const units = buildSentenceUnits([...longWords, word('。', 6, 6.2)], [], { maxCharacters: 12, maxDurationSeconds: 3 });

    expect(units.length).toBeGreaterThan(1);
    expect(units.every((unit) => unit.text.length <= 16)).toBe(true);
  });
});
