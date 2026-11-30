import { normalizeInteractThread, normalizeInteractTurn, type InteractReason, type InteractThread, type InteractTurn } from '../domain/interact';
import { markBackupDirty } from './backup-status';
import { DATABASE_STORES, openMoReaderDatabase } from './database';

export interface InteractReasonLogEntry {
  id?: number;
  threadId: string;
  turnId: string;
  kind: string;
  title: string;
  createdAt: string;
}

/** Metadatos de una conversación, sin cargar sus turnos. */
export interface InteractThreadMeta extends Omit<InteractThread, 'turns'> {
  schemaVersion: 2;
  turnCount: number;
  lastMessage: string;
  tokens: number;
  costUsd: number;
  estimatedCost: boolean;
}

/** Un turno tal como vive en `interact-turns`. */
export interface InteractTurnRecord extends InteractTurn {
  threadId: string;
  index: number;
}

const ACTIVE_THREAD_KEY = 'mo-reader-pwa:interact-active-thread:v1';

function requestResult<T>(request: IDBRequest<T>, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error(message));
  });
}

function turnKey(threadId: string, turnId: string): string {
  return `${threadId}:${turnId}`;
}

export function interactThreadMeta(thread: InteractThread): InteractThreadMeta {
  const last = thread.turns[thread.turns.length - 1];
  let tokens = 0;
  let costUsd = 0;
  let estimatedCost = false;
  for (const turn of thread.turns) {
    for (const usage of [turn.generation?.correctionUsage, turn.generation?.replyUsage]) {
      if (!usage) continue;
      tokens += usage.totalTokens ?? (usage.promptTokens ?? 0) + (usage.completionTokens ?? 0);
      costUsd += usage.costUsd ?? 0;
      estimatedCost ||= usage.estimated === true;
    }
  }
  return {
    version: 1,
    schemaVersion: 2,
    id: thread.id,
    title: thread.title,
    createdAt: thread.createdAt,
    updatedAt: thread.updatedAt,
    severity: thread.severity,
    role: thread.role,
    turnCount: thread.turns.length,
    lastMessage: (last?.reply?.zh || last?.input || '').slice(0, 160),
    tokens,
    costUsd,
    estimatedCost,
  };
}

export function interactTurnRecord(threadId: string, turn: InteractTurn, index: number): InteractTurnRecord {
  return { ...turn, threadId, index };
}

/** Guarda metadatos y turnos de una conversación en una sola transacción. */
export async function saveInteractThread(thread: InteractThread): Promise<void> {
  const database = await openMoReaderDatabase();
  try {
    const meta = interactThreadMeta(thread);
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction([DATABASE_STORES.interactThreads, DATABASE_STORES.interactTurns], 'readwrite');
      const threadStore = transaction.objectStore(DATABASE_STORES.interactThreads);
      const turnStore = transaction.objectStore(DATABASE_STORES.interactTurns);
      const existing = turnStore.index('threadId').getAllKeys(IDBKeyRange.only(thread.id));
      existing.onsuccess = () => {
        for (const key of existing.result) turnStore.delete(key);
        threadStore.put(meta, thread.id);
        thread.turns.forEach((turn, index) => {
          turnStore.put(interactTurnRecord(thread.id, turn, index), turnKey(thread.id, turn.id));
        });
      };
      existing.onerror = () => reject(new Error('No se pudieron preparar los turnos guardados.'));
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudo guardar la conversación.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('La conversación no se pudo guardar.'));
    });
  } finally {
    database.close();
  }
  markBackupDirty();
}

export async function listInteractThreads(): Promise<InteractThread[]> {
  await migrateInteractThreads();
  const database = await openMoReaderDatabase();
  try {
    const request = database.transaction(DATABASE_STORES.interactThreads, 'readonly').objectStore(DATABASE_STORES.interactThreads).getAll();
    const rows = await requestResult(request, 'No se pudieron leer las conversaciones.');
    return rows
      .map((row): InteractThread | null => {
        const thread = normalizeInteractThread({ ...row, turns: [] });
        if (!thread) return null;
        const turnCount = typeof row?.turnCount === 'number' && Number.isFinite(row.turnCount) ? Math.max(0, row.turnCount) : thread.turnCount ?? 0;
        return {
          ...thread,
          turnCount,
          lastMessage: typeof row?.lastMessage === 'string' ? row.lastMessage : thread.lastMessage ?? '',
          tokens: typeof row?.tokens === 'number' && Number.isFinite(row.tokens) ? Math.max(0, row.tokens) : thread.tokens ?? 0,
          costUsd: typeof row?.costUsd === 'number' && Number.isFinite(row.costUsd) ? Math.max(0, row.costUsd) : thread.costUsd ?? 0,
          estimatedCost: row?.estimatedCost === true || thread.estimatedCost === true,
        };
      })
      .filter((thread): thread is InteractThread => thread !== null)
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  } finally {
    database.close();
  }
}

export async function loadInteractThread(id: string): Promise<InteractThread | null> {
  const database = await openMoReaderDatabase();
  try {
    const meta = await requestResult(
      database.transaction(DATABASE_STORES.interactThreads, 'readonly').objectStore(DATABASE_STORES.interactThreads).get(id),
      'No se pudo abrir la conversación.',
    );
    if (!meta) return null;
    const legacy = normalizeInteractThread(meta);
    if (Array.isArray((meta as { turns?: unknown }).turns) && ((meta as { turns?: unknown[] }).turns?.length ?? 0) > 0) return legacy;
    const records = await requestResult(
      database.transaction(DATABASE_STORES.interactTurns, 'readonly').objectStore(DATABASE_STORES.interactTurns).index('threadId').getAll(IDBKeyRange.only(id)),
      'No se pudieron leer los turnos de la conversación.',
    ) as InteractTurnRecord[];
    const turns = records
      .filter((record) => typeof record?.index === 'number')
      .sort((left, right) => left.index - right.index)
      .map((record) => normalizeInteractTurn(record))
      .filter((turn): turn is InteractTurn => turn !== null);
    return normalizeInteractThread({ ...(meta as Record<string, unknown>), turns });
  } finally {
    database.close();
  }
}

/** Carga todas las conversaciones completas. Se usa para el backup. */
export async function loadAllInteractThreads(): Promise<InteractThread[]> {
  const metas = await listInteractThreads();
  const threads: InteractThread[] = [];
  for (const meta of metas) {
    const full = await loadInteractThread(meta.id);
    if (full) threads.push(full);
  }
  return threads;
}

export async function deleteInteractThread(id: string): Promise<void> {
  const database = await openMoReaderDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction([DATABASE_STORES.interactThreads, DATABASE_STORES.interactTurns, DATABASE_STORES.interactErrorLog], 'readwrite');
      const threadStore = transaction.objectStore(DATABASE_STORES.interactThreads);
      const turnStore = transaction.objectStore(DATABASE_STORES.interactTurns);
      threadStore.delete(id);
      const keys = turnStore.index('threadId').getAllKeys(IDBKeyRange.only(id));
      keys.onsuccess = () => { for (const key of keys.result) turnStore.delete(key); };
      keys.onerror = () => reject(new Error('No se pudieron preparar los turnos a borrar.'));
      // Los patrones de una conversación borrada no deben seguir contando.
      const logCursor = transaction.objectStore(DATABASE_STORES.interactErrorLog).openCursor();
      logCursor.onsuccess = () => {
        const cursor = logCursor.result;
        if (!cursor) return;
        const value = cursor.value as Partial<InteractReasonLogEntry> | undefined;
        if (value?.threadId === id) cursor.delete();
        cursor.continue();
      };
      logCursor.onerror = () => reject(new Error('No se pudieron preparar los patrones a borrar.'));
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudo borrar la conversación.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('El borrado de la conversación fue cancelado.'));
    });
  } finally {
    database.close();
  }
  if (getActiveThreadId() === id) setActiveThreadId(null);
  markBackupDirty();
}

/**
 * Convierte las conversaciones antiguas (un solo registro con `turns`) al
 * esquema normalizado. Es idempotente: solo reescribe los registros viejos.
 */
export async function migrateInteractThreads(): Promise<void> {
  const database = await openMoReaderDatabase();
  let rows: unknown[];
  try {
    rows = await requestResult(
      database.transaction(DATABASE_STORES.interactThreads, 'readonly').objectStore(DATABASE_STORES.interactThreads).getAll(),
      'No se pudieron preparar las conversaciones antiguas.',
    );
  } finally {
    database.close();
  }
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const record = row as { turns?: unknown; schemaVersion?: unknown; id?: unknown };
    if (record.schemaVersion === 2) continue;
    if (typeof record.id !== 'string' || !Array.isArray(record.turns)) continue;
    const thread = normalizeInteractThread(record);
    if (thread) await saveInteractThread(thread);
  }
}

export async function recordInteractReasons(threadId: string, turnId: string, reasons: readonly InteractReason[]): Promise<void> {
  if (reasons.length === 0) return;
  const database = await openMoReaderDatabase();
  try {
    const store = database.transaction(DATABASE_STORES.interactErrorLog, 'readwrite').objectStore(DATABASE_STORES.interactErrorLog);
    const createdAt = new Date().toISOString();
    await Promise.all(reasons.map((reason) => requestResult(
      store.add({ threadId, turnId, kind: reason.kind, title: reason.title, createdAt } satisfies InteractReasonLogEntry),
      'No se pudo registrar el patrón de corrección.',
    )));
  } finally {
    database.close();
  }
}

/** Borra los patrones de un turno antes de regenerar su corrección. */
export async function deleteInteractReasonsForTurn(turnId: string): Promise<void> {
  const database = await openMoReaderDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(DATABASE_STORES.interactErrorLog, 'readwrite');
      const store = transaction.objectStore(DATABASE_STORES.interactErrorLog);
      const cursorRequest = store.openCursor();
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result;
        if (!cursor) return;
        const value = cursor.value as Partial<InteractReasonLogEntry> | undefined;
        if (value?.turnId === turnId) cursor.delete();
        cursor.continue();
      };
      cursorRequest.onerror = () => reject(new Error('No se pudieron preparar los patrones del turno.'));
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudieron borrar los patrones del turno.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('El borrado de patrones fue cancelado.'));
    });
  } finally {
    database.close();
  }
}

/** Elimina patrones de conversaciones que ya no existen. */
export async function pruneOrphanInteractReasons(): Promise<number> {
  const database = await openMoReaderDatabase();
  let removed = 0;
  try {
    const keys = await requestResult(
      database.transaction(DATABASE_STORES.interactThreads, 'readonly').objectStore(DATABASE_STORES.interactThreads).getAllKeys(),
      'No se pudieron leer las conversaciones guardadas.',
    );
    const existing = new Set(keys.map((key) => String(key)));
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(DATABASE_STORES.interactErrorLog, 'readwrite');
      const cursorRequest = transaction.objectStore(DATABASE_STORES.interactErrorLog).openCursor();
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result;
        if (!cursor) return;
        const value = cursor.value as Partial<InteractReasonLogEntry> | undefined;
        if (typeof value?.threadId === 'string' && !existing.has(value.threadId)) {
          cursor.delete();
          removed += 1;
        }
        cursor.continue();
      };
      cursorRequest.onerror = () => reject(new Error('No se pudieron preparar los patrones huérfanos.'));
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudieron limpiar los patrones huérfanos.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('La limpieza de patrones huérfanos fue cancelada.'));
    });
  } finally {
    database.close();
  }
  return removed;
}

/** Elimina patrones antiguos para que el registro no crezca sin límite. */
export async function pruneInteractReasonLog(maxAgeDays = 90): Promise<number> {
  const since = Date.now() - Math.max(1, maxAgeDays) * 86_400_000;
  const database = await openMoReaderDatabase();
  let removed = 0;
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(DATABASE_STORES.interactErrorLog, 'readwrite');
      const store = transaction.objectStore(DATABASE_STORES.interactErrorLog);
      const cursorRequest = store.openCursor();
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result;
        if (!cursor) return;
        const value = cursor.value as Partial<InteractReasonLogEntry> | undefined;
        const createdAt = typeof value?.createdAt === 'string' ? Date.parse(value.createdAt) : Number.NaN;
        if (Number.isFinite(createdAt) && createdAt < since) {
          cursor.delete();
          removed += 1;
        }
        cursor.continue();
      };
      cursorRequest.onerror = () => reject(new Error('No se pudieron preparar los patrones antiguos.'));
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudieron limpiar los patrones antiguos.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('La limpieza de patrones fue cancelada.'));
    });
  } finally {
    database.close();
  }
  return removed;
}

export async function listInteractReasonLog(): Promise<InteractReasonLogEntry[]> {
  const database = await openMoReaderDatabase();
  try {
    const request = database.transaction(DATABASE_STORES.interactErrorLog, 'readonly').objectStore(DATABASE_STORES.interactErrorLog).getAll();
    const rows = await requestResult(request, 'No se pudieron leer los patrones.');
    return rows.filter((row): row is InteractReasonLogEntry =>
      typeof row === 'object' && row !== null
      && typeof row.threadId === 'string'
      && typeof row.turnId === 'string'
      && typeof row.kind === 'string'
      && typeof row.title === 'string'
      && typeof row.createdAt === 'string');
  } finally {
    database.close();
  }
}

export function getActiveThreadId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_THREAD_KEY);
  } catch {
    return null;
  }
}

export function setActiveThreadId(id: string | null): void {
  try {
    if (id) localStorage.setItem(ACTIVE_THREAD_KEY, id);
    else localStorage.removeItem(ACTIVE_THREAD_KEY);
  } catch { /* localStorage puede estar bloqueado */ }
}
