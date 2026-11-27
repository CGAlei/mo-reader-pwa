import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReaderSession } from '../src/domain/models';
import { clearLibraryCatalog, loadLibraryCatalog, loadLibraryCatalogSync, saveLibraryCatalog } from '../src/services/library-catalog';

function createStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    clear() { values.clear(); },
    getItem(key: string) { return values.get(key) ?? null; },
    key(index: number) { return [...values.keys()][index] ?? null; },
    removeItem(key: string) { values.delete(key); },
    setItem(key: string, value: string) { values.set(key, String(value)); },
  } as Storage;
}

function session(id: string, name = id): ReaderSession {
  return {
    id,
    category: 'Tema',
    name,
    folderPath: `sessions/Tema/Importado/${name}`,
    audio: { path: `sessions/Tema/Importado/${name}/${name}.mp3` },
    transcript: { path: `sessions/Tema/Importado/${name}/${name}.json` },
    translation: { path: `sessions/Tema/Importado/${name}/${name}.es.json` },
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

let storage: Storage;

beforeEach(async () => {
  storage = createStorage();
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('localStorage', storage);
  await deleteDatabase();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('catálogo recordado de biblioteca', () => {
  it('guarda la lista y las rutas sin guardar handles', async () => {
    const first = session('sessions/tema/importado/uno::uno', 'Uno');
    await saveLibraryCatalog({
      libraryName: 'sessions',
      libraryId: 'root:sessions',
      sessions: [first],
      paths: [first.transcript.path, first.audio.path, first.translation!.path],
    });

    const catalog = loadLibraryCatalogSync();

    expect(catalog?.libraryName).toBe('sessions');
    expect(catalog?.libraryId).toBe('root:sessions');
    expect(catalog?.sessions).toHaveLength(1);
    expect(catalog?.sessions[0].audioPath).toContain('.mp3');
    expect(catalog?.sessions[0]).not.toHaveProperty('handle');
    expect(catalog?.samplePaths).toContain(first.transcript.path);
  });

  it('recupera desde IndexedDB si falta la copia local', async () => {
    await saveLibraryCatalog({
      libraryName: 'sessions',
      libraryId: 'root:sessions',
      sessions: [session('sessions/tema/importado/uno::uno', 'Uno')],
      paths: ['sessions/Tema/Importado/Uno/Uno.json', 'sessions/Tema/Importado/Uno/Uno.mp3'],
    });

    storage.clear();
    expect(loadLibraryCatalogSync()).toBeNull();

    const catalog = await loadLibraryCatalog();
    expect(catalog?.sessions[0].name).toBe('Uno');
  });

  it('recuerda la última carpeta abierta', async () => {
    const first = session('sessions/tema/importado/uno::uno', 'Uno');
    const second = session('sessions/otro/importado/dos::dos', 'Dos');
    await saveLibraryCatalog({
      libraryName: 'sessions',
      libraryId: 'root:sessions',
      sessions: [first],
      paths: [first.transcript.path, first.audio.path],
    });
    await saveLibraryCatalog({
      libraryName: 'otra',
      libraryId: 'root:otra',
      sessions: [second],
      paths: [second.transcript.path, second.audio.path],
    });

    expect(loadLibraryCatalogSync()?.libraryName).toBe('otra');
  });

  it('olvida la caché sin tocar otros datos', async () => {
    await saveLibraryCatalog({
      libraryName: 'sessions',
      libraryId: 'root:sessions',
      sessions: [session('sessions/tema/importado/uno::uno', 'Uno')],
      paths: ['sessions/Tema/Importado/Uno/Uno.json', 'sessions/Tema/Importado/Uno/Uno.mp3'],
    });

    await clearLibraryCatalog();

    expect(loadLibraryCatalogSync()).toBeNull();
    await expect(loadLibraryCatalog()).resolves.toBeNull();
  });
});
