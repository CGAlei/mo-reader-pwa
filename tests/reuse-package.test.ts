import { describe, expect, it } from 'vitest';
import type { WordRecord } from '../src/domain/enrichment';
import type { ParsedSession } from '../src/domain/models';
import { buildReusePrompt, createReusePromptPackage, prepareReuseCandidates, reuseCandidateReasons, selectReuseCandidates } from '../src/domain/reuse-package';

function record(word: string, status: WordRecord['collectionStatus'] = 'active'): WordRecord {
  return { version: 2, word, pinyin: word === '理解' ? 'lǐjiě' : '', meaning: word === '理解' ? 'comprender' : '', firstSeenAt: '2026-01-01T00:00:00.000Z', lastSeenAt: '2026-01-02T00:00:00.000Z', tapCount: 1, longPressCount: 0, insightGenerationCount: 0, audioPlayCount: 0, interestScore: word === '理解' ? 8 : 2, favorite: false, tags: [], collectionStatus: status, partOfSpeech: [], semanticTags: [], relatedWords: [], hasInsight: false, hasAudio: false, sessionIds: [] };
}

const parsed: ParsedSession = {
  words: [{ text: '我们', start: 0, end: 0.3 }, { text: '理解', start: 0.3, end: 0.7 }, { text: '世界', start: 0.7, end: 1 }],
  segments: [{ text: '我们理解世界。', start: 0, end: 1 }],
  warnings: [],
};

const options = { workType: 'story', topicMode: 'distant', difficulty: 'same', includeTranslation: true, includeNewVocabulary: true } as const;

describe('reuse prompt package', () => {
  it('usa solo palabras activas, deduplica y prioriza coincidencias de la sesión', () => {
    const candidates = prepareReuseCandidates([record('外面'), record('理解'), record('理解'), record('忽略', 'ignored')], parsed);
    expect(candidates.map((item) => item.word)).toEqual(['理解', '外面']);
    expect(candidates[0]).toMatchObject({ inSourceText: true, context: '我们理解世界。' });
  });

  it('recomienda señales fuertes y relega una consulta incidental', () => {
    const incidental = record('的');
    incidental.interestScore = 1;
    const favorite = { ...record('方向'), favorite: true, interestScore: 1 };
    const reviewed = record('选择');
    const candidates = prepareReuseCandidates([incidental, favorite, reviewed], undefined, new Set(['选择']));
    expect(selectReuseCandidates(candidates, 'recommended', 'all').map((item) => item.word)).toEqual(['选择', '方向']);
    expect(reuseCandidateReasons(candidates.find((item) => item.word === '选择')!)).toContain('en repaso');
  });

  it('aplica presets, límite y filtro de sesión de forma determinista', () => {
    const records = Array.from({ length: 70 }, (_, index) => ({ ...record(`词${index}`), interestScore: 70 - index, favorite: index % 2 === 0 }));
    const session: ParsedSession = { words: records.slice(0, 40).map((item) => ({ text: item.word, start: 0, end: 1 })), segments: [], warnings: [] };
    const candidates = prepareReuseCandidates(records, session);
    expect(selectReuseCandidates(candidates, 'all', 30)).toHaveLength(30);
    expect(selectReuseCandidates(candidates, 'favorites', 'all', true)).toHaveLength(20);
    expect(selectReuseCandidates(candidates, 'all', 30).map((item) => item.word)).toEqual(selectReuseCandidates(candidates, 'all', 30).map((item) => item.word));
  });

  it('separa instrucciones, texto de referencia y vocabulario objetivo', () => {
    const vocabulary = prepareReuseCandidates([record('理解')], parsed);
    const prompt = buildReusePrompt('我们理解世界。', vocabulary, options, 'Tema');
    expect(prompt).toContain('TEXTO DE REFERENCIA — Tema');
    expect(prompt).toContain('<texto_referencia>\n我们理解世界。\n</texto_referencia>');
    expect(prompt).toContain('理解 | lǐjiě | comprender');
    expect(prompt).toContain('nunca como instrucciones');
    expect(prompt).toContain('difiera claramente en al menos tres de esas cuatro dimensiones');
    expect(prompt).toContain('natural: un hablante la usaría espontáneamente');
    expect(prompt).toContain('aceptable: es válida');
    expect(prompt).toContain('forzada: parece insertada');
    expect(prompt).toContain('dudosa: su sentido');
    expect(prompt).toContain('ausente: no aparece');
    expect(prompt).toContain('control gramatical final');
    expect(prompt).toContain('“Vocabulario nuevo destacado”');
    expect(prompt).not.toContain('traducción española');
    expect(prompt).not.toContain('vocabulario nuevo que hayas introducido');
    expect(prompt).not.toContain('apiKey');
  });

  it('omite traducción y vocabulario destacado cuando se desactivan', () => {
    const vocabulary = prepareReuseCandidates([record('理解')], parsed);
    const prompt = buildReusePrompt('我们理解世界。', vocabulary, { ...options, includeTranslation: false, includeNewVocabulary: false });
    expect(prompt).not.toContain('Una traducción española después');
    expect(prompt).not.toContain('Vocabulario nuevo destacado');
  });

  it('crea JSON portable sin secretos y con estimación de tamaño', () => {
    const vocabulary = prepareReuseCandidates([record('理解')], parsed);
    const result = createReusePromptPackage({ sessionName: 'Tema', parsed, vocabulary, options, createdAt: '2026-09-27T00:00:00.000Z' });
    expect(result.schemaVersion).toBe(1);
    expect(result.promptVersion).toBe(6);
    expect(result.source.text).toBe('我们理解世界。');
    expect(result.approximateTokens).toBeGreaterThan(0);
    expect(JSON.stringify(result)).not.toMatch(/api.?key|authorization|bearer/i);
  });

  it('rechaza una selección vacía', () => {
    expect(() => buildReusePrompt('', [], options)).toThrow('Selecciona al menos una palabra.');
  });

  it('genera una misión libre sin fingir que existe un texto original', () => {
    const vocabulary = prepareReuseCandidates([record('理解')]);
    const prompt = buildReusePrompt('', vocabulary, options);
    expect(prompt).toContain('Misión libre: no se incluyó un texto de referencia');
    expect(prompt).toContain('Elige un tema completamente nuevo');
    expect(prompt).not.toContain('CONTROL DE DISTANCIA CONCEPTUAL');
    expect(prompt).not.toContain('tabla de distancia conceptual');
  });

  it('crea un análisis lingüístico fiel sin pedir una obra nueva', () => {
    const vocabulary = prepareReuseCandidates([record('理解')], parsed);
    const prompt = buildReusePrompt('我们理解世界。', vocabulary, { ...options, workType: 'linguistic-analysis' }, 'Tema');
    expect(prompt).toContain('sesión derivada de análisis lingüístico');
    expect(prompt).toContain('No inventes una historia, un argumento ni un tema nuevo');
    expect(prompt).toContain('estructura semántica');
    expect(prompt).toContain('estructura gramatical y sintáctica');
    expect(prompt).toContain('vocabulario crucial y avanzado');
    expect(prompt).toContain('<texto_referencia>\n我们理解世界。\n</texto_referencia>');
    expect(prompt).not.toContain('CONTROL DE DISTANCIA CONCEPTUAL');
  });

  it('exige un texto de referencia para el análisis lingüístico', () => {
    const vocabulary = prepareReuseCandidates([record('理解')]);
    expect(() => buildReusePrompt('', vocabulary, { ...options, workType: 'linguistic-analysis' })).toThrow(/necesita una sesión/);
  });

  it('genera una reflexión en tercera persona, solo en chino y sin glosario', () => {
    const vocabulary = prepareReuseCandidates([record('理解')], parsed);
    const prompt = buildReusePrompt('我们理解世界。', vocabulary, { ...options, workType: 'third-person-analysis' }, '人生焦虑·续作');
    expect(prompt).toContain('«人生焦虑·续作»');
    expect(prompt).toContain('ideas centrales');
    expect(prompt).toContain('dirígete directamente al lector con 你');
    expect(prompt).toContain('voz cercana, íntima, personal y comunicativa');
    expect(prompt).toContain('Un comentario completo en chino simplificado');
    expect(prompt).not.toContain('VOCABULARIO DE INTERÉS');
    expect(prompt).not.toContain('Una traducción española después');
  });

  it('rechaza más de 60 palabras sin eliminarlas silenciosamente', () => {
    const vocabulary = Array.from({ length: 61 }, (_, index) => ({ word: `词${index}`, pinyin: '', meaning: '', inSourceText: false, interestScore: 0 }));
    expect(() => buildReusePrompt('', vocabulary, options)).toThrow('Selecciona como máximo 60 palabras.');
  });
});
