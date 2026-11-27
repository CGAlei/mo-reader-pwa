import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearLibraryPointers, loadCachedLibraryPaths, saveLibraryPaths } from '../src/services/directory-persistence';
import { DATABASE_STORES, openMoReaderDatabase } from '../src/services/database';
import type { FileSystemDirectoryHandleLike } from '../src/services/filesystem';

const PATH_INDEXES_KEY = 'library-path-indices-v2';

function fakeDirectory(name: string): FileSystemDirectoryHandleLike {
  return {
    kind: 'directory',
    name,
    async *values() { /* vacío */ },
  };
}

function deleteDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase('mo-reader-pwa');
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => resolve();
  });
}

async function readValue(key: string): Promise<unknown> {
  const database = await openMoReaderDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = database.transaction(DATABASE_STORES.handles, 'readonly').objectStore(DATABASE_STORES.handles).get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    database.close();
  }
}

async function writeValues(values: Record<string, unknown>): Promise<void> {
  const database = await openMoReaderDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(DATABASE_STORES.handles, 'readwrite');
      const store = transaction.objectStore(DATABASE_STORES.handles);
      for (const [key, value] of Object.entries(values)) store.put(value, key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

beforeEach(async () => {
  vi.stubGlobal('window', globalThis);
  await deleteDatabase();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('persistencia de biblioteca compatible con Chrome 158', () => {
  it('guarda rutas sin guardar el handle en el índice', async () => {
    await saveLibraryPaths(fakeDirectory('sessions'), [
      'sessions/Tema/Sesion/Sesion.json',
      'sessions/Tema/Sesion/Sesion.mp3',
    ]);

    const indexes = await readValue(PATH_INDEXES_KEY) as Array<Record<string, unknown>>;

    expect(indexes).toHaveLength(1);
    expect(indexes[0].name).toBe('sessions');
    expect(indexes[0].paths).toHaveLength(2);
    expect(indexes[0]).not.toHaveProperty('handle');
  });

  it('no consulta un handle guardado de otro nombre', async () => {
    await saveLibraryPaths(fakeDirectory('sessions'), ['sessions/Tema/Sesion/Sesion.json']);
    const handle = fakeDirectory('otra');
    let called = false;
    handle.isSameEntry = async () => { called = true; return false; };

    await expect(loadCachedLibraryPaths(handle)).resolves.toBeNull();
    expect(called).toBe(false);
  });

  it('descarta índices viejos con handle sin leerlo', async () => {
    await writeValues({
      [PATH_INDEXES_KEY]: [{
        handle: { name: 'sessions' },
        paths: ['sessions/Viejo/Sesion/Sesion.json'],
        updatedAt: new Date(0).toISOString(),
      }],
    });

    await saveLibraryPaths(fakeDirectory('sessions'), ['sessions/Nuevo/Sesion/Sesion.json']);

    const indexes = await readValue(PATH_INDEXES_KEY) as Array<Record<string, unknown>>;
    expect(indexes.length).toBeGreaterThan(0);
    for (const index of indexes) expect(index).not.toHaveProperty('handle');
  });

  it('reinicia solo los punteros de biblioteca y conserva el resto de los datos', async () => {
    await writeValues({
      'default-library': { name: 'sessions' },
      [PATH_INDEXES_KEY]: [{ name: 'sessions', paths: ['sessions/a.json'], fingerprint: 'x', updatedAt: new Date().toISOString() }],
      'datos-de-usuario': { palabra: '好' },
    });

    await clearLibraryPointers();

    await expect(readValue('default-library')).resolves.toBeUndefined();
    await expect(readValue(PATH_INDEXES_KEY)).resolves.toBeUndefined();
    await expect(readValue('datos-de-usuario')).resolves.toEqual({ palabra: '好' });
  });
});
