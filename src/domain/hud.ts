import type { DictionaryEntry, DictionaryIndex, WordTiming } from './models';

export interface HudTimelineEntry {
  key: string;
  entry: DictionaryEntry;
  start: number;
  end: number;
  displayUntil: number;
}

export interface HudTimingOptions {
  shortGapThreshold: number;
  shortGapExtension: number;
  longGapLeadOut: number;
  maxLongGapExtension: number;
  finalExtension: number;
}

export const DEFAULT_HUD_TIMING: HudTimingOptions = {
  shortGapThreshold: 1,
  shortGapExtension: 0.3,
  longGapLeadOut: 0.4,
  maxLongGapExtension: 5,
  finalExtension: 3,
};

const PUNCTUATION = /^[，。！？、；：“”"'\]》】」』）()（\[\].,!?]+$/;
const KNOWN_NOISE = new Set(['这中', '上会', '越是', '而成']);

export function isValidHudWord(text: string, dictionary: DictionaryIndex): boolean {
  const normalized = text.trim();
  return normalized.length >= 2
    && !PUNCTUATION.test(normalized)
    && !KNOWN_NOISE.has(normalized)
    && dictionary.has(normalized);
}

export function buildHudTimeline(
  words: readonly WordTiming[],
  dictionary: DictionaryIndex,
  options: HudTimingOptions = DEFAULT_HUD_TIMING,
): HudTimelineEntry[] {
  const valid = words.flatMap((word, index) => {
    const entry = dictionary.get(word.text.trim());
    if (!entry || !isValidHudWord(word.text, dictionary)) return [];
    return [{ key: `${index}:${word.start}:${entry.hanzi}`, entry, start: word.start, end: word.end }];
  });

  return valid.map((current, index) => {
    const next = valid[index + 1];
    let displayUntil: number;
    if (!next) {
      displayUntil = current.end + options.finalExtension;
    } else {
      const gap = next.start - current.end;
      displayUntil = gap <= options.shortGapThreshold
        ? current.end + options.shortGapExtension
        : Math.min(next.start - options.longGapLeadOut, current.end + options.maxLongGapExtension);
      // The next entry always wins from its own start, even if windows overlap.
      displayUntil = Math.max(current.end, displayUntil);
    }
    return { ...current, displayUntil };
  });
}

export function findHudEntry(entries: readonly HudTimelineEntry[], time: number): HudTimelineEntry | null {
  let low = 0;
  let high = entries.length - 1;
  let candidate = -1;

  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (entries[middle].start <= time) {
      candidate = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }

  if (candidate < 0) return null;
  const entry = entries[candidate];
  return time < entry.displayUntil ? entry : null;
}

export function firstMeanings(meaning: string, limit = 2): string {
  const parts = splitMeanings(meaning, limit);
  return (parts.length ? parts : [meaning.trim()]).join(' / ');
}

export function splitMeanings(meaning: string, limit = 3): string[] {
  return meaning
    .split(/\s*(?:\/|;|；|\n)\s*/)
    .map((part) => part.trim())
    .filter(Boolean)
    .slice(0, limit);
}
