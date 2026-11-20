import { describe, expect, it } from 'vitest';
import {
  AUTO_SUBTITLE_FONT_SIZE,
  MAX_SUBTITLE_FONT_SIZE,
  MIN_SUBTITLE_FONT_SIZE,
  normalizeSubtitleFontSize,
  stepSubtitleFontSize,
  subtitleFontCss,
} from '../src/domain/subtitle-typography';

describe('tamaño de subtítulos', () => {
  it('normaliza valores fuera de rango y vacíos a auto', () => {
    expect(normalizeSubtitleFontSize(0)).toBe(AUTO_SUBTITLE_FONT_SIZE);
    expect(normalizeSubtitleFontSize(undefined)).toBe(AUTO_SUBTITLE_FONT_SIZE);
    expect(normalizeSubtitleFontSize('22')).toBe(AUTO_SUBTITLE_FONT_SIZE);
    expect(normalizeSubtitleFontSize(999)).toBe(MAX_SUBTITLE_FONT_SIZE);
    expect(normalizeSubtitleFontSize(2)).toBe(MIN_SUBTITLE_FONT_SIZE);
    expect(normalizeSubtitleFontSize(22.6)).toBe(23);
  });

  it('sube y baja respetando el rango', () => {
    expect(stepSubtitleFontSize(22, 2)).toBe(24);
    expect(stepSubtitleFontSize(22, -2)).toBe(20);
    expect(stepSubtitleFontSize(MAX_SUBTITLE_FONT_SIZE, 2)).toBe(MAX_SUBTITLE_FONT_SIZE);
    expect(stepSubtitleFontSize(MIN_SUBTITLE_FONT_SIZE, -2)).toBe(MIN_SUBTITLE_FONT_SIZE);
  });

  it('parte del tamaño medido cuando está en auto', () => {
    expect(stepSubtitleFontSize(AUTO_SUBTITLE_FONT_SIZE, 2, 18)).toBe(20);
    expect(stepSubtitleFontSize(AUTO_SUBTITLE_FONT_SIZE, -2, 18)).toBe(16);
  });

  it('genera la variable CSS solo en modo explícito', () => {
    expect(subtitleFontCss(AUTO_SUBTITLE_FONT_SIZE)).toBeNull();
    expect(subtitleFontCss(26)).toBe('26px');
    expect(subtitleFontCss(500)).toBe('34px');
  });
});
