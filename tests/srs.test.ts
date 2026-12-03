import { describe, expect, it } from 'vitest';
import type { WordRecord } from '../src/domain/enrichment';
import { buildReviewQueue, DEFAULT_SRS_SETTINGS, normalizeSrsSettings, reviewReason, reviewRowInfo, type SrsCardRecord } from '../src/domain/srs';
import { previewReviewIntervals } from '../src/services/srs';

const now = new Date('2026-09-03T12:00:00.000Z');

function word(wordValue: string, overrides: Partial<WordRecord> = {}): WordRecord {
  return { version: 2, word: wordValue, pinyin: '', meaning: '', firstSeenAt: '2026-09-01T12:00:00.000Z', lastSeenAt: '2026-09-02T12:00:00.000Z', tapCount: 1, longPressCount: 0, insightGenerationCount: 0, audioPlayCount: 0, interestScore: 1, favorite: false, tags: [], collectionStatus: 'active', partOfSpeech: [], semanticTags: [], relatedWords: [], hasInsight: false, hasAudio: false, sessionIds: [], ...overrides };
}

function card(wordValue: string, overrides: Partial<SrsCardRecord> = {}): SrsCardRecord {
  return { version: 1, word: wordValue, enrolledAt: '2026-09-01T12:00:00.000Z', active: true, card: { due: '2026-09-03T10:00:00.000Z', stability: 0, difficulty: 0, elapsedDays: 0, scheduledDays: 0, learningSteps: 0, reps: 0, lapses: 0, state: 0 }, ...overrides };
}

describe('cola de repaso SRS', () => {
  it('incluye solamente tarjetas activas, vencidas y con palabra activa', () => {
    const cards = [card('甲'), card('乙', { active: false }), card('丙', { card: { ...card('丙').card, due: '2026-09-04T12:00:00.000Z' } }), card('丁')];
    const records = [word('甲'), word('乙'), word('丙'), word('丁', { collectionStatus: 'archived' })];
    expect(buildReviewQueue(cards, records, DEFAULT_SRS_SETTINGS, now).map((item) => item.word)).toEqual(['甲']);
  });

  it('filtra por favoritos, etiquetas y fecha de incorporación', () => {
    const cards = [card('新'), card('旧'), card('签')];
    const records = [word('新', { favorite: true }), word('旧', { firstSeenAt: '2026-06-01T00:00:00.000Z' }), word('签', { tags: ['trabajo'] })];
    expect(buildReviewQueue(cards, records, { ...DEFAULT_SRS_SETTINGS, group: 'favorites' }, now).map((item) => item.word)).toEqual(['新']);
    expect(buildReviewQueue(cards, records, { ...DEFAULT_SRS_SETTINGS, group: 'tag:trabajo' }, now).map((item) => item.word)).toEqual(['签']);
    expect(buildReviewQueue(cards, records, { ...DEFAULT_SRS_SETTINGS, group: 'recent:7d' }, now).map((item) => item.word).sort()).toEqual(['新', '签']);
  });

  it('respeta interés, límite de sesión y explica por qué aparece', () => {
    const cards = [card('低'), card('高')];
    const records = [word('低', { interestScore: 2 }), word('高', { interestScore: 9, tags: ['clave'] })];
    const queue = buildReviewQueue(cards, records, { ...DEFAULT_SRS_SETTINGS, order: 'interest', sessionSize: 5 }, now);
    expect(queue.map((item) => item.word)).toEqual(['高', '低']);
    expect(reviewReason(queue[0], records[1], now)).toBe('Nueva · clave');
  });

  it('normaliza preferencias dañadas antes de usarlas o restaurarlas', () => {
    expect(normalizeSrsSettings({ group: 'tag:', requestRetention: 2, sessionSize: 20 })).toEqual({ ...DEFAULT_SRS_SETTINGS, sessionSize: 20 });
  });

  it('calcula intervalos visibles coherentes con la calificación guardada', () => {
    const intervals = previewReviewIntervals(card('学'), DEFAULT_SRS_SETTINGS, now);
    expect(intervals.again).toBe(60_000);
    expect(intervals.hard).toBeGreaterThan(intervals.again);
    expect(intervals.good).toBeGreaterThan(intervals.hard);
    expect(intervals.easy).toBeGreaterThan(86_400_000);
  });
});

describe('estado de repaso para la lista', () => {
  const nowMs = now.getTime();
  const scheduled = (due: string, reps = 3) => card('词', { card: { ...card('词').card, due, reps } });

  it('marca como nueva y urgente una tarjeta sin revisiones', () => {
    expect(reviewRowInfo(scheduled('2026-09-03T10:00:00.000Z', 0), nowMs)).toMatchObject({ tone: 'new', label: 'Nueva', urgent: true, railTone: 2 });
  });

  it('distingue vence hoy de atrasada', () => {
    expect(reviewRowInfo(scheduled('2026-09-03T10:00:00.000Z'), nowMs)).toMatchObject({ tone: 'due', label: 'Hoy', urgent: true, railTone: 2 });
    expect(reviewRowInfo(scheduled('2026-08-31T12:00:00.000Z'), nowMs)).toMatchObject({ tone: 'overdue', label: 'Hace 3 d', urgent: true, railTone: 1 });
  });

  it('etiqueta los próximos vencimientos en minutos, horas o días', () => {
    expect(reviewRowInfo(scheduled('2026-09-03T12:40:00.000Z'), nowMs)).toMatchObject({ tone: 'scheduled', label: 'En 40 min', urgent: true, railTone: 2 });
    expect(reviewRowInfo(scheduled('2026-09-06T12:00:00.000Z'), nowMs)).toMatchObject({ tone: 'scheduled', label: 'En 3 d', urgent: false, railTone: 3 });
    expect(reviewRowInfo(scheduled('2026-10-03T12:00:00.000Z'), nowMs)).toMatchObject({ tone: 'scheduled', label: 'En 30 d', urgent: false, railTone: 4 });
  });

  it('no rompe con una fecha de vencimiento inválida', () => {
    expect(reviewRowInfo(scheduled('fecha-rota'), nowMs)).toMatchObject({ tone: 'unknown', label: 'Sin fecha', urgent: false, railTone: 0 });
  });
});
