import type { FileSystemDirectoryHandleLike } from './filesystem';
import { libraryPathExists } from './filesystem';
import { DATABASE_STORES, openMoReaderDatabase } from './database';

const STORE = DATABASE_STORES.handles;
const LIBRARY_KEY = 'default-library';
const PATH_INDEXES_KEY = 'library-path-indices-v2';
const LEGACY_INDEX_KEYS = ['default-library-index', 'library-indices-v1', 'default-library-path-index-v2'];
const LOCAL_PATH_CACHE_KEY = 'mo-reader-library-paths-v1';
const MAX_LIBRARY_INDEXES = 12;

interface LibraryPathIndex {
  name: string;
  paths: string[];
  fingerprint: string;
  updatedAt: string;
}

function pathFingerprint(name: string, paths: readonly string[]): string {
  // Huella estable del contenido. No identifica el handle: en Android los
  // handles content:// no son comparables de forma fiable.
  const normalized = ['\u0000' + name, ...paths.map((path) => path.replace(/\\/g, '/'))].sort();
  let hash = 2166136261;
  for (const path of normalized) {
    for (let index = 0; index < path.length; index += 1) {
      hash ^= path.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    hash ^= 0x1f;
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function normalizePathIndexes(value: unknown): LibraryPathIndex[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return [];
    const candidate = entry as Partial<LibraryPathIndex> & { handle?: { name?: unknown } };
    // Los índices antiguos guardaban el handle. Se descartan sin leerlo:
    // llamar a un handle persistido antes de Chrome 158 puede colgarse.
    const name = typeof candidate.name === 'string' ? candidate.name : '';
    if (!name || !Array.isArray(candidate.paths)) return [];
    const paths = [...new Set(candidate.paths.filter((path): path is string => typeof path === 'string' && path.length > 0))];
    if (!paths.length) return [];
    return [{
      name,
      paths,
      fingerprint: typeof candidate.fingerprint === 'string' && candidate.fingerprint
        ? candidate.fingerprint
        : pathFingerprint(name, paths),
      updatedAt: typeof candidate.updatedAt === 'string' ? candidate.updatedAt : new Date(0).toISOString(),
    }];
  });
}

function readLocalPathCache(): LibraryPathIndex[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    return normalizePathIndexes(JSON.parse(localStorage.getItem(LOCAL_PATH_CACHE_KEY) ?? '[]'));
  } catch {
    return [];
  }
}

function rememberLocalPaths(name: string, paths: readonly string[]): void {
  try {
    if (typeof localStorage === 'undefined' || !name || !paths.length) return;
    const cleanPaths = [...new Set(paths.filter(Boolean))];
    if (!cleanPaths.length) return;
    const fingerprint = pathFingerprint(name, cleanPaths);
    const retained = readLocalPathCache().filter((entry) => !(entry.name === name && entry.fingerprint === fingerprint));
    localStorage.setItem(LOCAL_PATH_CACHE_KEY, JSON.stringify([
      { name, paths: cleanPaths, fingerprint, updatedAt: new Date().toISOString() },
      ...retained,
    ].slice(0, MAX_LIBRARY_INDEXES)));
  } catch {
    // La copia local es auxiliar; IndexedDB sigue siendo la vía principal.
  }
}

async function readPathIndexes(): Promise<LibraryPathIndex[]> {
  if (!('indexedDB' in window)) return [];
  const database = await openMoReaderDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = database.transaction(STORE, 'readonly').objectStore(STORE).get(PATH_INDEXES_KEY);
      request.onsuccess = () => resolve(normalizePathIndexes(request.result));
      request.onerror = () => reject(request.error ?? new Error('No se pudieron recuperar los índices ligeros.'));
    });
  } finally {
    database.close();
  }
}

async function pathsFitHandle(handle: FileSystemDirectoryHandleLike, paths: readonly string[]): Promise<boolean> {
  const checks = [
    paths.find((path) => /\.json$/i.test(path) && !/\.es\.json$/i.test(path) && !/maindata\.json$/i.test(path) && !/lexicon-/i.test(path)),
    paths.find((path) => /\.(mp3|m4a|wav)$/i.test(path)),
  ].filter((path): path is string => Boolean(path));
  if (!checks.length) return false;
  for (const path of checks) {
    if (!await libraryPathExists(handle, path, 1_500)) return false;
  }
  return true;
}

export async function loadDirectoryHandle(): Promise<FileSystemDirectoryHandleLike | null> {
  if (!('indexedDB' in window)) return null;
  const database = await openMoReaderDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = database.transaction(STORE, 'readonly').objectStore(STORE).get(LIBRARY_KEY);
      request.onsuccess = () => resolve((request.result as FileSystemDirectoryHandleLike | undefined) ?? null);
      request.onerror = () => reject(request.error ?? new Error('No se pudo recuperar la carpeta.'));
    });
  } finally {
    database.close();
  }
}

export async function saveDirectoryHandle(handle: FileSystemDirectoryHandleLike): Promise<void> {
  if (!('indexedDB' in window)) return;
  const database = await openMoReaderDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE, 'readwrite');
      transaction.objectStore(STORE).put(handle, LIBRARY_KEY);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudo guardar la carpeta.'));
    });
  } finally {
    database.close();
  }
}

export async function loadCachedLibraryPaths(handle: FileSystemDirectoryHandleLike): Promise<string[] | null> {
  const name = handle.name;
  if (!name) return null;

  for (const local of readLocalPathCache().filter((entry) => entry.name === name)) {
    if (await pathsFitHandle(handle, local.paths)) return local.paths;
  }

  try {
    for (const index of await readPathIndexes()) {
      if (index.name !== name) continue;
      if (await pathsFitHandle(handle, index.paths)) {
        rememberLocalPaths(name, index.paths);
        return index.paths;
      }
    }
  } catch {
    // IndexedDB bloqueada o dañada: la app puede recorrer la carpeta igual.
  }
  return null;
}

export async function saveLibraryPaths(handle: FileSystemDirectoryHandleLike, paths: readonly string[]): Promise<void> {
  const name = handle.name;
  const cleanPaths = [...new Set(paths.filter(Boolean))];
  if (!name || !cleanPaths.length) return;

  // La copia local se escribe primero: es síncrona y no depende de IndexedDB.
  rememberLocalPaths(name, cleanPaths);
  if (!('indexedDB' in window)) return;

  // IndexedDB es secundaria. Nunca se guarda el handle dentro del índice:
  // así un handle roto por una actualización del navegador no puede colgar el
  // arranque de la biblioteca.
  const fingerprint = pathFingerprint(name, cleanPaths);
  const indexes = await readPathIndexes();
  const retained = indexes.filter((index) => !(index.name === name && index.fingerprint === fingerprint));
  const next = [
    { name, paths: cleanPaths, fingerprint, updatedAt: new Date().toISOString() },
    ...retained,
  ].slice(0, MAX_LIBRARY_INDEXES);

  const database = await openMoReaderDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE, 'readwrite');
      const store = transaction.objectStore(STORE);
      store.put(next, PATH_INDEXES_KEY);
      for (const key of LEGACY_INDEX_KEYS) store.delete(key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudo guardar el índice ligero.'));
    });
  } finally {
    database.close();
  }
}

// Borra únicamente los punteros de biblioteca. Nunca toca palabras, SRS,
// progreso, traducciones, audios ni ajustes.
export async function clearLibraryPointers(): Promise<void> {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(LOCAL_PATH_CACHE_KEY);
  } catch {
    // Sin localStorage no hay copia auxiliar que limpiar.
  }
  if (!('indexedDB' in window)) return;
  const database = await openMoReaderDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE, 'readwrite');
      const store = transaction.objectStore(STORE);
      store.delete(LIBRARY_KEY);
      store.delete(PATH_INDEXES_KEY);
      for (const key of LEGACY_INDEX_KEYS) store.delete(key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudieron borrar los punteros de biblioteca.'));
    });
  } finally {
    database.close();
  }
}
