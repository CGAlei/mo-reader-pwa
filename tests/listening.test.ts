import { describe, expect, it } from 'vitest';
import type { WordRecord } from '../src/domain/enrichment';
import { buildAdaptiveListeningPlan, buildExposureSummaries, buildListeningQueue, buildSessionListeningQueue, coverageRatio, DEFAULT_LISTENING_SETTINGS, isExposureDue, listeningAvailableAt, mergeCoverageRanges } from '../src/domain/listening';
import type { ListeningExposureEvent } from '../src/domain/listening';

function record(word: string, overrides: Partial<WordRecord> = {}): WordRecord {
  return {
    version: 2,
    word,
    pinyin: word,
    meaning: word,
    firstSeenAt: '2026-09-01T00:00:00.000Z',
    lastSeenAt: '2026-09-06T00:00:00.000Z',
    tapCount: 0,
    longPressCount: 0,
    insightGenerationCount: 0,
    audioPlayCount: 0,
    interestScore: 0,
    favorite: false,
    tags: [],
    collectionStatus: 'active',
    partOfSpeech: [],
    semanticTags: [],
    relatedWords: [],
    hasInsight: true,
    hasAudio: true,
    sessionIds: [],
    ...overrides,
  };
}

describe('cola de escucha', () => {
  it('crea la escucha previa con palabras activas de la sesión, sin duplicados y en orden textual', () => {
    const records = [record('学习'), record('中国'), record('忽略', { collectionStatus: 'ignored' }), record('静音', { hasAudio: false }), record('外部')];
    const queue = buildSessionListeningQueue(['中国', '学习', '中国', '静音', '忽略'], records);
    expect(queue.map((item) => item.word)).toEqual(['中国', '学习']);
  });

  it('devuelve una cola previa vacía cuando la sesión no cruza Mis palabras con audio', () => {
    expect(buildSessionListeningQueue(['陌生'], [record('别的词')])).toEqual([]);
  });

  it('incluye únicamente palabras activas con audio y respeta favoritos', () => {
    const records = [record('甲'), record('乙', { favorite: true }), record('丙', { hasAudio: false }), record('丁', { collectionStatus: 'archived', favorite: true })];
    const queue = buildListeningQueue(records, { ...DEFAULT_LISTENING_SETTINGS, group: 'favorites', period: 'all', sessionSize: 0 });
    expect(queue.map((item) => item.word)).toEqual(['乙']);
  });

  it('permite escuchar archivadas y filtrar por etiqueta', () => {
    const records = [record('甲', { tags: ['noche'] }), record('乙', { collectionStatus: 'archived' })];
    expect(buildListeningQueue(records, { ...DEFAULT_LISTENING_SETTINGS, group: 'tag:noche', period: 'all' }).map((item) => item.word)).toEqual(['甲']);
    expect(buildListeningQueue(records, { ...DEFAULT_LISTENING_SETTINGS, group: 'archived', period: 'all' }).map((item) => item.word)).toEqual(['乙']);
  });

  it('limita la cantidad sin depender de tarjetas SRS', () => {
    const queue = buildListeningQueue([record('甲'), record('乙')], { ...DEFAULT_LISTENING_SETTINGS, period: 'all', sessionSize: 10 });
    expect(queue).toHaveLength(2);
  });

  it('mantiene el orden aleatorio diario estable', () => {
    const records = [record('甲'), record('乙'), record('丙'), record('丁')];
    const settings = { ...DEFAULT_LISTENING_SETTINGS, order: 'random' as const, period: 'all' as const, sessionSize: 0 as const };
    const first = buildListeningQueue(records, settings, '2026-09-07').map((item) => item.word);
    const second = buildListeningQueue(records, settings, '2026-09-07').map((item) => item.word);
    expect(first).toEqual(second);
  });

  it('ofrece un modo adaptativo sin exigir una tarjeta SRS', () => {
    const settings = { ...DEFAULT_LISTENING_SETTINGS, order: 'adaptive' as const, period: 'all' as const, sessionSize: 0 as const };
    const queue = buildListeningQueue([record('甲'), record('乙'), record('丙')], settings, '2026-09-07', new Date('2026-09-07T00:00:00.000Z'));
    expect(queue).toHaveLength(3);
  });

  it('programa el reencuentro de una palabra completada después de un día', () => {
    const event: ListeningExposureEvent = {
      version: 1, id: 'exposure-1', word: '甲',
      startedAt: '2026-09-01T10:00:00.000Z', endedAt: '2026-09-01T10:01:00.000Z',
      listenedMs: 60_000, durationMs: 60_000, completionRatio: 1, cause: 'completed',
    };
    const summary = buildExposureSummaries([event]).get('甲');
    expect(isExposureDue(summary, new Date('2026-09-01T23:59:59.000Z'))).toBe(false);
    expect(isExposureDue(summary, new Date('2026-09-02T10:01:00.000Z'))).toBe(true);
  });

  it('avanza como máximo un escalón por día y suma cobertura sin duplicarla', () => {
    const events: ListeningExposureEvent[] = [
      { version: 1, id: 'a', word: '甲', startedAt: '2026-09-01T10:00:00.000Z', endedAt: '2026-09-01T10:00:30.000Z', listenedMs: 30_000, durationMs: 60_000, completionRatio: 0.5, cause: 'interruption', coveredRanges: [[0, 30]] },
      { version: 1, id: 'b', word: '甲', startedAt: '2026-09-01T11:00:00.000Z', endedAt: '2026-09-01T11:00:30.000Z', listenedMs: 30_000, durationMs: 60_000, completionRatio: 0.5, cause: 'completed', coveredRanges: [[30, 60]] },
      { version: 1, id: 'c', word: '甲', startedAt: '2026-09-01T12:00:00.000Z', endedAt: '2026-09-01T12:01:00.000Z', listenedMs: 60_000, durationMs: 60_000, completionRatio: 1, cause: 'completed', coveredRanges: [[0, 60]] },
    ];
    const summary = buildExposureSummaries(events).get('甲');
    expect(summary?.scheduleStep).toBe(1);
    expect(summary?.nextDueAt).toBe('2026-09-02T12:01:00.000Z');
    expect(coverageRatio(mergeCoverageRanges([[0, 30], [20, 40]]), 60_000)).toBeCloseTo(2 / 3);
  });

  it('posterga una exposición completa y no la reintroduce para rellenar Todas', () => {
    const event: ListeningExposureEvent = { version: 1, id: 'done', word: '甲', startedAt: '2026-09-07T10:00:00.000Z', endedAt: '2026-09-07T10:01:00.000Z', listenedMs: 60_000, durationMs: 60_000, completionRatio: 1, cause: 'completed' };
    const settings = { ...DEFAULT_LISTENING_SETTINGS, order: 'adaptive' as const, period: 'all' as const, sessionSize: 0 as const };
    const queue = buildListeningQueue([record('甲'), record('乙')], settings, 'session-2', new Date('2026-09-07T11:00:00.000Z'), [event]);
    expect(queue.map((item) => item.word)).toEqual(['乙']);
  });

  it('permite omitir el descanso únicamente cuando se solicita explícitamente', () => {
    const event: ListeningExposureEvent = { version: 1, id: 'resting', word: '甲', startedAt: '2026-09-07T10:00:00.000Z', endedAt: '2026-09-07T10:01:00.000Z', listenedMs: 60_000, durationMs: 60_000, completionRatio: 1, cause: 'completed' };
    const settings = { ...DEFAULT_LISTENING_SETTINGS, order: 'adaptive' as const, period: 'all' as const, sessionSize: 0 as const };
    const normal = buildAdaptiveListeningPlan([record('甲')], settings, 'normal', new Date('2026-09-07T11:00:00.000Z'), [event]);
    const override = buildAdaptiveListeningPlan([record('甲')], settings, 'override', new Date('2026-09-07T11:00:00.000Z'), [event], [], true);
    expect(normal).toEqual([]);
    expect(override).toHaveLength(1);
    expect(override[0].reason).toBe('Descanso omitido manualmente');
    expect(listeningAvailableAt(buildExposureSummaries([event]).get('甲'))).toBe(Date.parse('2026-09-08T10:01:00.000Z'));
  });

  it('aplica cooldown a un salto y lo recupera después', () => {
    const event: ListeningExposureEvent = { version: 1, id: 'skip', word: '甲', startedAt: '2026-09-07T10:00:00.000Z', endedAt: '2026-09-07T10:01:00.000Z', listenedMs: 18_000, durationMs: 60_000, completionRatio: 0.3, cause: 'manual-skip' };
    const settings = { ...DEFAULT_LISTENING_SETTINGS, order: 'adaptive' as const, period: 'all' as const, sessionSize: 0 as const };
    expect(buildListeningQueue([record('甲')], settings, 'soon', new Date('2026-09-07T10:20:00.000Z'), [event])).toEqual([]);
    expect(buildListeningQueue([record('甲')], settings, 'later', new Date('2026-09-07T10:31:00.000Z'), [event])).toHaveLength(1);
  });

  it('diversifica vecinos semánticos con MMR', () => {
    const records = [
      record('安稳', { pinyin: 'ān wěn', semanticTags: ['estado'], favorite: true, interestScore: 10 }),
      record('稳定', { pinyin: 'wěn dìng', semanticTags: ['estado'], favorite: true, interestScore: 10 }),
      record('安心', { pinyin: 'ān xīn', semanticTags: ['estado'], favorite: true, interestScore: 10 }),
      record('财政', { pinyin: 'cái zhèng', semanticTags: ['economía'], favorite: true, interestScore: 10 }),
    ];
    const settings = { ...DEFAULT_LISTENING_SETTINGS, order: 'adaptive' as const, period: 'all' as const, sessionSize: 0 as const };
    const plan = buildAdaptiveListeningPlan(records, settings, 'diverse', new Date('2026-09-07T12:00:00.000Z'));
    expect(plan).toHaveLength(4);
    expect(plan[1].record.word).toBe('财政');
  });
});
