import type { SentenceReference } from './word-references';

export function formatReferenceTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remaining = total % 60;
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${String(remaining).padStart(2, '0')}`;
  return `${minutes}:${String(remaining).padStart(2, '0')}`;
}

function qualityScore(reference: SentenceReference, currentSessionId?: string): number {
  let score = 0;
  if (currentSessionId && reference.sources.some((source) => source.sessionId === currentSessionId)) score += 100;
  if (reference.translation?.trim()) score += 20;
  const length = [...reference.text].length;
  if (length >= 8 && length <= 30) score += 10;
  const occurrences = Math.max(0, ...Object.values(reference.occurrences));
  if (occurrences === 1) score += 8;
  if (occurrences > 2) score -= 4;
  return score;
}

/**
 * Ordena las oraciones para maximizar variedad:
 * 1. La sesión abierta primero.
 * 2. Una oración por sesión, en rondas.
 * 3. Dentro de cada sesión, mejor calidad primero.
 */
export function sortReferencesForWord(
  references: readonly SentenceReference[],
  currentSessionId?: string,
): SentenceReference[] {
  if (references.length <= 1) return [...references];

  const groups = new Map<string, SentenceReference[]>();
  for (const reference of references) {
    const key = reference.sources[0]?.sessionId ?? reference.id;
    const group = groups.get(key) ?? [];
    group.push(reference);
    groups.set(key, group);
  }

  const ordered = [...groups.entries()]
    .map(([key, group]) => ({
      key,
      current: currentSessionId ? group.some((reference) => reference.sources.some((source) => source.sessionId === currentSessionId)) : false,
      group: [...group].sort((left, right) =>
        qualityScore(right, currentSessionId) - qualityScore(left, currentSessionId)
        || left.text.localeCompare(right.text)),
    }))
    .sort((left, right) => Number(right.current) - Number(left.current) || left.key.localeCompare(right.key));

  const result: SentenceReference[] = [];
  let position = 0;
  while (result.length < references.length) {
    for (const entry of ordered) {
      const reference = entry.group[position];
      if (reference) result.push(reference);
    }
    position += 1;
  }
  return result;
}
