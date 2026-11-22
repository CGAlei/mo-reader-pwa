const DATABASE_NAME = 'mo-reader-pwa';
// Bump this whenever a new object store is added so existing installations
// receive the store during IndexedDB's upgrade transaction.
const DATABASE_VERSION = 16;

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
} as const;

export function openMoReaderDatabase(): Promise<IDBDatabase> {
  const open = (version?: number) => new Promise<IDBDatabase>((resolve, reject) => {
    const request = version === undefined ? indexedDB.open(DATABASE_NAME) : indexedDB.open(DATABASE_NAME, version);
    request.onupgradeneeded = () => {
      // Remove the short-lived external-audio queue introduced in v11. Audio
      // remains safely represented by the normal audio stores and ZIP backup.
      if (request.result.objectStoreNames.contains('generated-audio')) request.result.deleteObjectStore('generated-audio');
      for (const store of Object.values(DATABASE_STORES)) {
        if (!request.result.objectStoreNames.contains(store)) request.result.createObjectStore(store);
      }
      const references = request.transaction?.objectStore(DATABASE_STORES.wordReferences);
      if (references && !references.indexNames.contains('words')) {
        references.createIndex('words', 'words', { multiEntry: true });
      }
    };
    request.onblocked = () => {
      // Otra pestaña con una versión anterior mantiene la base abierta: sin este
      // aviso la app se quedaría esperando indefinidamente.
      reject(new Error('Otra pestaña de Mo Reader está usando una versión anterior. Ciérrala y recarga esta.'));
    };
    request.onsuccess = () => {
      const missing = Object.values(DATABASE_STORES).filter((store) => !request.result.objectStoreNames.contains(store));
      if (missing.length) {
        request.result.close();
        reject(new Error(`La base local no contiene las secciones necesarias: ${missing.join(', ')}.`));
        return;
      }
      // Si otra pestaña necesita subir la versión, cerramos para no bloquearla.
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () => reject(request.error ?? new Error('No se pudo abrir IndexedDB.'));
  });
  return open(DATABASE_VERSION).catch((reason: unknown) => {
    if (reason instanceof DOMException && reason.name === 'VersionError') return open();
    throw reason;
  });
}
