const HANZI = /[\u3400-\u9fff]/;
const LATIN = /[a-záéíóúüñ]/i;
const TRANSLATABLE_CONTENT = /[\p{Script=Han}\p{Letter}\p{Number}]/u;
/** Términos entrecomillados («…», “…”, "...", 「…」, 『…』) que contienen hanzi. */

export function hasHanzi(value: string): boolean {
  return HANZI.test(value);
}

/** Una línea con solo puntuación o espacios no se puede traducir. */
export function hasTranslatableContent(value: string): boolean {
  return TRANSLATABLE_CONTENT.test(value);
}

/**
 * Traducción aceptable: contiene español, no está vacía y no es el original.
 * Se admiten términos chinos difíciles de traducir (p. ej. «nuevo啃老»),
 * que es el comportamiento que produjo los archivos válidos.
 *
 * Las líneas que solo son puntuación son válidas si se conservan tal cual.
 */
export function isCleanTranslation(value: string, source?: string): boolean {
  const text = value.trim();
  if (!text) return false;
  if (source !== undefined && !hasTranslatableContent(source)) return text === source.trim();
  if (!LATIN.test(text)) return false;
  if (source !== undefined && text === source.trim()) return false;
  return true;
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

export interface TranslationQualityReport {
  total: number;
  /** Líneas que superan 3,5× el original (o 90 caracteres). */
  long: number;
  /** Líneas que exigen más de 22 caracteres por segundo de lectura. */
  fast: number;
  /** Líneas sin texto en español. */
  untranslated: number;
  /** Caracteres por segundo del segmento más exigente. */
  worstCharactersPerSecond: number;
}

/**
 * Métricas de legibilidad del subtítulo. No bloquean nada: sirven para registrar
 * en consola si la traducción se está alargando demasiado para el karaoke.
 */
export function translationQualityReport(
  segments: readonly { start: number; end: number; text: string; translation: string }[],
): TranslationQualityReport {
  let long = 0;
  let fast = 0;
  let untranslated = 0;
  let worst = 0;
  for (const segment of segments) {
    const translation = segment.translation.trim();
    if (!isCleanTranslation(translation, segment.text)) untranslated += 1;
    const limit = Math.max(90, Math.round([...segment.text.trim()].length * 3.5));
    if ([...translation].length > limit) long += 1;
    const duration = Math.max(0.1, segment.end - segment.start);
    const cps = [...translation].length / duration;
    if (cps > 22) fast += 1;
    worst = Math.max(worst, cps);
  }
  return {
    total: segments.length,
    long,
    fast,
    untranslated,
    worstCharactersPerSecond: Math.round(worst * 10) / 10,
  };
}
