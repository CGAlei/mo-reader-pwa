export const MIN_SUBTITLE_FONT_SIZE = 14;
export const MAX_SUBTITLE_FONT_SIZE = 34;
export const DEFAULT_SUBTITLE_FONT_SIZE = 22;
/** 0 significa "auto": el tamaño sigue al ancho de la ventana como antes. */
export const AUTO_SUBTITLE_FONT_SIZE = 0;

export function normalizeSubtitleFontSize(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return AUTO_SUBTITLE_FONT_SIZE;
  const rounded = Math.round(value);
  if (rounded <= 0) return AUTO_SUBTITLE_FONT_SIZE;
  return clampSubtitleFontSize(rounded);
}

export function clampSubtitleFontSize(value: number): number {
  return Math.min(MAX_SUBTITLE_FONT_SIZE, Math.max(MIN_SUBTITLE_FONT_SIZE, Math.round(value)));
}

/** Siguiente tamaño al pulsar A−/A+ (paso de 2 px, sin salir del rango). */
export function stepSubtitleFontSize(current: number, delta: number, fallback = DEFAULT_SUBTITLE_FONT_SIZE): number {
  const base = current > 0 ? current : clampSubtitleFontSize(fallback);
  return clampSubtitleFontSize(base + delta);
}

export function subtitleFontCss(value: number): string | null {
  return value > 0 ? `${clampSubtitleFontSize(value)}px` : null;
}
