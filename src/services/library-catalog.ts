import type { ReaderSession } from '../domain/models';
import { DATABASE_STORES, openMoReaderDatabase } from './database';

const STORAGE_KEY = 'mo-reader-library-catalogs-v1';
const DATABASE_KEY = 'library-catalogs-v1';
const MAX_CATALOGS = 12;
const VERSION = 1;

export interface CatalogSession {
  id: string;
  category: string;
  name: string;
  folderPath: string;
  audioPath: string;
  transcriptPath: string;
  translationPath?: string;
}

export interface LibraryCatalog {
  version: 1;
  key: string;
  libraryName: string;
  libraryId: string;
  sessions: CatalogSession[];
  samplePaths: string[];
  updatedAt: string;
}

interface CatalogStore {
  lastKey: string;
  catalogs: Record<string, LibraryCatalog>;
}

export interface SaveLibraryCatalogInput {
  libraryName: string;
  libraryId: string;
  sessions: readonly ReaderSession[];
  paths: readonly string[];
}

function fingerprint(name: string, paths: readonly string[]): string {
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

function catalogKey(libraryName: string, paths: readonly string[]): string {
  return `${libraryName}:${fingerprint(libraryName, paths)}`;
}

function isString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function normalizeCatalog(value: unknown): LibraryCatalog | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Partial<LibraryCatalog>;
  if (candidate.version !== VERSION) return null;
  if (!isString(candidate.key) || !isString(candidate.libraryName) || !isString(candidate.libraryId)) return null;
  if (!Array.isArray(candidate.sessions)) return null;

  const sessions = candidate.sessions.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return [];
    const session = entry as Partial<CatalogSession>;
    if (!isString(session.id) || !isString(session.name) || !isString(session.category) || !isString(session.folderPath)) return [];
    if (!isString(session.audioPath) || !isString(session.transcriptPath)) return [];
    return [{
      id: session.id,
      category: session.category,
      name: session.name,
      folderPath: session.folderPath,
      audioPath: session.audioPath,
      transcriptPath: session.transcriptPath,
      ...(isString(session.translationPath) ? { translationPath: session.translationPath } : {}),
    }];
  });
  if (!sessions.length) return null;

  return {
    version: VERSION,
    key: candidate.key,
    libraryName: candidate.libraryName,
    libraryId: candidate.libraryId,
    sessions,
    samplePaths: Array.isArray(candidate.samplePaths)
      ? candidate.samplePaths.filter((path): path is string => typeof path === 'string' && path.length > 0).slice(0, 4)
      : [],
    updatedAt: typeof candidate.updatedAt === 'string' ? candidate.updatedAt : new Date(0).toISOString(),
  };
}

function normalizeStore(value: unknown): CatalogStore {
  if (!value || typeof value !== 'object') return { lastKey: '', catalogs: {} };
  const candidate = value as Partial<CatalogStore>;
  const catalogs: Record<string, LibraryCatalog> = {};
  if (candidate.catalogs && typeof candidate.catalogs === 'object') {
    for (const [key, catalog] of Object.entries(candidate.catalogs)) {
      const normalized = normalizeCatalog(catalog);
      if (normalized) catalogs[key] = normalized;
    }
  }
  return {
    lastKey: isString(candidate.lastKey) && catalogs[candidate.lastKey] ? candidate.lastKey : '',
    catalogs,
  };
}

function readLocalStore(): CatalogStore {
  try {
    if (typeof localStorage === 'undefined') return { lastKey: '', catalogs: {} };
    return normalizeStore(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}'));
  } catch {
    return { lastKey: '', catalogs: {} };
  }
}

function writeLocalStore(store: CatalogStore): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const keys = Object.keys(store.catalogs);
    if (keys.length > MAX_CATALOGS) {
      for (const key of keys.slice(0, keys.length - MAX_CATALOGS)) delete store.catalogs[key];
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Si localStorage está lleno, IndexedDB sigue siendo la vía principal.
  }
}

async function readDatabaseStore(): Promise<CatalogStore> {
  if (!('indexedDB' in window)) return { lastKey: '', catalogs: {} };
  const database = await openMoReaderDatabase();
  try {
    const value = await new Promise<unknown>((resolve, reject) => {
      const request = database.transaction(DATABASE_STORES.appMeta, 'readonly').objectStore(DATABASE_STORES.appMeta).get(DATABASE_KEY);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('No se pudo leer la biblioteca recordada.'));
    });
    return normalizeStore(value);
  } finally {
    database.close();
  }
}

async function writeDatabaseStore(store: CatalogStore): Promise<void> {
  if (!('indexedDB' in window)) return;
  const database = await openMoReaderDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(DATABASE_STORES.appMeta, 'readwrite');
      transaction.objectStore(DATABASE_STORES.appMeta).put(store, DATABASE_KEY);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudo guardar la biblioteca recordada.'));
    });
  } finally {
    database.close();
  }
}

export function loadLibraryCatalogSync(): LibraryCatalog | null {
  const store = readLocalStore();
  return store.lastKey ? store.catalogs[store.lastKey] ?? null : null;
}

export async function loadLibraryCatalog(): Promise<LibraryCatalog | null> {
  const local = loadLibraryCatalogSync();
  if (local) return local;
  try {
    const store = await readDatabaseStore();
    return store.lastKey ? store.catalogs[store.lastKey] ?? null : null;
  } catch {
    return null;
  }
}

export async function saveLibraryCatalog(input: SaveLibraryCatalogInput): Promise<void> {
  const paths = [...new Set(input.paths.filter(Boolean))];
  if (!input.libraryName) return;
  const key = catalogKey(input.libraryName, paths);
  const samplePaths = [
    paths.find((path) => /\.json$/i.test(path) && !/\.es\.json$/i.test(path) && !/maindata\.json$/i.test(path) && !/lexicon-/i.test(path)),
    paths.find((path) => /\.(mp3|m4a|wav)$/i.test(path)),
  ].filter((path): path is string => Boolean(path));

  const catalog: LibraryCatalog = {
    version: VERSION,
    key,
    libraryName: input.libraryName,
    libraryId: input.libraryId,
    sessions: input.sessions.map((session) => ({
      id: session.id,
      category: session.category,
      name: session.name,
      folderPath: session.folderPath,
      audioPath: session.audio.path,
      transcriptPath: session.transcript.path,
      ...(session.translation ? { translationPath: session.translation.path } : {}),
    })),
    samplePaths,
    updatedAt: new Date().toISOString(),
  };

  const store = readLocalStore();
  delete store.catalogs[key];
  store.catalogs[key] = catalog;
  store.lastKey = key;
  writeLocalStore(store);
  await writeDatabaseStore(store);
}

export async function clearLibraryCatalog(): Promise<void> {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Sin localStorage no hay copia local que limpiar.
  }
  if (!('indexedDB' in window)) return;
  const database = await openMoReaderDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(DATABASE_STORES.appMeta, 'readwrite');
      transaction.objectStore(DATABASE_STORES.appMeta).delete(DATABASE_KEY);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudo olvidar la biblioteca recordada.'));
    });
  } finally {
    database.close();
  }
}
