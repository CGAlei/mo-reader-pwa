import { normalizePinyinToneless, validateLexicalEntry, type LexicalEntryV1 } from '../domain/lexicon';
import { isRecord } from '../domain/guards';
import type { DictionaryIndex } from '../domain/models';
import { lexicalEntryToDictionary } from '../domain/lexicon';
import { DATABASE_STORES, openMoReaderDatabase } from './database';

export const BACKUP_DICTIONARY_KEY = 'complete-dictionary-v1';

export interface StoredBackupDictionary {
  version: 1;
  entries: LexicalEntryV1[];
}

function meaningsFromText(value: string): string[] {
  return [...new Set(value.split(/\s*(?:\/|;|；|\r?\n)\s*/).map((item) => item.trim()).filter(Boolean))].slice(0, 3);
}

export function dictionaryToLexicalEntries(dictionary: DictionaryIndex): LexicalEntryV1[] {
  const entries: LexicalEntryV1[] = [];
  for (const entry of dictionary.values()) {
    try {
      entries.push(validateLexicalEntry({
        schemaVersion: 1,
        hanzi: entry.hanzi,
        pinyin: entry.pinyin,
        pinyinToneless: normalizePinyinToneless(entry.pinyin),
        meaningsEs: meaningsFromText(entry.meaning),
        status: entry.lexicalStatus ?? 'reviewed',
        source: entry.lexicalSource ?? { kind: 'legacy' },
      }));
    } catch { /* Una entrada incompleta no debe invalidar el diccionario completo. */ }
  }
  return entries.sort((left, right) => left.hanzi.localeCompare(right.hanzi, 'zh-Hans'));
}

export function parseStoredBackupDictionary(value: unknown): DictionaryIndex {
  const dictionary: DictionaryIndex = new Map();
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.entries)) return dictionary;
  for (const raw of value.entries) {
    try {
      const entry = lexicalEntryToDictionary(validateLexicalEntry(raw));
      dictionary.set(entry.hanzi, entry);
    } catch { /* Se recuperan las entradas válidas restantes. */ }
  }
  return dictionary;
}

export async function loadStoredBackupDictionary(): Promise<DictionaryIndex> {
  const database = await openMoReaderDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = database.transaction(DATABASE_STORES.appMeta, 'readonly').objectStore(DATABASE_STORES.appMeta).get(BACKUP_DICTIONARY_KEY);
      request.onsuccess = () => resolve(parseStoredBackupDictionary(request.result));
      request.onerror = () => reject(request.error ?? new Error('No se pudo cargar el diccionario restaurado.'));
    });
  } finally {
    database.close();
  }
}
