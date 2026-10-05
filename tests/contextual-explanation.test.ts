import { describe, expect, it } from 'vitest';
import { buildContextualExplanationPrompt, parseContextualExplanation } from '../src/domain/contextual-explanation';

const raw = {
  naturalMeaningEs: 'Finalmente tendremos que aceptar esta realidad.',
  explanationZh: '这句话不是单纯预测未来。终将把结果放到时间发展的终点，不得不则明确指出届时缺少其他选择。两者结合后，语气比普通的将会更沉重，但这种宿命感来自整个搭配，不能全部归到终将一个词上。说话人还暗示当前存在抵抗或否认，不过这属于语境推断，而不是终将固定包含的意义。',
  stableVsContextEs: '终将 expresa un resultado eventual; la falta de alternativa procede principalmente de 不得不 y del contexto.',
  connections: [{ expression: '终将不得不', explanationEs: 'Combina desenlace futuro con ausencia de alternativa.' }],
  contrasts: [{ alternative: '将会', differenceEs: 'Predice el futuro con menos sensación de desenlace acumulado.' }],
  targetAnalysis: { word: '终将', contextualMeaningEs: 'finalmente llegará a suceder', roleEs: 'adverbio prospectivo', contributionEs: 'sitúa la aceptación como desenlace de un proceso' },
};

describe('contextual explanation', () => {
  it('construye un prompt que separa significado estable e inferencia', () => {
    const prompt = buildContextualExplanationPrompt('我们终将不得不接受这样一个现实。', '终将');
    expect(prompt).toContain('<fragmento>\n我们终将不得不接受这样一个现实。\n</fragmento>');
    expect(prompt).toContain('明确区分');
    expect(prompt).toContain('不要把一种有感染力的解读说成词语永远固定的含义');
    expect(prompt).toContain('原句会失去什么语感、画面或强调重点');
    expect(prompt).toContain('最多一个');
    expect(prompt).toContain('生理、历史和社会因果关系');
    expect(prompt).toContain('“终将”');
  });

  it('valida una explicación ligada exactamente a la palabra elegida', () => {
    const result = parseContextualExplanation(raw, { fragment: '我们终将不得不接受这样一个现实。', targetWord: '终将', model: 'qwen', generatedAt: '2026-09-30T00:00:00.000Z' });
    expect(result.targetAnalysis?.word).toBe('终将');
    expect(result.connections).toHaveLength(1);
    expect(result.generation.model).toBe('qwen');
    expect(result.generation.promptVersion).toBe(2);
  });

  it('rechaza una palabra distinta y exige null para el análisis general', () => {
    expect(() => parseContextualExplanation({ ...raw, targetAnalysis: { ...raw.targetAnalysis, word: '不得不' } }, { fragment: 'texto', targetWord: '终将', model: 'qwen' })).toThrow('no corresponde');
    expect(() => parseContextualExplanation(raw, { fragment: 'texto', targetWord: null, model: 'qwen' })).toThrow('no fue solicitada');
  });
});
