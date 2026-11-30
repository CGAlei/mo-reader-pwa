import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEFAULT_AI_SETTINGS, EMPTY_AI_SECRETS } from '../src/domain/enrichment';
import { InteractScreen } from '../src/components/InteractScreen';
import { annotateDiff, diffText, isPunctuationOnly, tokenizeWithLayers, tokenizeWithVocabulary, vocabularyWordsIn } from '../src/domain/interact-diff';
import { INTERACT_ROLE_LABELS, normalizeInteractCorrection, normalizeInteractThread, parseInteractCorrection, parseInteractReply } from '../src/domain/interact';

function reconstruct(segments: ReturnType<typeof diffText>, kinds: Array<'equal' | 'insert' | 'delete'>): string {
  return segments.filter((segment) => kinds.includes(segment.kind)).map((segment) => segment.text).join('');
}

describe('diffText', () => {
  it('reconstruye ambos textos con los mismos tramos', () => {
    const pairs: Array<[string, string]> = [
      ['我昨天去公园，天气很好，我们吃饭。', '我昨天去了公园，天气很好，我们去吃饭了。'],
      ['我喜欢学习中文', '我很喜欢学习中文。'],
      ['他吃了苹果', '他吃苹果'],
      ['', '你好'],
      ['你好', ''],
    ];
    for (const [before, after] of pairs) {
      const segments = diffText(before, after);
      expect(reconstruct(segments, ['equal', 'insert'])).toBe(after);
      expect(reconstruct(segments, ['equal', 'delete'])).toBe(before);
    }
  });
});

describe('annotateDiff', () => {
  it('marca solo lo agregado y deja plano lo que ya estaba', () => {
    const segments = annotateDiff(diffText('我昨天去公园。', '我昨天去了公园。'), [{ op: 'insert', original: '', replacement: '了', kind: 'aspect', editClass: 'fix', why: 'acción terminada' }]);
    expect(segments.filter((segment) => segment.kind === 'insert').every((segment) => segment.editIndex === 0)).toBe(true);
    expect(segments.filter((segment) => segment.kind === 'equal').every((segment) => segment.editIndex === null)).toBe(true);
  });

  it('vincula un reemplazo con su tramo', () => {
    const segments = annotateDiff(diffText('解释仇汉字。', '解释“仇”字。'), [{ op: 'replace', original: '仇汉字', replacement: '“仇”字', kind: 'structure', editClass: 'fix', why: 'sintagma' }]);
    expect(segments.some((segment) => segment.kind === 'insert' && segment.editIndex === 0)).toBe(true);
  });

  it('no inventa vínculos cuando no hay coincidencia', () => {
    const segments = annotateDiff(diffText('我吃饭', '我吃了饭'), [{ op: 'insert', original: '', replacement: '过', kind: 'aspect', editClass: 'fix', why: 'sin coincidencia' }]);
    expect(segments.every((segment) => segment.editIndex === null)).toBe(true);
  });
});

describe('tokenizeWithVocabulary', () => {
  it('prioriza la palabra más larga del vocabulario', () => {
    const tokens = tokenizeWithVocabulary('我喜欢中国电影', new Set(['中国', '电影', '中国电影', '喜欢']));
    const known = tokens.filter((token) => token.known).map((token) => token.text);
    expect(known).toContain('中国电影');
    expect(known).toContain('喜欢');
  });

  it('devuelve el texto completo sin perder caracteres', () => {
    const text = '我昨天去公园，天气很好。';
    const tokens = tokenizeWithVocabulary(text, new Set(['昨天', '公园']));
    expect(tokens.map((token) => token.text).join('')).toBe(text);
  });

  it('extrae palabras de la biblioteca sin repetir', () => {
    expect(vocabularyWordsIn('仇人和汉字，仇人。', new Set(['仇人', '汉字']))).toEqual(['仇人', '汉字']);
  });
});

describe('tokenizeWithLayers', () => {
  it('prioriza la colección y después el diccionario', () => {
    const tokens = tokenizeWithLayers('好，尽管再造句谈天气。', new Set(['尽管']), new Set(['尽管如此', '尽管', '造句', '天气', '再']));
    expect(tokens.filter((token) => token.known).map((token) => token.text)).toEqual(['尽管']);
    expect(tokens.filter((token) => token.inDictionary).map((token) => token.text)).toEqual(['尽管', '再', '造句', '天气']);
  });

  it('no deja que un compuesto del diccionario absorba una palabra guardada', () => {
    const tokens = tokenizeWithLayers('尽管如此', new Set(['尽管']), new Set(['尽管如此', '尽管']));
    expect(tokens[0]).toMatchObject({ text: '尽管', known: true, inDictionary: true });
    expect(tokens[1]).toMatchObject({ text: '如此', known: false, inDictionary: false });
  });

  it('marca el diccionario sin marcarlo como colección', () => {
    const tokens = tokenizeWithLayers('造句', new Set(), new Set(['造句']));
    expect(tokens[0]).toMatchObject({ text: '造句', known: false, inDictionary: true });
  });
});

describe('parseInteractCorrection', () => {
  const base = {
    intent: 'instruction',
    variants: [
      { id: 'clear', label: '简洁自然', text: '解释“仇人”中“仇”字的含义。', pinyin: '', edits: [{ op: 'insert', original: '', replacement: '中', kind: 'structure', class: 'fix', why: 'une 仇人 y 仇字' }] },
      { id: 'formal', label: '书面正式', text: '对“仇人”一词中“仇”字加以解释。', pinyin: '', edits: [] },
      { id: 'formal', label: '书面正式', text: '对“仇人”一词中“仇”字加以解释。', pinyin: '', edits: [] },
      { id: 'academic', label: '学术严谨', text: '阐释“仇人”中“仇”字的字义。', pinyin: '', edits: [] },
      { id: 'spoken', label: '口语随意', text: '解释一下“仇人”里“仇”这个字的意思。', pinyin: '', edits: [] },
    ],
  };

  it('acepta cuatro variantes y descarta duplicados', () => {
    const parsed = parseInteractCorrection(base);
    expect(parsed.intent).toBe('instruction');
    expect(parsed.variants).toHaveLength(4);
    expect(parsed.variants[0].edits[0].editClass).toBe('fix');
  });

  it('descarta ediciones incompletas o contradictorias', () => {
    const parsed = parseInteractCorrection({
      intent: 'practice',
      variants: [{
        id: 'clear',
        label: '简洁自然',
        text: '你好。',
        pinyin: '',
        edits: [
          { op: 'insert', original: '', replacement: '', kind: 'missing', class: 'fix', why: '' },
          { op: 'replace', original: '你', replacement: '你', kind: 'wrong_word', class: 'fix', why: '' },
        ],
      }],
    });
    expect(parsed.variants[0].edits).toHaveLength(0);
  });

  it('rechaza una corrección sin variantes válidas', () => {
    expect(() => parseInteractCorrection({ intent: 'practice', variants: [] })).toThrow();
  });

  it('convierte una corrección antigua en una variante', () => {
    const parsed = normalizeInteractCorrection({
      corrected: '我去了公园。',
      pinyin: '',
      reasons: [{ kind: 'aspect', title: 'Falta 了', detail: 'acción terminada', original: '', suggestion: '了' }],
    });
    expect(parsed?.version).toBe(2);
    expect(parsed?.variants).toHaveLength(1);
    expect(parsed?.variants[0].edits[0]).toMatchObject({ op: 'insert', replacement: '了', editClass: 'fix' });
  });
});

describe('normalizeInteractThread', () => {
  it('convierte turnos pendientes y correcciones antiguas al reabrir', () => {
    const thread = normalizeInteractThread({
      id: 't1',
      severity: 'normal',
      role: 'teacher',
      turns: [{
        id: 'x',
        createdAt: '2026-01-01T00:00:00.000Z',
        input: '你好',
        severity: 'normal',
        status: 'pending',
        correction: { corrected: '你好。', pinyin: '', reasons: [] },
      }],
    });
    expect(thread?.role).toBe('teacher');
    expect(thread?.turns[0].status).toBe('error');
    expect(thread?.turns[0].correction?.version).toBe(2);
  });

  it('conserva los modelos que generaron cada turno', () => {
    const thread = normalizeInteractThread({
      id: 't2',
      severity: 'normal',
      role: 'chat',
      turns: [{
        id: 'x',
        createdAt: '2026-01-01T00:00:00.000Z',
        input: '你好',
        severity: 'normal',
        status: 'ready',
        generation: { correctionModel: 'tencent/hy3', replyModel: 'moonshotai/kimi-k2.6', replyVariantId: 'clear', regeneratedAt: '2026-01-01T00:01:00.000Z' },
      }],
    });
    expect(thread?.turns[0].generation).toEqual({
      correctionModel: 'tencent/hy3',
      replyModel: 'moonshotai/kimi-k2.6',
      replyVariantId: 'clear',
      regeneratedAt: '2026-01-01T00:01:00.000Z',
    });
  });
});

describe('InteractScreen', () => {
  it('renderiza el estado inicial sin lanzar errores', () => {
    const html = renderToString(createElement(InteractScreen, {
      records: [],
      dictionary: new Map(),
      dueWords: new Set<string>(),
      settings: DEFAULT_AI_SETTINGS,
      secrets: EMPTY_AI_SECRETS,
      onBack: () => undefined,
      onOpenWord: () => undefined,
      onOpenSettings: () => undefined,
    }));
    expect(html).toContain('Escribir y conversar');
    expect(html).toContain('Suave');
    expect(html).toContain('Profesor');
  });
});

describe('diagnóstico y variantes incompletas', () => {
  const source = '解释仇人的仇汉字，采用带有章法的逻辑思维去推断。';
  const issue = { kind: 'structure', fragment: '仇汉字', why: 'sintagma inválido', class: 'fix' };

  it('descarta la variante que todavía conserva un error diagnosticado', () => {
    const parsed = parseInteractCorrection({
      intent: 'instruction',
      issues: [issue],
      variants: [
        { id: 'clear', label: '简洁自然', text: '解释仇人的仇汉字，用有条理的逻辑推断。', pinyin: '', edits: [] },
        { id: 'formal', label: '书面正式', text: '解释“仇人”中“仇”字的含义。', pinyin: '', edits: [] },
      ],
    }, source);
    expect(parsed.variants.map((variant) => variant.id)).toEqual(['formal']);
    expect(parsed.variants[0].unresolved).toBeUndefined();
  });

  it('no descarta por un problema de estilo', () => {
    const parsed = parseInteractCorrection({
      intent: 'instruction',
      issues: [{ kind: 'register', fragment: '推推看', why: 'oral', class: 'style' }],
      variants: [
        { id: 'spoken', label: '口语随意', text: '用有点条理的逻辑去推推看。', pinyin: '', edits: [] },
      ],
    }, source);
    expect(parsed.variants).toHaveLength(1);
    expect(parsed.variants[0].unresolved).toBeUndefined();
  });

  it('ignora un problema que no existe en el texto original', () => {
    const parsed = parseInteractCorrection({
      intent: 'practice',
      issues: [{ kind: 'other', fragment: '不存在的片段', why: 'inventado', class: 'fix' }],
      variants: [{ id: 'clear', label: '简洁自然', text: '你好。', pinyin: '', edits: [] }],
    }, '你好');
    expect(parsed.issues).toHaveLength(0);
    expect(parsed.variants).toHaveLength(1);
  });

  it('si todas fallan, conserva las variantes con la advertencia', () => {
    const parsed = parseInteractCorrection({
      intent: 'instruction',
      issues: [issue],
      variants: [
        { id: 'clear', label: '简洁自然', text: '解释仇人的仇汉字。', pinyin: '', edits: [] },
        { id: 'formal', label: '书面正式', text: '请解释仇人的仇汉字。', pinyin: '', edits: [] },
      ],
    }, source);
    expect(parsed.variants).toHaveLength(2);
    expect(parsed.variants[0].unresolved).toEqual(['仇汉字']);
    expect(parsed.variants[1].unresolved).toEqual(['仇汉字']);
  });
});

describe('concordancia de clasificación', () => {
  it('propaga fix al mismo error aunque otra variante lo marque como estilo', () => {
    const parsed = parseInteractCorrection({
      intent: 'practice',
      issues: [],
      variants: [
        {
          id: 'clear',
          label: '简洁自然',
          text: '思绪让我们与现实渐行渐远。',
          pinyin: '',
          edits: [{ op: 'replace', original: '离得现实越来越远', replacement: '与现实渐行渐远', kind: 'collocation', class: 'style', why: '' }],
        },
        {
          id: 'formal',
          label: '书面正式',
          text: '思绪使我们离现实越来越远。',
          pinyin: '',
          edits: [{ op: 'replace', original: '离得现实', replacement: '离现实', kind: 'structure', class: 'fix', why: '' }],
        },
      ],
    }, '思绪让我们离得现实越来越远。');
    expect(parsed.variants[0].edits[0].editClass).toBe('fix');
    expect(parsed.variants[1].edits[0].editClass).toBe('fix');
  });

  it('mantiene estilo cuando ninguna variante lo marca como error', () => {
    const parsed = parseInteractCorrection({
      intent: 'practice',
      issues: [],
      variants: [
        {
          id: 'formal',
          label: '书面正式',
          text: '人类最大的缺陷在于思考。',
          pinyin: '',
          edits: [{ op: 'replace', original: '毛病', replacement: '缺陷', kind: 'register', class: 'style', why: '' }],
        },
      ],
    }, '人类最大的毛病在于思考。');
    expect(parsed.variants[0].edits[0].editClass).toBe('style');
  });
});


describe('respuesta', () => {
  it('parsea la respuesta y su traducción', () => {
    const reply = parseInteractReply({
      zh: '仇字由人和九组成，本义是匹配。',
      es: 'El carácter 仇 se compone de 人 y 九; su sentido original era emparejar.',
      challengeZh: 'ignorado',
    });
    expect(reply.zh).toContain('仇字');
    expect(reply.es).toContain('仇');
    expect('challengeZh' in reply).toBe(false);
  });

  it('renombra el rol Examinador a Práctica', () => {
    expect(INTERACT_ROLE_LABELS.examiner).toBe('Práctica');
  });
});

describe('puntuación', () => {
  it('distingue puntuación de contenido', () => {
    expect(isPunctuationOnly('。')).toBe(true);
    expect(isPunctuationOnly('“”，')).toBe(true);
    expect(isPunctuationOnly('字')).toBe(false);
    expect(isPunctuationOnly('字。')).toBe(false);
  });
});
