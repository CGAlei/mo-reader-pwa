import 'fake-indexeddb/auto';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InteractThread, InteractTurn } from '../src/domain/interact';
import { DATABASE_STORES, openMoReaderDatabase } from '../src/services/database';
import {
  deleteInteractReasonsForTurn,
  deleteInteractThread,
  getActiveThreadId,
  listInteractReasonLog,
  listInteractThreads,
  loadInteractThread,
  pruneInteractReasonLog,
  pruneOrphanInteractReasons,
  recordInteractReasons,
  saveInteractThread,
  setActiveThreadId,
} from '../src/services/interact-storage';

const DATABASE_NAME = 'mo-reader-pwa';

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
    clear: () => values.clear(),
    key: (index: number) => [...values.keys()][index] ?? null,
    get length() { return values.size; },
  };
}

function turn(id: string, input: string, reply?: string): InteractTurn {
  return {
    id,
    createdAt: '2026-11-28T10:00:00.000Z',
    input,
    severity: 'normal',
    status: 'ready',
    ...(reply ? { reply: { zh: reply, es: '' } } : {}),
  };
}

function thread(id = 't1'): InteractThread {
  return {
    version: 1,
    id,
    title: 'Conversación de prueba',
    createdAt: '2026-11-28T10:00:00.000Z',
    updatedAt: '2026-11-28T10:05:00.000Z',
    severity: 'normal',
    role: 'chat',
    turns: [turn('x1', '尽管下雨'), turn('x2', '他决定去', '他决定去了。')],
  };
}

function resetDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DATABASE_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => resolve();
  });
}

beforeAll(() => {
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('localStorage', memoryStorage());
});

beforeEach(async () => {
  await resetDatabase();
});

describe('interact-storage', () => {
  it('guarda metadatos y turnos por separado, y los recupera completos', async () => {
    await saveInteractThread(thread());

    const list = await listInteractThreads();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: 't1', turnCount: 2, lastMessage: '他决定去了。' });

    const full = await loadInteractThread('t1');
    expect(full?.turns.map((item) => item.input)).toEqual(['尽管下雨', '他决定去']);
    expect(full?.turns[1].reply?.zh).toBe('他决定去了。');
  });

  it('suma tokens y costo de la conversación en los metadatos', async () => {
    const withUsage = thread();
    withUsage.turns[0].generation = {
      correctionUsage: { totalTokens: 100, costUsd: 0.0001 },
      replyUsage: { totalTokens: 50, costUsd: 0.0002, estimated: true },
    };
    await saveInteractThread(withUsage);
    const [meta] = await listInteractThreads();
    expect(meta).toMatchObject({ tokens: 150, turnCount: 2, estimatedCost: true });
    expect(meta.costUsd).toBeCloseTo(0.0003, 6);
    const full = await loadInteractThread('t1');
    expect(full?.turns[0].generation?.replyUsage?.totalTokens).toBe(50);
  });

  it('reemplaza los turnos al volver a guardar y borra la conversación', async () => {
    await saveInteractThread(thread());
    const reduced = thread();
    reduced.turns = [turn('x1', '尽管下雨')];
    await saveInteractThread(reduced);
    expect((await loadInteractThread('t1'))?.turns).toHaveLength(1);

    await deleteInteractThread('t1');
    expect(await listInteractThreads()).toHaveLength(0);
    expect(await loadInteractThread('t1')).toBeNull();
  });

  it('migra una conversación antigua con todos los turnos en un solo registro', async () => {
    const database = await openMoReaderDatabase();
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(DATABASE_STORES.interactThreads, 'readwrite');
      const old = thread('legacy');
      transaction.objectStore(DATABASE_STORES.interactThreads).put({ ...old, schemaVersion: undefined }, old.id);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
    database.close();

    const list = await listInteractThreads();
    expect(list).toHaveLength(1);
    expect(list[0].turnCount).toBe(2);
    const full = await loadInteractThread('legacy');
    expect(full?.turns).toHaveLength(2);
  });

  it('borra solo los patrones del turno regenerado', async () => {
    const reason = { kind: 'aspect' as const, title: 'Falta 了', detail: '', original: '', suggestion: '了' };
    await recordInteractReasons('t1', 'turn1', [reason]);
    await recordInteractReasons('t1', 'turn2', [reason]);
    expect(await listInteractReasonLog()).toHaveLength(2);

    await deleteInteractReasonsForTurn('turn1');
    const log = await listInteractReasonLog();
    expect(log).toHaveLength(1);
    expect(log[0].turnId).toBe('turn2');
  });

  it('borra los patrones de la conversación al eliminarla', async () => {
    await saveInteractThread(thread());
    const reason = { kind: 'aspect' as const, title: 'Falta 了', detail: '', original: '', suggestion: '了' };
    await recordInteractReasons('t1', 'turn1', [reason]);
    await recordInteractReasons('t2', 'turn2', [reason]);
    await deleteInteractThread('t1');
    const log = await listInteractReasonLog();
    expect(log).toHaveLength(1);
    expect(log[0].threadId).toBe('t2');
  });

  it('poda patrones anteriores a la retención', async () => {
    const database = await openMoReaderDatabase();
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(DATABASE_STORES.interactErrorLog, 'readwrite');
      transaction.objectStore(DATABASE_STORES.interactErrorLog).add({ threadId: 'viejo', turnId: 'viejo', kind: 'aspect', title: 'viejo', createdAt: '2020-01-01T00:00:00.000Z' });
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
    database.close();
    const reason = { kind: 'aspect' as const, title: 'nuevo', detail: '', original: '', suggestion: '了' };
    await recordInteractReasons('t2', 'turn2', [reason]);
    expect(await pruneInteractReasonLog(90)).toBe(1);
    const log = await listInteractReasonLog();
    expect(log).toHaveLength(1);
    expect(log[0].title).toBe('nuevo');
  });

  it('limpia patrones de conversaciones que ya no existen', async () => {
    await saveInteractThread(thread('t1'));
    const reason = { kind: 'aspect' as const, title: 'x', detail: '', original: '', suggestion: '了' };
    await recordInteractReasons('t1', 'turn1', [reason]);
    await recordInteractReasons('huerfano', 'turn2', [reason]);
    expect(await pruneOrphanInteractReasons()).toBe(1);
    const log = await listInteractReasonLog();
    expect(log).toHaveLength(1);
    expect(log[0].threadId).toBe('t1');
  });

  it('recuerda la conversación activa', () => {
    setActiveThreadId('t1');
    expect(getActiveThreadId()).toBe('t1');
    setActiveThreadId(null);
    expect(getActiveThreadId()).toBeNull();
  });
});
