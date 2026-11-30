import type { InteractEdit, InteractEditClass, InteractReasonKind } from './interact';

export type DiffKind = 'equal' | 'insert' | 'delete';

export interface DiffSegment {
  kind: DiffKind;
  text: string;
}

export interface AnnotatedDiffSegment extends DiffSegment {
  /** Índice de la edición que explica este tramo, si hay coincidencia. */
  editIndex: number | null;
  reasonKind: InteractReasonKind | null;
  editClass: InteractEditClass | null;
}

/**
 * Diff carácter a carácter (LCS). Se calcula localmente para no depender de
 * offsets que devuelva el modelo: así el resaltado siempre coincide con el
 * texto de la variante que se muestra.
 */
export function diffText(before: string, after: string): DiffSegment[] {
  if (before === after) return after ? [{ kind: 'equal', text: after }] : [];
  const a = Array.from(before);
  const b = Array.from(after);
  if (a.length === 0) return b.length ? [{ kind: 'insert', text: b.join('') }] : [];
  if (b.length === 0) return [{ kind: 'delete', text: a.join('') }];

  if (a.length * b.length > 400_000) {
    let prefix = 0;
    while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix += 1;
    let suffix = 0;
    while (suffix < a.length - prefix && suffix < b.length - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix += 1;
    const segments: DiffSegment[] = [];
    if (prefix) segments.push({ kind: 'equal', text: a.slice(0, prefix).join('') });
    if (b.length - prefix - suffix) segments.push({ kind: 'insert', text: b.slice(prefix, b.length - suffix).join('') });
    if (a.length - prefix - suffix) segments.push({ kind: 'delete', text: a.slice(prefix, a.length - suffix).join('') });
    if (suffix) segments.push({ kind: 'equal', text: a.slice(a.length - suffix).join('') });
    return segments;
  }

  const width = b.length + 1;
  const table = new Uint16Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      table[i * width + j] = a[i] === b[j]
        ? table[(i + 1) * width + j + 1] + 1
        : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
  }

  const raw: DiffSegment[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      raw.push({ kind: 'equal', text: a[i] });
      i += 1;
      j += 1;
    } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
      raw.push({ kind: 'delete', text: a[i] });
      i += 1;
    } else {
      raw.push({ kind: 'insert', text: b[j] });
      j += 1;
    }
  }
  while (i < a.length) { raw.push({ kind: 'delete', text: a[i] }); i += 1; }
  while (j < b.length) { raw.push({ kind: 'insert', text: b[j] }); j += 1; }

  const merged: DiffSegment[] = [];
  for (const segment of raw) {
    const last = merged[merged.length - 1];
    if (last && last.kind === segment.kind) last.text += segment.text;
    else merged.push({ ...segment });
  }
  return merged;
}

function normalized(value: string): string {
  return value.replace(/\s+/g, '');
}

function exactMatch(edit: InteractEdit, segment: DiffSegment): boolean {
  const text = normalized(segment.text);
  if (!text) return false;
  if (segment.kind === 'insert') {
    return (edit.op === 'insert' || edit.op === 'replace') && normalized(edit.replacement) === text;
  }
  if (segment.kind === 'delete') {
    return (edit.op === 'delete' || edit.op === 'replace') && normalized(edit.original) === text;
  }
  return false;
}

function containsMatch(edit: InteractEdit, segment: DiffSegment): boolean {
  const text = normalized(segment.text);
  if (!text) return false;
  if (segment.kind === 'insert') {
    const replacement = normalized(edit.replacement);
    return (edit.op === 'insert' || edit.op === 'replace') && Boolean(replacement) && (replacement.includes(text) || text.includes(replacement));
  }
  if (segment.kind === 'delete') {
    const original = normalized(edit.original);
    return (edit.op === 'delete' || edit.op === 'replace') && Boolean(original) && (original.includes(text) || text.includes(original));
  }
  return false;
}

/**
 * Vincula cada tramo del diff con la edición que lo explica. Se prioriza la
 * coincidencia exacta y luego la parcial. Lo que no coincide queda sin marca:
 * nunca se inventa un resaltado.
 */
export function annotateDiff(segments: readonly DiffSegment[], edits: readonly InteractEdit[]): AnnotatedDiffSegment[] {
  return segments.map((segment) => {
    let index = edits.findIndex((edit) => exactMatch(edit, segment));
    if (index < 0) index = edits.findIndex((edit) => containsMatch(edit, segment));
    const edit = index >= 0 ? edits[index] : null;
    return {
      ...segment,
      editIndex: edit ? index : null,
      reasonKind: edit?.kind ?? null,
      editClass: edit?.editClass ?? null,
    };
  });
}

export interface VocabularyToken {
  text: string;
  /** Palabra de la colección activa. */
  known: boolean;
  /** Palabra que existe en el diccionario local (aunque no esté guardada). */
  inDictionary: boolean;
}

export function maxVocabularyLength(vocabulary: ReadonlySet<string>): number {
  let max = 0;
  for (const word of vocabulary) {
    const length = Array.from(word).length;
    if (length > max) max = length;
    if (max >= 12) break;
  }
  return max;
}

/**
 * Tokeniza un texto chino usando tu propio vocabulario (coincidencia más larga
 * primero). No reemplaza a jieba: sirve para marcar visualmente las palabras que
 * ya están en tu colección.
 */
export function tokenizeWithVocabulary(text: string, vocabulary: ReadonlySet<string>, maxLength = maxVocabularyLength(vocabulary)): VocabularyToken[] {
  if (!text) return [];
  const chars = Array.from(text);
  const limit = Math.min(Math.max(maxLength, 1), 12);
  const tokens: VocabularyToken[] = [];
  let pending = '';
  let index = 0;
  while (index < chars.length) {
    let matched = 0;
    for (let length = Math.min(limit, chars.length - index); length >= 1; length -= 1) {
      if (length === 1 && !vocabulary.has(chars[index])) continue;
      const candidate = chars.slice(index, index + length).join('');
      if (vocabulary.has(candidate)) { matched = length; break; }
    }
    if (matched) {
      if (pending) { tokens.push({ text: pending, known: false, inDictionary: false }); pending = ''; }
      tokens.push({ text: chars.slice(index, index + matched).join(''), known: true, inDictionary: true });
      index += matched;
    } else {
      pending += chars[index];
      index += 1;
    }
  }
  if (pending) tokens.push({ text: pending, known: false, inDictionary: false });
  return tokens;
}

/**
 * Tokeniza con dos capas: primero tu colección (para que una palabra guardada
 * no quede absorbida por un compuesto más largo del diccionario) y después el
 * diccionario local. Todo token del diccionario es interactivo; solo los
 * guardados se marcan como `known`.
 */
export function tokenizeWithLayers(
  text: string,
  saved: ReadonlySet<string>,
  dictionary: ReadonlySet<string>,
  savedMaxLength = maxVocabularyLength(saved),
  dictionaryMaxLength = maxVocabularyLength(dictionary),
): VocabularyToken[] {
  if (!text) return [];
  const chars = Array.from(text);
  const limit = Math.min(Math.max(savedMaxLength, dictionaryMaxLength, 1), 12);
  const tokens: VocabularyToken[] = [];
  let pending = '';
  let index = 0;

  while (index < chars.length) {
    let matched = 0;
    let savedMatch = false;
    for (let length = Math.min(limit, chars.length - index); length >= 1; length -= 1) {
      const candidate = chars.slice(index, index + length).join('');
      if (saved.has(candidate)) { matched = length; savedMatch = true; break; }
    }
    let dictionaryMatch = savedMatch;
    if (!matched) {
      for (let length = Math.min(limit, chars.length - index); length >= 1; length -= 1) {
        const candidate = chars.slice(index, index + length).join('');
        if (dictionary.has(candidate)) { matched = length; dictionaryMatch = true; break; }
      }
    }
    if (matched) {
      if (pending) { tokens.push({ text: pending, known: false, inDictionary: false }); pending = ''; }
      tokens.push({ text: chars.slice(index, index + matched).join(''), known: savedMatch, inDictionary: dictionaryMatch });
      index += matched;
    } else {
      pending += chars[index];
      index += 1;
    }
  }
  if (pending) tokens.push({ text: pending, known: false, inDictionary: false });
  return tokens;
}

/** Palabras de la colección presentes en un texto, sin repetir. */
export function vocabularyWordsIn(text: string, vocabulary: ReadonlySet<string>, maxLength = maxVocabularyLength(vocabulary)): string[] {
  const words: string[] = [];
  const seen = new Set<string>();
  for (const token of tokenizeWithVocabulary(text, vocabulary, maxLength)) {
    if (!token.known || seen.has(token.text)) continue;
    seen.add(token.text);
    words.push(token.text);
  }
  return words;
}

/** Un tramo sin letras ni números (solo puntuación o espacios). */
export function isPunctuationOnly(value: string): boolean {
  return !/[\p{L}\p{N}]/u.test(value);
}
