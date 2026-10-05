import type { ReaderSession } from './models';

export const IMPORTED_COLLECTION = 'Importado';
export const DERIVED_COLLECTION = 'Sesiones derivadas';
export const INBOX_TOPIC = '00 - Nuevas generaciones';

export interface SessionLibraryLocation {
  topic: string;
  collection: typeof IMPORTED_COLLECTION | typeof DERIVED_COLLECTION;
}

function pathParts(value: string): string[] {
  return value.replace(/\\/g, '/').split('/').filter(Boolean);
}

function sameName(left: string, right: string): boolean {
  return left.toLocaleLowerCase() === right.toLocaleLowerCase();
}

export function getSessionLibraryLocation(session: ReaderSession): SessionLibraryLocation {
  const parts = pathParts(session.folderPath);
  const collectionIndex = parts.findIndex((part) => part === IMPORTED_COLLECTION || part === DERIVED_COLLECTION);
  if (collectionIndex >= 0) {
    return {
      topic: parts[collectionIndex - 1] ?? session.category,
      collection: parts[collectionIndex] as SessionLibraryLocation['collection'],
    };
  }
  return { topic: session.category, collection: IMPORTED_COLLECTION };
}

export function generatedSessionDirectory(
  rootName: string,
  session: ReaderSession | null | undefined,
  collection: SessionLibraryLocation['collection'],
  topicOverride?: string,
): string {
  const location = session ? getSessionLibraryLocation(session) : { topic: INBOX_TOPIC, collection };
  const topic = topicOverride ?? location.topic;
  const parts = session ? pathParts(session.folderPath) : [];
  const rootIndex = parts.findIndex((part) => sameName(part, rootName));
  const sessionsIndex = parts.findIndex((part, index) => index >= Math.max(0, rootIndex) && sameName(part, 'sessions'));

  if (sameName(rootName, 'sessions')) return `${topic}/${collection}`;
  if (rootIndex >= 0 && sessionsIndex > rootIndex) {
    const libraryPrefix = parts.slice(rootIndex + 1, sessionsIndex + 1).join('/');
    return `${libraryPrefix}/${topic}/${collection}`;
  }
  return collection;
}

export function rootContainsTopicLibraries(rootName: string, sampleSession?: ReaderSession | null): boolean {
  if (sameName(rootName, 'sessions')) return true;
  if (!sampleSession) return false;
  const parts = pathParts(sampleSession.folderPath);
  const rootIndex = parts.findIndex((part) => sameName(part, rootName));
  const sessionsIndex = parts.findIndex((part, index) => index > rootIndex && sameName(part, 'sessions'));
  return rootIndex >= 0 && sessionsIndex > rootIndex;
}

export function unclassifiedImportDirectory(rootName: string, sampleSession?: ReaderSession | null): string | null {
  if (!rootContainsTopicLibraries(rootName, sampleSession)) return null;
  return generatedSessionDirectory(rootName, sampleSession, IMPORTED_COLLECTION, INBOX_TOPIC);
}

export function sessionMatchesDestination(session: ReaderSession, topic: string, collection: SessionLibraryLocation['collection']): boolean {
  const location = getSessionLibraryLocation(session);
  return location.topic === topic && location.collection === collection;
}
