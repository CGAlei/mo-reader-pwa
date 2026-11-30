const DATABASE_NAME = 'mo-reader-pwa';
// Bump this whenever a new object store is added so existing installations
// receive the store during IndexedDB's upgrade transaction.
const DATABASE_VERSION = 18;

export const DATABASE_STORES = {
  handles: 'handles',
  aiSecrets: 'ai-secrets',
  wordInsights: 'word-insights',
  wordEvents: 'word-events',
  insightAudio: 'insight-audio',
  wordRecords: 'word-records',
  appMeta: 'app-meta',
  srsCards: 'srs-cards',
  srsReviewLogs: 'srs-review-logs',
  contextualExplanations: 'contextual-explanations',
  contextualAudio: 'contextual-audio',
  contextualActivity: 'contextual-activity',
  generatedSessionDrafts: 'generated-session-drafts',
  sessionTranslationJobs: 'session-translation-jobs',
  sessionTranslations: 'session-translations',
  collocations: 'collocations',
  collocationAudio: 'collocation-audio',
  collocationActivity: 'collocation-activity',
  tutorExplanations: 'tutor-explanations',
  tutorAudio: 'tutor-audio',
  wordReferences: 'word-references',
  referenceAudio: 'reference-audio',
  sessionSentenceIndex: 'session-sentence-index',
  interactThreads: 'interact-threads',
  interactTurns: 'interact-turns',
  interactErrorLog: 'interact-error-log',
} as const;

function missingStores(database: IDBDatabase): string[] {
  return Object.values(DATABASE_STORES).filter((store) => !database.objectStoreNames.contains(store));
}

function openDatabase(version?: number): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = version === undefined ? indexedDB.open(DATABASE_NAME) : indexedDB.open(DATABASE_NAME, version);
    request.onupgradeneeded = () => {
      // Remove the short-lived external-audio queue introduced in v11. Audio
      // remains safely represented by the normal audio stores and ZIP backup.
      if (request.result.objectStoreNames.contains('generated-audio')) request.result.deleteObjectStore('generated-audio');
      for (const store of Object.values(DATABASE_STORES)) {
        if (!request.result.objectStoreNames.contains(store)) {
          request.result.createObjectStore(store, store === DATABASE_STORES.interactErrorLog ? { autoIncrement: true } : undefined);
        }
      }
      const references = request.transaction?.objectStore(DATABASE_STORES.wordReferences);
      if (references && !references.indexNames.contains('words')) {
        references.createIndex('words', 'words', { multiEntry: true });
      }
      const turns = request.transaction?.objectStore(DATABASE_STORES.interactTurns);
      if (turns && !turns.indexNames.contains('threadId')) {
        turns.createIndex('threadId', 'threadId');
      }
    };
    request.onblocked = () => {
      // Otra pestaña con una versión anterior mantiene la base abierta: sin este
      // aviso la app se quedaría esperando indefinidamente.
      reject(new Error('Otra pestaña de Mo Reader está usando una versión anterior. Ciérrala y recarga esta.'));
    };
    request.onsuccess = () => {
      // Si otra pestaña necesita subir la versión, cerramos para no bloquearla.
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () => reject(request.error ?? new Error('No se pudo abrir IndexedDB.'));
  });
}

export async function openMoReaderDatabase(): Promise<IDBDatabase> {
  let database: IDBDatabase;
  try {
    database = await openDatabase(DATABASE_VERSION);
  } catch (reason) {
    if (reason instanceof DOMException && reason.name === 'VersionError') {
      // La base ya está en una versión más nueva que esta compilación.
      database = await openDatabase();
    } else {
      throw reason;
    }
  }

  const missing = missingStores(database);
  if (missing.length === 0) return database;

  // Base inconsistente: la versión subió pero faltan secciones (por ejemplo,
  // una recarga durante el upgrade). Se abre una versión más para que el
  // handler de upgrade las cree, sin borrar ningún dato existente.
  const currentVersion = database.version;
  database.close();
  const repairVersion = currentVersion + 1;
  console.warn(`[Mo Reader] Base incompleta (v${currentVersion}): faltan ${missing.join(', ')}. Reparando a v${repairVersion}.`);
  const repaired = await openDatabase(repairVersion);
  const stillMissing = missingStores(repaired);
  if (stillMissing.length) {
    repaired.close();
    throw new Error(`La base local no contiene las secciones necesarias: ${stillMissing.join(', ')}. Cierra otras pestañas de Mo Reader y recarga esta.`);
  }
  return repaired;
}
