import { describe, expect, it } from 'vitest';
import { buildBlockForWord, buildTranscriptBlocks } from '../src/domain/transcript-blocks';

describe('bloques del transcript', () => {
  it('corta al final de una oración', () => {
    const words = ['你', '好', '。', '世', '界', '。', '再', '见'].map((text) => ({ text }));
    expect(buildTranscriptBlocks(words)).toEqual([
      { start: 0, end: 3 },
      { start: 3, end: 6 },
      { start: 6, end: 8 },
    ]);
  });

  it('corta al alcanzar el máximo de palabras', () => {
    const words = Array.from({ length: 7 }, (_, index) => ({ text: String(index) }));
    expect(buildTranscriptBlocks(words, 3)).toEqual([
      { start: 0, end: 3 },
      { start: 3, end: 6 },
      { start: 6, end: 7 },
    ]);
  });

  it('incluye el bloque final incompleto', () => {
    expect(buildTranscriptBlocks([{ text: '一' }, { text: '二' }], 5)).toEqual([{ start: 0, end: 2 }]);
  });

  it('devuelve una lista vacía sin palabras', () => {
    expect(buildTranscriptBlocks([])).toEqual([]);
  });

  it('asigna un bloque a cada palabra', () => {
    const blocks = [{ start: 0, end: 3 }, { start: 3, end: 6 }];
    expect([...buildBlockForWord(blocks, 6)]).toEqual([0, 0, 0, 1, 1, 1]);
    expect([...buildBlockForWord(blocks, 4)]).toEqual([0, 0, 0, 1]);
  });
});
