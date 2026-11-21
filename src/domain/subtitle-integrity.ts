const HANZI = /[\u3400-\u9fff]/;
const LATIN = /[a-záéíóúüñ]/i;
/** Términos entrecomillados («…», “…”, "...", 「…」, 『…』) que contienen hanzi. */
const QUOTED_HANZI = /[«“"「『][^»”"」』]*[\u3400-\u9fff][^»”"」』]*[»”"」』]/g;

export function hasHanzi(value: string): boolean {
  return HANZI.test(value);
}

/**
 * Una traducción válida está vacía de hanzi, contiene texto latino y no es
 * simplemente el original sin traducir.
 */
export function isCleanTranslation(value: string, source?: string): boolean {
  const text = value.trim();
  if (!text) return false;
  if (hasHanzi(text)) return false;
  if (!LATIN.test(text)) return false;
  if (source !== undefined && text === source.trim()) return false;
  return true;
}

/**
 * Elimina términos chinos entrecomillados («…啃老…», “…”), que es la forma
 * habitual en que un modelo deja sin traducir un concepto cultural.
 * Devuelve null si el texto sigue contaminado o queda sin sentido.
 */
export function sanitizeQuotedHanzi(value: string): string | null {
  if (!hasHanzi(value)) return value.trim();
  let text = value.replace(QUOTED_HANZI, ' ');
  if (hasHanzi(text)) return null;
  text = text
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/\(\s*\)|\[\s*\]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!LATIN.test(text)) return null;
  return text;
}

/** Índices de las líneas que no cumplen el contrato de traducción. */
export function dirtyTranslationIndexes(values: readonly string[], sources?: readonly string[]): number[] {
  const dirty: number[] = [];
  values.forEach((value, index) => {
    if (!isCleanTranslation(value, sources?.[index])) dirty.push(index);
  });
  return dirty;
}

/** Números de línea (1-based) con hanzi, para mensajes de error claros. */
export function hanziLineNumbers(values: readonly string[]): number[] {
  return values.flatMap((value, index) => hasHanzi(value) ? [index + 1] : []);
}

/** Puerta única: nada contaminado debe persistirse. */
export function assertTranslationsClean(values: readonly string[]): void {
  const dirty = dirtyTranslationIndexes(values);
  if (dirty.length) {
    throw new Error(`La traducción contiene líneas no válidas (${dirty.map((index) => index + 1).join(', ')}).`);
  }
}

/**
 * Al reanudar un trabajo guardado, las líneas contaminadas se tratan como
 * pendientes para que la reparación las vuelva a pedir al modelo.
 */
export function clearDirtyTranslations<T extends { text: string; translation: string }>(segments: readonly T[]): T[] {
  return segments.map((segment) => isCleanTranslation(segment.translation, segment.text) ? segment : { ...segment, translation: '' });
}

export interface TranslationSeedSegment { start: number; text: string; translation: string }

/**
 * Reutiliza traducciones ya existentes (archivo o trabajo previo) para no
 * repetir trabajo: solo quedan pendientes las líneas ausentes o contaminadas.
 */
export function seedTranslations<T extends { start: number; text: string; translation: string }>(
  segments: readonly T[],
  previous: readonly TranslationSeedSegment[] | null | undefined,
  tolerance = 0.1,
): T[] {
  if (!previous?.length) return segments.map((segment) => ({ ...segment, translation: '' }));
  return segments.map((segment) => {
    const match = previous.find((candidate) => Math.abs(candidate.start - segment.start) < tolerance);
    return {
      ...segment,
      translation: match && isCleanTranslation(match.translation, segment.text) ? match.translation : '',
    };
  });
}
