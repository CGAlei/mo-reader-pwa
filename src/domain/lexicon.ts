import { isRecord, nonEmptyString } from './guards';
import type { DictionaryEntry } from './models';

export const LEXICON_SCHEMA_VERSION = 1;

export type LexicalStatus = 'reviewed' | 'provisional';

export interface LexicalEntryV1 {
  schemaVersion: 1;
  hanzi: string;
  pinyin: string;
  pinyinToneless: string;
  meaningsEs: string[];
  status: LexicalStatus;
  source: {
    kind: 'legacy' | 'llm' | 'manual';
    provider?: string;
    model?: string;
  };
  createdAt?: string;
  updatedAt?: string;
}

export function normalizePinyinToneless(value: string): string {
  return value
    .replace(/[ǖǘǚǜü]/g, 'v')
    .replace(/[ǕǗǙǛÜ]/g, 'V')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-ZvV\s']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLocaleLowerCase();
}

export function validateLexicalEntry(input: unknown): LexicalEntryV1 {
  if (!isRecord(input)) throw new Error('La ficha léxica no es un objeto.');
  const hanzi = nonEmptyString(input.hanzi);
  const pinyin = nonEmptyString(input.pinyin);
  const rawMeanings = Array.isArray(input.meaningsEs) ? input.meaningsEs : [];
  const meaningsEs = [...new Set(rawMeanings.map(nonEmptyString).filter((item): item is string => Boolean(item)))].slice(0, 3);
  if (!hanzi || !/[\u3400-\u9fff]/.test(hanzi)) throw new Error('La ficha no contiene hanzi válido.');
  if (!pinyin || !/\p{Script=Latin}/u.test(pinyin)) throw new Error('La ficha no contiene pinyin válido.');
  if (!meaningsEs.length) throw new Error('La ficha no contiene significados en español.');
  if (meaningsEs.some((meaning) => meaning.length > 100 || /[\u3400-\u9fff]/.test(meaning))) throw new Error('Los significados generados no son válidos.');

  const source = isRecord(input.source) ? input.source : {};
  const kind = source.kind === 'legacy' || source.kind === 'manual' ? source.kind : 'llm';
  return {
    schemaVersion: LEXICON_SCHEMA_VERSION,
    hanzi,
    pinyin,
    pinyinToneless: nonEmptyString(input.pinyinToneless) ?? normalizePinyinToneless(pinyin),
    meaningsEs,
    status: input.status === 'reviewed' ? 'reviewed' : 'provisional',
    source: {
      kind,
      provider: nonEmptyString(source.provider) ?? undefined,
      model: nonEmptyString(source.model) ?? undefined,
    },
    createdAt: nonEmptyString(input.createdAt) ?? undefined,
    updatedAt: nonEmptyString(input.updatedAt) ?? undefined,
  };
}

export function lexicalEntryToDictionary(entry: LexicalEntryV1): DictionaryEntry {
  return {
    hanzi: entry.hanzi,
    pinyin: entry.pinyin,
    meaning: entry.meaningsEs.join(' / '),
    hoverCount: 0,
    lexicalStatus: entry.status,
    lexicalSource: entry.source,
  };
}
