import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { DATABASE_STORES, openMoReaderDatabase } from '../src/services/database';

const DATABASE_NAME = 'mo-reader-pwa';

function resetDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DATABASE_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => resolve();
  });
}

// Simula el estado que dejó la app bloqueada: versión subida, pero sin las
// secciones nuevas.
function createIncompleteDatabase(version: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, version);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(DATABASE_STORES.aiSecrets);
      request.result.createObjectStore(DATABASE_STORES.wordRecords);
    };
    request.onsuccess = () => {
      request.result.close();
      resolve();
    };
    request.onerror = () => reject(request.error);
  });
}

afterEach(async () => {
  await resetDatabase();
});

describe('openMoReaderDatabase', () => {
  it('crea todas las secciones en una base nueva', async () => {
    const database = await openMoReaderDatabase();
    for (const store of Object.values(DATABASE_STORES)) {
      expect(database.objectStoreNames.contains(store)).toBe(true);
    }
    database.close();
  });

  it('repara una base con la versión subida pero sin las secciones nuevas', async () => {
    await createIncompleteDatabase(17);
    const database = await openMoReaderDatabase();
    expect(database.version).toBeGreaterThan(17);
    expect(database.objectStoreNames.contains(DATABASE_STORES.interactThreads)).toBe(true);
    expect(database.objectStoreNames.contains(DATABASE_STORES.interactErrorLog)).toBe(true);
    database.close();
  });
});
