import { describe, expect, it } from 'vitest';
import { buildWordMemoryMap, MEMORY_MAX_ALTERNATIVES, MEMORY_MAX_COLLOCATIONS } from '../src/domain/word-memory-map';

const REAL_CARD = '「体面」指人在外表、言行或处境上保持尊严和得体，常带一点社会评价的意味。日常里说「维持体面」「活得体面」，语境中性偏正式，值得记住。更口语的说法有「有面子」「有尊严」，但「体面」更强调外在得体。';

describe('word memory map', () => {
  it('classifies the real card into alternatives and collocations', () => {
    const map = buildWordMemoryMap({ word: '体面', explanationZh: REAL_CARD });
    expect(map.alternatives).toEqual(['有面子', '有尊严']);
    expect(map.collocations).toEqual(['维持体面', '活得体面']);
  });

  it('discards the target word and its decorated variants', () => {
    const map = buildWordMemoryMap({ word: '体面', explanationZh: '「体面」就是「体面这个词」，也说「体面这个词儿」。有时候用「有面子」更自然。' });
    expect(map.alternatives).toEqual(['有面子']);
    expect(map.collocations).toEqual([]);
  });

  it('accepts curly quotes and trims inner punctuation', () => {
    const map = buildWordMemoryMap({ word: '制度', explanationZh: '这里说“制度，”也有人说“规则。”但是“制度”本身更正式。' });
    expect(map.alternatives).toEqual(['规则']);
    expect(map.collocations).toEqual([]);
  });

  it('returns empty lists when there are no quotes', () => {
    expect(buildWordMemoryMap({ word: '体面', explanationZh: '这段话没有任何被标记的表达式，只有普通叙述。' })).toEqual({ alternatives: [], collocations: [] });
  });

  it('uses preferredAlternativeZh as a safety net and deduplicates', () => {
    const map = buildWordMemoryMap({ word: '体面', explanationZh: '日常也说「有面子」。', preferredAlternativeZh: '有面子' });
    expect(map.alternatives).toEqual(['有面子']);
  });

  it('reinforces with alternativesZh while keeping the quote order first', () => {
    const map = buildWordMemoryMap({ word: '体面', explanationZh: '说「有面子」很自然。', alternativesZh: ['有尊严', '体面', '有面子'] });
    expect(map.alternatives).toEqual(['有面子', '有尊严']);
  });

  it('caps both groups and ignores unusable units', () => {
    const tooLong = '这是一个特别长的表达';
    const explanation = `「${tooLong}」「1234」「甲词」「乙词」「丙词」「有面子」「丁词」`;
    const map = buildWordMemoryMap({ word: '体面', explanationZh: explanation });
    expect(map.alternatives).toEqual(['甲词', '乙词', '丙词']);
    expect(map.alternatives).toHaveLength(MEMORY_MAX_ALTERNATIVES);
    expect(map.alternatives).not.toContain(tooLong);
    expect(map.alternatives).not.toContain('1234');
    const collocations = buildWordMemoryMap({ word: '体面', explanationZh: '「维持体面」「活得体面」「讲究体面」「很有体面」' });
    expect(collocations.collocations).toHaveLength(MEMORY_MAX_COLLOCATIONS);
  });

  it('does not treat the target as an alternative when it appears alone', () => {
    const map = buildWordMemoryMap({ word: '体面', explanationZh: '「体面」「体面」「体面」' });
    expect(map.alternatives).toEqual([]);
    expect(map.collocations).toEqual([]);
  });

  it('classifies the screenshot card with curly double quotes', () => {
    const card = '“体面”指人在外表、言行或处境上保持尊严和得体，常带一点社会评价的意味。日常里说“维持体面”“活得体面”，语境中性偏正式，值得记住。更口语的说法有“有面子”“有尊严”，但“体面”更强调外在得体。';
    expect(buildWordMemoryMap({ word: '体面', explanationZh: card })).toEqual({
      alternatives: ['有面子', '有尊严'],
      collocations: ['维持体面', '活得体面'],
    });
  });

  it('accepts single curly quotes', () => {
    const map = buildWordMemoryMap({ word: '制度', explanationZh: '口语里也说‘规则’，不过‘制度’更正式。' });
    expect(map.alternatives).toEqual(['规则']);
  });

  it('splits fallback alternatives by common separators', () => {
    const map = buildWordMemoryMap({ word: '制度', explanationZh: '', preferredAlternativeZh: '规则/体制、机制' });
    expect(map.alternatives).toEqual(['规则', '体制', '机制']);
  });

  it('uses alternativesZh even without quotes', () => {
    const map = buildWordMemoryMap({ word: '制度', explanationZh: '这段没有引号。', alternativesZh: ['规则、体制', '机制'] });
    expect(map.alternatives).toEqual(['规则', '体制', '机制']);
  });

  it('returns nothing for an empty word', () => {
    expect(buildWordMemoryMap({ word: '  ', explanationZh: REAL_CARD })).toEqual({ alternatives: [], collocations: [] });
  });
});

describe('single alternative card', () => {
  it('extracts 执着 for 执念', () => {
    const card = '“执念”指的是一种强烈的执着或固执的想法，常用于形容人们对某种信念或目标的过度追求。在日常生活中，我们会说某人对某个理想或过去的事情有执念，通常带有负面含义，暗示这种执着可能影响到生活的其他方面。这个词在现代汉语中较为常见，值得记忆。可以用“执着”作为近义词，但“执念”更强调一种心理状态。';
    expect(buildWordMemoryMap({ word: '执念', explanationZh: card })).toEqual({ alternatives: ['执着'], collocations: [] });
  });
});

describe('real card corpus', () => {
  const cards = [
    {
      word: '制度',
      explanationZh: '“制度”指的是一套被共同遵守的规则和安排，常用来规范组织或社会中的行为。日常里说“建立制度”“完善制度”，语气偏正式。更口语的说法有“规矩”，但“制度”更强调成文和系统性。',
      alternatives: ['规矩'],
      collocations: ['建立制度', '完善制度'],
    },
    {
      word: '体感',
      explanationZh: '“体感”指的是身体直接感受到的温度、湿度或状态，常出现在天气预报里。我们说“体感温度”，强调的是身体实际感觉，而不是仪器读数。也可以说“感觉”，但“体感”更强调身体层面的直接体验。',
      alternatives: ['感觉'],
      collocations: ['体感温度'],
    },
    {
      word: '斩杀线',
      explanationZh: '“斩杀线”原指游戏里可以一击击败对手的血量界限，后来常用来形容某个不可逆的临界点。日常会说“跌破斩杀线”“到了斩杀线”，语气偏网络化。也可以说“死亡线”，但“斩杀线”更强调越过之后就再也回不来的结果。',
      alternatives: ['死亡线'],
      collocations: ['跌破斩杀线', '到了斩杀线'],
    },
  ];

  for (const card of cards) {
    it(`classifies ${card.word}`, () => {
      expect(buildWordMemoryMap({ word: card.word, explanationZh: card.explanationZh })).toEqual({
        alternatives: card.alternatives,
        collocations: card.collocations,
      });
    });
  }
});
