/**
 * Relaciones mnemotécnicas por carácter compartido.
 *
 * No buscan sinónimos ni relaciones semánticas: buscan palabras que comparten
 * uno o más hanzi con la palabra actual, para que el estudiante enganche lo
 * nuevo a lo que ya conoce. Es local, barato y no usa IA.
 */

export interface CharacterMatch {
  word: string;
  /** Caracteres de la palabra objetivo presentes en `word`. */
  shared: string[];
  saved: boolean;
}

export interface FindCharacterMatchesInput {
  word: string;
  words: Iterable<string>;
  savedWords?: ReadonlySet<string>;
  limit?: number;
  minCharacters?: number;
  maxCharacters?: number;
}

const HAN_ONLY = /^[\u3400-\u9fff]+$/;

function characterCount(value: string): number {
  return [...value].length;
}

export function findCharacterMatches(input: FindCharacterMatchesInput): CharacterMatch[] {
  const target = input.word.trim();
  const targetCharacters = [...new Set([...target])];
  if (!target || targetCharacters.length === 0) return [];

  const limit = Math.max(1, input.limit ?? 6);
  const minCharacters = Math.max(1, input.minCharacters ?? 2);
  const maxCharacters = Math.max(minCharacters, input.maxCharacters ?? 6);
  const seen = new Set<string>();
  const matches: CharacterMatch[] = [];

  for (const raw of input.words) {
    const candidate = raw.trim();
    if (!candidate || candidate === target || seen.has(candidate)) continue;
    if (!HAN_ONLY.test(candidate)) continue;
    const length = characterCount(candidate);
    if (length < minCharacters || length > maxCharacters) continue;
    const shared = targetCharacters.filter((character) => candidate.includes(character));
    if (shared.length === 0) continue;
    seen.add(candidate);
    matches.push({ word: candidate, shared, saved: input.savedWords?.has(candidate) ?? false });
  }

  matches.sort((left, right) => (
    Number(right.saved) - Number(left.saved)
    || right.shared.length - left.shared.length
    || characterCount(left.word) - characterCount(right.word)
    || left.word.localeCompare(right.word)
  ));

  return matches.slice(0, limit);
}
