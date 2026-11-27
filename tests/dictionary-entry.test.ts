import { describe, expect, it } from 'vitest';
import { hasLexicalEntry } from '../src/domain/dictionary-entry';

describe('hasLexicalEntry', () => {
  it('requires pinyin and at least one meaning', () => {
    expect(hasLexicalEntry({ pinyin: 'bào diē', meaning: 'caída' })).toBe(true);
    expect(hasLexicalEntry({ pinyin: '', meaning: 'caída' })).toBe(false);
    expect(hasLexicalEntry({ pinyin: 'bào diē', meaning: '   ' })).toBe(false);
    expect(hasLexicalEntry({ pinyin: '   ', meaning: 'caída' })).toBe(false);
  });

  it('ignores meanings made only of separators', () => {
    expect(hasLexicalEntry({ pinyin: 'bào diē', meaning: ' / ; ' })).toBe(false);
  });
});
