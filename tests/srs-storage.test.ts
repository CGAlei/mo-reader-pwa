import 'fake-indexeddb/auto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { WordRecord } from '../src/domain/enrichment';
import type { DictionaryEntry } from '../src/domain/models';
import type { SrsCardRecord } from '../src/domain/srs';
import { DATABASE_STORES, openMoReaderDatabase } from '../src/services/database';
import { getAllSrsCards, setWordReviewActive } from '../src/services/srs';
import { getAllWordRecords } from '../src/services/word-records';

const DATABASE_NAME = 'mo-reader-pwa';
const ENTRY: DictionaryEntry = { hanzi: '明白', pinyin: 'míngbai', meaning: 'entender', hoverCount: 0 };

function resetDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DATABASE_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => resolve();
  });
}

async function putCard(record: SrsCardRecord): Promise<void> {
  const database = await openMoReaderDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(DATABASE_STORES.srsCards, 'readwrite');
      transaction.objectStore(DATABASE_STORES.srsCards).put(record, record.word);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudo guardar la tarjeta.'));
    });
  } finally {
    database.close();
  }
}

async function putRecord(record: WordRecord): Promise<void> {
  const database = await openMoReaderDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(DATABASE_STORES.wordRecords, 'readwrite');
      transaction.objectStore(DATABASE_STORES.wordRecords).put(record, record.word);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudo guardar la palabra.'));
    });
  } finally {
    database.close();
  }
}

beforeAll(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
    removeItem: (key: string) => { storage.delete(key); },
    clear: () => storage.clear(),
    key: (index: number) => [...storage.keys()][index] ?? null,
    get length() { return storage.size; },
  });
});

afterAll(() => {
  vi.unstubAllGlobals();
});

afterEach(async () => {
  await resetDatabase();
});

describe('setWordReviewActive', () => {
  it('crea la tarjeta y el registro activo cuando la palabra no estaba en la colección', async () => {
    const card = await setWordReviewActive('明白', true, ENTRY);
    expect(card.active).toBe(true);
    expect(card.suspendedAt).toBeUndefined();

    const records = await getAllWordRecords();
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ word: '明白', pinyin: 'míngbai', collectionStatus: 'active' });

    expect(await getAllSrsCards()).toHaveLength(1);
  });

  it('suspende sin borrar el progreso y lo reanuda con la misma tarjeta', async () => {
    const added = await setWordReviewActive('明白', true, ENTRY);
    const reviewed: SrsCardRecord = {
      ...added,
      card: { ...added.card, reps: 3, stability: 9.5, difficulty: 5.2, due: '2026-12-20T10:00:00.000Z' },
    };
    await putCard(reviewed);

    const suspended = await setWordReviewActive('明白', false);
    expect(suspended.active).toBe(false);
    expect(suspended.suspendedAt).toBeTruthy();
    expect(suspended.card).toEqual(reviewed.card);

    const resumed = await setWordReviewActive('明白', true, ENTRY);
    expect(resumed.active).toBe(true);
    expect(resumed.suspendedAt).toBeUndefined();
    expect(resumed.enrolledAt).toBe(added.enrolledAt);
    expect(resumed.card).toEqual(reviewed.card);
    expect(await getAllWordRecords()).toHaveLength(1);
  });

  it('no toca el estado de una palabra archivada al intentar añadirla al repaso', async () => {
    const added = await setWordReviewActive('明白', true, ENTRY);
    const record = (await getAllWordRecords())[0];
    await putRecord({ ...record, collectionStatus: 'archived' });

    await setWordReviewActive('明白', false);
    await setWordReviewActive('明白', true, ENTRY);

    expect((await getAllWordRecords())[0].collectionStatus).toBe('archived');
    expect((await getAllSrsCards())[0].enrolledAt).toBe(added.enrolledAt);
  });
});
