/**
 * Palabras que, por su altísima frecuencia, pueden generar cientos o miles de
 * oraciones. No bloquean la búsqueda: solo piden confirmación.
 */
const COMMON_REFERENCE_WORDS = new Set([
  '的', '了', '是', '在', '我', '你', '他', '她', '它', '这', '那', '不', '有', '个', '们',
  '和', '就', '都', '也', '很', '还', '要', '会', '能', '去', '来', '说', '看', '好', '上',
  '下', '中', '大', '小', '多', '少', '一', '二', '三', '没', '把', '被', '给', '对', '从',
  '到', '为', '与', '及', '或', '但', '而', '所以', '因为', '如果', '然后', '这个', '那个',
  '一个', '我们', '你们', '他们', '自己', '什么', '怎么', '时候', '现在', '可以', '没有',
]);

export function isCommonReferenceWord(word: string): boolean {
  const target = word.trim();
  if (!target) return false;
  if ([...target].length === 1) return true;
  return COMMON_REFERENCE_WORDS.has(target);
}

export function referenceSearchWarning(word: string): string | null {
  const target = word.trim();
  if (!isCommonReferenceWord(target)) return null;
  return `“${target}” es una palabra muy común y puede aparecer en cientos o miles de oraciones. La búsqueda puede tardar y generar una lista muy larga. ¿Buscar de todos modos?`;
}
