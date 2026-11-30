import { describe, expect, it } from 'vitest';
import { buildWordTones, toneClassName, toneNumberFromPinyinSyllable } from '../src/domain/tone-annotations';

describe('tonos del karaoke', () => {
  it('extrae un tono por carácter', () => {
    expect(buildWordTones('其实')).toEqual([2, 2]);
    expect(buildWordTones('真正')).toEqual([1, 4]);
    expect(buildWordTones('银行')).toEqual([2, 2]);
    expect(buildWordTones('长大')).toEqual([3, 4]);
  });

  it('marca el tono neutro como 0', () => {
    expect(buildWordTones('我们')).toEqual([3, 0]);
    expect(buildWordTones('的')).toEqual([0]);
  });

  it('no aplica sandhi de tonos', () => {
    expect(buildWordTones('你好')).toEqual([3, 3]);
    expect(buildWordTones('一个')).toEqual([1, 4]);
  });

  it('deja sin anotación la puntuación y el texto no chino', () => {
    expect(buildWordTones('，')).toBeNull();
    expect(buildWordTones('2024年')).toEqual([null, null, null, null, 2]);
    expect(buildWordTones('AI时代')).toEqual([null, null, 2, 4]);
  });

  it('usa el pinyin revisado como override', () => {
    expect(buildWordTones('北京', 'bèi jīng')).toEqual([4, 1]);
    expect(buildWordTones('我们', 'wǒ men')).toEqual([3, 0]);
  });

  it('descarta el override si no encaja sílaba a sílaba', () => {
    expect(buildWordTones('北京', 'běi')).toEqual([3, 1]);
  });

  it('reconoce caracteres tradicionales', () => {
    expect(buildWordTones('漢語')).toEqual([4, 3]);
  });

  it('interpreta diacríticos y sufijos numéricos', () => {
    expect(toneNumberFromPinyinSyllable('mā')).toBe(1);
    expect(toneNumberFromPinyinSyllable('má')).toBe(2);
    expect(toneNumberFromPinyinSyllable('mǎ')).toBe(3);
    expect(toneNumberFromPinyinSyllable('mà')).toBe(4);
    expect(toneNumberFromPinyinSyllable('ma')).toBe(0);
    expect(toneNumberFromPinyinSyllable('ma5')).toBe(0);
    expect(toneNumberFromPinyinSyllable('lv4')).toBe(4);
  });

  it('asigna la clase visual de cada tono', () => {
    expect(toneClassName(1)).toBe('tone-1');
    expect(toneClassName(2)).toBe('tone-2');
    expect(toneClassName(3)).toBe('tone-3');
    expect(toneClassName(4)).toBe('tone-4');
    expect(toneClassName(0)).toBe('tone-empty');
    expect(toneClassName(null)).toBeNull();
  });
});
