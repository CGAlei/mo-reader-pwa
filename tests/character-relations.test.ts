import { describe, expect, it } from 'vitest';
import { findCharacterMatches } from '../src/domain/character-relations';

const WORDS = ['分析', '分类', '分手', '解析', '说明', '明说', '声明', '说理', '解释', '阐释', '面子', '脸面', '儿子', '子女', '分', 'abc'];

describe('character relations', () => {
  it('finds words sharing a character with 分析', () => {
    const matches = findCharacterMatches({ word: '分析', words: WORDS, limit: 6 });
    const words = matches.map((match) => match.word);
    expect(words).toEqual(expect.arrayContaining(['分类', '分手', '解析']));
    expect(words).not.toContain('分析');
    expect(words).not.toContain('面子');
  });

  it('prioriza las palabras guardadas y los caracteres compartidos', () => {
    const matches = findCharacterMatches({ word: '说明', words: WORDS, savedWords: new Set(['声明']), limit: 4 });
    expect(matches[0].word).toBe('声明');
    expect(matches[0].saved).toBe(true);
    const multi = matches.find((match) => match.word === '明说');
    expect(multi?.shared.sort()).toEqual(['明', '说'].sort());
  });

  it('excluye la propia palabra, los no hanzi, los de un carácter y los demasiado largos', () => {
    const words = findCharacterMatches({ word: '面子', words: WORDS, limit: 10 });
    const values = words.map((match) => match.word);
    expect(values).not.toContain('面子');
    expect(values).not.toContain('分');
    expect(values).not.toContain('abc');
    expect(values).toEqual(expect.arrayContaining(['脸面', '儿子']));
  });

  it('respeta el límite y devuelve los caracteres compartidos', () => {
    const matches = findCharacterMatches({ word: '说明', words: WORDS, limit: 3 });
    expect(matches).toHaveLength(3);
    for (const match of matches) {
      expect(match.shared.length).toBeGreaterThan(0);
      for (const character of match.shared) expect(match.word).toContain(character);
    }
  });

  it('no inventa coincidencias', () => {
    expect(findCharacterMatches({ word: '解释', words: ['面子', '儿子'], limit: 4 })).toEqual([]);
  });
});
