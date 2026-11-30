export interface TranscriptBlock {
  /** Índice de la primera palabra, inclusive. */
  start: number;
  /** Índice de la última palabra, exclusive. */
  end: number;
}

const BLOCK_END = /[。！？!?；;]/u;

export const DEFAULT_TRANSCRIPT_BLOCK_WORDS = 28;

/**
 * Agrupa palabras en bloques de lectura. Corta al llegar a un signo de fin de
 * oración o al alcanzar el máximo de palabras, para que content-visibility
 * pueda omitir bloques completos sin partir líneas visuales.
 */
export function buildTranscriptBlocks(
  words: ReadonlyArray<{ text: string }>,
  maxWords = DEFAULT_TRANSCRIPT_BLOCK_WORDS,
): TranscriptBlock[] {
  if (!words.length) return [];
  const limit = Math.max(1, maxWords);
  const blocks: TranscriptBlock[] = [];
  let start = 0;
  let count = 0;
  for (let index = 0; index < words.length; index += 1) {
    count += 1;
    if (count >= limit || BLOCK_END.test(words[index].text.trim())) {
      blocks.push({ start, end: index + 1 });
      start = index + 1;
      count = 0;
    }
  }
  if (start < words.length) blocks.push({ start, end: words.length });
  return blocks;
}

/** Índice de bloque para cada palabra. */
export function buildBlockForWord(blocks: readonly TranscriptBlock[], wordCount: number): Int32Array {
  const result = new Int32Array(wordCount);
  blocks.forEach((block, blockIndex) => {
    const end = Math.min(block.end, wordCount);
    for (let index = block.start; index < end; index += 1) result[index] = blockIndex;
  });
  return result;
}
