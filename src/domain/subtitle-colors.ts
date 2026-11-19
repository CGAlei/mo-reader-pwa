export interface SubtitleColorOption {
  id: string;
  label: string;
  /** Color fijo; null cuando depende del tema (auto). */
  hex: string | null;
}

export const DEFAULT_SUBTITLE_COLOR = 'white';

export const SUBTITLE_COLORS: readonly SubtitleColorOption[] = [
  { id: 'white', label: 'Blanco', hex: '#ffffff' },
  { id: 'fuchsia', label: 'Fucsia', hex: '#e879f9' },
  { id: 'amber', label: 'Ámbar', hex: '#fbbf24' },
  { id: 'mint', label: 'Menta', hex: '#6ee7b7' },
  { id: 'cyan', label: 'Cian', hex: '#67e8f9' },
  { id: 'coral', label: 'Coral', hex: '#fb7185' },
  { id: 'lavender', label: 'Lavanda', hex: '#c4b5fd' },
  { id: 'lime', label: 'Lima', hex: '#a3e635' },
  { id: 'auto', label: 'Auto (tema)', hex: null },
] as const;

export function normalizeSubtitleColor(value: unknown): string {
  return typeof value === 'string' && SUBTITLE_COLORS.some((option) => option.id === value)
    ? value
    : DEFAULT_SUBTITLE_COLOR;
}

export function subtitleColorHex(id: string): string | null {
  return SUBTITLE_COLORS.find((option) => option.id === id)?.hex ?? null;
}

function parseHex(hex: string): [number, number, number] | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return null;
  const value = match[1];
  return [0, 2, 4].map((index) => parseInt(value.slice(index, index + 2), 16)) as [number, number, number];
}

/** El panel usa `color-mix(in srgb, var(--mo-panel) 94%, black)`. */
export function panelColorFromTheme(panelHex: string): string {
  const rgb = parseHex(panelHex);
  if (!rgb) return '#000000';
  const mixed = rgb.map((channel) => Math.round(channel * 0.94));
  return `#${mixed.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const channel = (value: number) => {
    const normalized = value / 255;
    return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrastRatio(foregroundHex: string, backgroundHex: string): number | null {
  const foreground = parseHex(foregroundHex);
  const background = parseHex(backgroundHex);
  if (!foreground || !background) return null;
  const [lighter, darker] = [relativeLuminance(foreground), relativeLuminance(background)].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
}

/** Aviso de accesibilidad: por debajo de 4.5:1 el texto pequeño pierde legibilidad. */
export function isLowContrast(ratio: number | null): boolean {
  return ratio !== null && ratio < 4.5;
}
