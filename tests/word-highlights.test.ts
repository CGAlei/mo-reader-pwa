import { describe, expect, it } from 'vitest';
import { wordHighlightClass } from '../src/domain/word-highlights';

const base = { saved: false, tutor: false, tutorAudio: false, selected: false };

describe('resaltado de palabras en el karaoke', () => {
  it('usa solo la clase base sin estados', () => {
    expect(wordHighlightClass(base)).toBe('word');
  });

  it('marca las palabras guardadas', () => {
    expect(wordHighlightClass({ ...base, saved: true })).toBe('word saved');
  });

  it('marca el tutor con su propio estado', () => {
    expect(wordHighlightClass({ ...base, saved: true, tutor: true })).toBe('word saved tutor');
  });

  it('marca el audio del tutor como un estado adicional', () => {
    expect(wordHighlightClass({ ...base, saved: true, tutor: true, tutorAudio: true })).toBe('word saved tutor tutor-audio');
  });

  it('ignora el audio si no hay tutor', () => {
    expect(wordHighlightClass({ ...base, saved: true, tutorAudio: true })).toBe('word saved');
  });

  it('conserva la selección de extracto', () => {
    expect(wordHighlightClass({ ...base, saved: true, tutor: true, tutorAudio: true, selected: true })).toBe('word saved tutor tutor-audio excerpt-selected');
  });
});
