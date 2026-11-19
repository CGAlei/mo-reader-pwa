import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SUBTITLE_COLOR,
  SUBTITLE_COLORS,
  contrastRatio,
  isLowContrast,
  normalizeSubtitleColor,
  panelColorFromTheme,
  subtitleColorHex,
} from '../src/domain/subtitle-colors';

describe('colores de subtítulos', () => {
  it('incluye blanco por defecto y el resto de la paleta', () => {
    expect(DEFAULT_SUBTITLE_COLOR).toBe('white');
    expect(SUBTITLE_COLORS.map((option) => option.id)).toEqual([
      'white', 'fuchsia', 'amber', 'mint', 'cyan', 'coral', 'lavender', 'lime', 'auto',
    ]);
    expect(subtitleColorHex('white')).toBe('#ffffff');
    expect(subtitleColorHex('auto')).toBeNull();
  });

  it('normaliza valores desconocidos al color por defecto', () => {
    expect(normalizeSubtitleColor('fuchsia')).toBe('fuchsia');
    expect(normalizeSubtitleColor('azul')).toBe('white');
    expect(normalizeSubtitleColor(undefined)).toBe('white');
    expect(normalizeSubtitleColor(42)).toBe('white');
  });

  it('calcula el fondo del panel y contrastes reales', () => {
    const panel = panelColorFromTheme('#1c201e');
    expect(panel).toBe('#1a1e1c');
    const white = contrastRatio('#ffffff', panel);
    expect(white).not.toBeNull();
    expect(white!).toBeGreaterThan(4.5);
    expect(isLowContrast(white)).toBe(false);
  });

  it('marca como bajo un contraste insuficiente', () => {
    const ratio = contrastRatio('#333333', '#2a2a2a');
    expect(ratio).not.toBeNull();
    expect(isLowContrast(ratio)).toBe(true);
  });

  it('devuelve null para colores inválidos', () => {
    expect(contrastRatio('nope', '#000000')).toBeNull();
    expect(panelColorFromTheme('xxxyyy')).toBe('#000000');
  });
});
