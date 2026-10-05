import { finiteNumber, isRecord, nonEmptyString } from './guards';
import { lexicalEntryToDictionary, validateLexicalEntry } from './lexicon';
import type { DictionaryIndex } from './models';

export function parseDictionaryJson(input: unknown): DictionaryIndex {
  const index: DictionaryIndex = new Map();
  const candidates = Array.isArray(input)
    ? input
    : isRecord(input) && input.schemaVersion === 1 && Array.isArray(input.meaningsEs)
      ? [input]
    : isRecord(input) && Array.isArray(input.entries)
      ? input.entries
      : isRecord(input) && Array.isArray(input.words)
        ? input.words
        : [];

  for (const candidate of candidates) {
    if (!isRecord(candidate)) continue;
    if (candidate.schemaVersion === 1 && Array.isArray(candidate.meaningsEs)) {
      try {
        const entry = lexicalEntryToDictionary(validateLexicalEntry(candidate));
        index.set(entry.hanzi, entry);
      } catch { /* Una entrada inválida no bloquea el resto del léxico. */ }
      continue;
    }
    const hanzi = nonEmptyString(candidate.hanzi) ?? nonEmptyString(candidate.id);
    if (!hanzi) continue;

    index.set(hanzi, {
      hanzi,
      pinyin: nonEmptyString(candidate.pinyin) ?? '',
      meaning: nonEmptyString(candidate.meaning) ?? '',
      hoverCount: finiteNumber(candidate.hoverCount) ?? 0,
      lexicalStatus: 'reviewed',
      lexicalSource: { kind: 'legacy' },
    });
  }

  return index;
}

export function parseDictionaryText(text: string): DictionaryIndex {
  const compact = text.trim();
  if (!compact) return new Map();
  try {
    return parseDictionaryJson(JSON.parse(compact) as unknown);
  } catch {
    const entries: unknown[] = [];
    for (const [index, line] of compact.split(/\r?\n/).entries()) {
      if (!line.trim()) continue;
      try { entries.push(JSON.parse(line) as unknown); }
      catch { throw new Error(`JSONL inválido en la línea ${index + 1}.`); }
    }
    return parseDictionaryJson(entries);
  }
}
