import type { FileSystemDirectoryHandleLike } from './filesystem';
import { DATABASE_STORES, openMoReaderDatabase } from './database';

const STORE = DATABASE_STORES.handles;
const LIBRARY_KEY = 'default-library';
const INDEX_KEY = 'default-library-index';
const INDEXES_KEY = 'library-indices-v1';
const PATH_INDEX_KEY = 'default-library-path-index-v2';
const PATH_INDEXES_KEY = 'library-path-indices-v2';
const MAX_LIBRARY_INDEXES = 12;

interface LibraryPathIndex {
  handle: FileSystemDirectoryHandleLike;
  paths: string[];
  updatedAt: string;
}

function normalizePathIndexes(value: unknown): LibraryPathIndex[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return [];
    const candidate = entry as Partial<LibraryPathIndex>;
    if (!candidate.handle || !Array.isArray(candidate.paths)) return [];
    return [{
      handle: candidate.handle,
      paths: [...new Set(candidate.paths.filter((path): path is string => typeof path === 'string' && path.length > 0))],
      updatedAt: typeof candidate.updatedAt === 'string' ? candidate.updatedAt : new Date(0).toISOString(),
    }];
  });
}

async function sameDirectory(left: FileSystemDirectoryHandleLike, right: FileSystemDirectoryHandleLike): Promise<boolean> {
  if (left.isSameEntry) {
    try { return await left.isSameEntry(right); } catch { return false; }
  }
  return left === right;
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

async function readPathIndexes(): Promise<LibraryPathIndex[]> {
  if (!('indexedDB' in window)) return [];
  const database = await openMoReaderDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = database.transaction(STORE, 'readonly').objectStore(STORE).get(PATH_INDEXES_KEY);
      request.onsuccess = () => resolve(normalizePathIndexes(request.result));
      request.onerror = () => reject(request.error ?? new Error('No se pudieron recuperar los índices ligeros.'));
    });
  } finally { database.close(); }
}

export async function loadCachedLibraryPaths(handle: FileSystemDirectoryHandleLike): Promise<string[] | null> {
  for (const index of await readPathIndexes()) {
    if (await sameDirectory(index.handle, handle)) return index.paths;
  }
  return null;
}

export async function saveLibraryPaths(handle: FileSystemDirectoryHandleLike, paths: readonly string[]): Promise<void> {
  if (!('indexedDB' in window)) return;
  const indexes = await readPathIndexes();
  const retained: LibraryPathIndex[] = [];
  for (const index of indexes) {
    if (!await sameDirectory(index.handle, handle)) retained.push(index);
  }
  const cleanPaths = [...new Set(paths.filter(Boolean))];
  const next = [{ handle, paths: cleanPaths, updatedAt: new Date().toISOString() }, ...retained].slice(0, MAX_LIBRARY_INDEXES);
  const database = await openMoReaderDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE, 'readwrite');
      const store = transaction.objectStore(STORE);
      store.put(next, PATH_INDEXES_KEY);
      // Los índices anteriores son descartables y podían ser pesados o no estar
      // vinculados inequívocamente con la carpeta recuperada.
      store.delete(PATH_INDEX_KEY);
      store.delete(INDEX_KEY);
      store.delete(INDEXES_KEY);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudo guardar el índice ligero.'));
    });
  } finally { database.close(); }
}
