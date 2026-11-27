/**
 * Mapa mental de una palabra a partir de la explicación china ya generada.
 *
 * El párrafo encierra entre comillas unidades léxicas, no contexto:
 *   «体面»… 日常里说「维持体面」「活得体面」… 更口语的说法有「有面子」「有尊严」
 *
 * Reglas:
 *   - comilla == palabra objetivo        → se descarta (y sus variantes «这个词»)
 *   - comilla contiene la palabra        → colocación
 *   - comilla no contiene la palabra     → alternativa («forma de decirlo»)
 *
 * Es una función pura: no toca IndexedDB, no llama a ningún proveedor y no
 * conoce la UI. Las fichas antiguas funcionan igual, sin migración.
 */

export const MEMORY_MAX_ALTERNATIVES = 3;
export const MEMORY_MAX_COLLOCATIONS = 3;
export const MEMORY_MAX_CHARACTERS = 8;

export interface WordMemoryMap {
  alternatives: string[];
  collocations: string[];
}

export interface WordMemoryMapInput {
  word: string;
  explanationZh: string;
  /** Refuerzo futuro: lista limpia devuelta por el modelo (Fase 2a). */
  alternativesZh?: readonly string[];
  /** Red de seguridad ya guardada en la ficha. */
  preferredAlternativeZh?: string | null;
}

const QUOTED = /「([^」]{1,40})」|『([^』]{1,40})』|“([^”]{1,40})”|‘([^’]{1,40})’|"([^"]{1,40})"/gu;
const SEPARATORS = /[/、,，;；|]+/u;
const EDGE_PUNCTUATION = /^[\s，。！？、；：,.!?;:…·\-—"'「」『』“”‘’]+|[\s，。！？、；：,.!?;:…·\-—"'「」『』“”‘’]+$/gu;
const HAN = /\p{Script=Han}/u;
const TARGET_DECORATIONS = ['这个词', '这个词儿', '这词', '这词儿', '一词', '二字', '两个字'];

function cleanUnit(value: string): string {
  return value.replace(EDGE_PUNCTUATION, '').replace(/\s+/gu, ' ').trim();
}

function usable(unit: string): boolean {
  if (!unit || !HAN.test(unit)) return false;
  if ([...unit].length > MEMORY_MAX_CHARACTERS) return false;
  return !/[\r\n]/u.test(unit);
}

function isTargetDecoration(word: string, unit: string): boolean {
  if (unit === word) return true;
  if (!word || !unit.startsWith(word)) return false;
  return TARGET_DECORATIONS.includes(unit.slice(word.length));
}

function quotedUnits(explanationZh: string): string[] {
  const units: string[] = [];
  for (const match of explanationZh.matchAll(QUOTED)) {
    const raw = match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5] ?? '';
    const unit = cleanUnit(raw);
    if (unit) units.push(unit);
  }
  return units;
}

function candidateUnits(value: string): string[] {
  return value.split(SEPARATORS).map(cleanUnit).filter(Boolean);
}

export function buildWordMemoryMap(input: WordMemoryMapInput): WordMemoryMap {
  const word = input.word.trim();
  if (!word) return { alternatives: [], collocations: [] };

  const alternatives: string[] = [];
  const collocations: string[] = [];
  const seen = new Set<string>();

  const addAlternative = (unit: string): void => {
    if (!usable(unit) || isTargetDecoration(word, unit) || unit.includes(word) || seen.has(unit)) return;
    seen.add(unit);
    if (alternatives.length < MEMORY_MAX_ALTERNATIVES) alternatives.push(unit);
  };

  for (const unit of quotedUnits(input.explanationZh)) {
    if (!usable(unit) || isTargetDecoration(word, unit) || seen.has(unit)) continue;
    if (unit.includes(word)) {
      seen.add(unit);
      if (collocations.length < MEMORY_MAX_COLLOCATIONS) collocations.push(unit);
    } else {
      addAlternative(unit);
    }
  }

  for (const candidate of input.alternativesZh ?? []) {
    for (const unit of candidateUnits(candidate)) addAlternative(unit);
  }
  for (const unit of candidateUnits(input.preferredAlternativeZh ?? '')) addAlternative(unit);

  return { alternatives, collocations };
}
