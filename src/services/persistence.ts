import { markBackupDirty } from './backup-status';
import { exportFavoriteSessions, restoreFavoriteSessions, type FavoriteSessionStore } from './favorite-sessions';

export interface StoredProgress {
  currentTime: number;
  duration: number;
  completed: boolean;
  lastOpenedAt: string;
}

export interface ReaderPreferences {
  speed: number;
  volume: number;
  fontSize: number;
  fontFamily: string;
  showSubtitles: boolean;
  showSavedWords: boolean;
  showTones: boolean;
  sessionListeningPreview: boolean;
  theme: string;
  effects: string;
  controlsMode: 'expanded' | 'compact' | 'hidden';
  /** Id de la paleta de subtítulos (`white`, `fuchsia`, …, `auto`). */
  subtitleColor: string;
  /** Tamaño del subtítulo en px; 0 = automático según la ventana. */
  subtitleFontSize: number;
}

const PROGRESS_KEY = 'mo-reader-pwa:progress:v1';
const PREFERENCES_KEY = 'mo-reader-pwa:preferences:v1';
const LAST_SESSION_KEY = 'mo-reader-pwa:last-session:v1';

export interface ReaderStateBackup {
  progress: Record<string, StoredProgress>;
  preferences: Partial<ReaderPreferences>;
  lastSessionId: string | null;
  favoriteSessions?: FavoriteSessionStore;
}

function readRecord<T>(key: string): Record<string, T> {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? '{}') as unknown;
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? value as Record<string, T>
      : {};
  } catch {
    return {};
  }
}

export function getProgress(sessionId: string): StoredProgress | undefined {
  return readRecord<StoredProgress>(PROGRESS_KEY)[sessionId];
}

export function saveProgress(sessionId: string, progress: StoredProgress): void {
  const all = readRecord<StoredProgress>(PROGRESS_KEY);
  all[sessionId] = progress;
  localStorage.setItem(PROGRESS_KEY, JSON.stringify(all));
  markBackupDirty();
}

export function getAllProgress(): Record<string, StoredProgress> {
  return readRecord<StoredProgress>(PROGRESS_KEY);
}

export function getLastSessionId(): string | null {
  return localStorage.getItem(LAST_SESSION_KEY);
}

export function saveLastSessionId(sessionId: string): void {
  if (localStorage.getItem(LAST_SESSION_KEY) !== sessionId) {
    localStorage.setItem(LAST_SESSION_KEY, sessionId);
    markBackupDirty();
  }
}

export function loadPreferences(defaults: ReaderPreferences): ReaderPreferences {
  try {
    const stored = JSON.parse(localStorage.getItem(PREFERENCES_KEY) ?? '{}') as Partial<ReaderPreferences>;
    return { ...defaults, ...stored };
  } catch {
    return defaults;
  }
}

export function savePreferences(preferences: ReaderPreferences): void {
  const serialized = JSON.stringify(preferences);
  if (localStorage.getItem(PREFERENCES_KEY) !== serialized) {
    localStorage.setItem(PREFERENCES_KEY, serialized);
    markBackupDirty();
  }
}

export function exportReaderState(): ReaderStateBackup {
  let preferences: Partial<ReaderPreferences> = {};
  try { preferences = JSON.parse(localStorage.getItem(PREFERENCES_KEY) ?? '{}') as Partial<ReaderPreferences>; } catch { /* Se exportan las demás secciones. */ }
  return { progress: getAllProgress(), preferences, lastSessionId: getLastSessionId(), favoriteSessions: exportFavoriteSessions() };
}

export function restoreReaderState(state: ReaderStateBackup): void {
  const progress = { ...getAllProgress() };
  for (const [sessionId, incoming] of Object.entries(state.progress)) {
    const current = progress[sessionId];
    if (!current || current.lastOpenedAt <= incoming.lastOpenedAt) progress[sessionId] = incoming;
  }
  localStorage.setItem(PROGRESS_KEY, JSON.stringify(progress));
  localStorage.setItem(PREFERENCES_KEY, JSON.stringify(state.preferences));
  if (state.lastSessionId) localStorage.setItem(LAST_SESSION_KEY, state.lastSessionId);
  if (state.favoriteSessions) restoreFavoriteSessions(state.favoriteSessions);
}
