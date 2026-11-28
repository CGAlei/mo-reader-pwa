import { markBackupDirty } from './backup-status';

const FAVORITES_KEY = 'mo-reader-pwa:favorite-sessions:v1';

export type FavoriteSessionStore = Record<string, string>;

function isValidDate(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && !Number.isNaN(Date.parse(value));
}

function normalizeStore(value: unknown): FavoriteSessionStore {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).flatMap(([sessionId, addedAt]) => (
      sessionId.trim() && isValidDate(addedAt) ? [[sessionId, addedAt]] : []
    )),
  );
}

export function getFavoriteSessions(): FavoriteSessionStore {
  try {
    return normalizeStore(JSON.parse(localStorage.getItem(FAVORITES_KEY) ?? '{}'));
  } catch {
    return {};
  }
}

function writeStore(store: FavoriteSessionStore): void {
  try {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(store));
  } catch {
    // Los favoritos son auxiliares: si el almacenamiento está lleno, no deben
    // impedir la lectura ni la navegación.
  }
  markBackupDirty();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('mo-reader:favorite-sessions-changed', { detail: store }));
  }
}

export const FAVORITE_SESSIONS_CHANGED_EVENT = 'mo-reader:favorite-sessions-changed';

export function isSessionFavorite(sessionId: string): boolean {
  return Boolean(sessionId && getFavoriteSessions()[sessionId]);
}

export function setSessionFavorite(sessionId: string, favorite: boolean): FavoriteSessionStore {
  const store = getFavoriteSessions();
  const target = sessionId.trim();
  if (!target) return store;
  if (favorite) {
    if (!store[target]) store[target] = new Date().toISOString();
  } else {
    delete store[target];
  }
  writeStore(store);
  return store;
}

export function toggleSessionFavorite(sessionId: string): FavoriteSessionStore {
  return setSessionFavorite(sessionId, !isSessionFavorite(sessionId));
}

export function exportFavoriteSessions(): FavoriteSessionStore {
  return getFavoriteSessions();
}

export function restoreFavoriteSessions(input: unknown): FavoriteSessionStore {
  const current = getFavoriteSessions();
  const incoming = normalizeStore(input);
  for (const [sessionId, addedAt] of Object.entries(incoming)) {
    const existing = current[sessionId];
    if (!existing || existing < addedAt) current[sessionId] = addedAt;
  }
  writeStore(current);
  return current;
}
