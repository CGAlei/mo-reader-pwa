import { splitMeanings } from './hud';
import type { DictionaryEntry } from './models';

/**
 * Una ficha léxica utilizable necesita pinyin y al menos una acepción real.
 * Sin ambos, generar una explicación china produciría una tarjeta huérfana
 * (sin pinyin ni significado) que después no se puede alcanzar.
 */
export function hasLexicalEntry(entry: Pick<DictionaryEntry, 'pinyin' | 'meaning'>): boolean {
  return Boolean(entry.pinyin.trim()) && splitMeanings(entry.meaning, 3).length > 0;
}
