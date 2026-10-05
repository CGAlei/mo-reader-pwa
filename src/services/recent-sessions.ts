import type { ReaderSession } from '../domain/models';
import { getAllProgress } from './persistence';

const RECENT_KEY = 'mo-reader-pwa:recent-sessions:v1';
const MAX_RECENT = 6;

interface RecentEntry {
  sessionId: string;
  lastOpenedAt: string;
}

type RecentStore = Record<string, RecentEntry[]>;

function isRecentEntry(value: unknown): value is RecentEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<RecentEntry>;
  return typeof entry.sessionId === 'string'
    && entry.sessionId.length > 0
    && typeof entry.lastOpenedAt === 'string'
    && !Number.isNaN(Date.parse(entry.lastOpenedAt));
}

function readStore(): RecentStore {
  try {
    const value = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '{}') as unknown;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(
      Object.entries(value).flatMap(([libraryId, entries]) => (
        Array.isArray(entries) ? [[libraryId, entries.filter(isRecentEntry).slice(0, MAX_RECENT)]] : []
      )),
    );
  } catch {
    return {};
  }
}

function normalizeRoot(value: string): string {
  return value.trim().replace(/\\/g, '/').replace(/^\.+\//, '').replace(/\/{2,}/g, '/').replace(/\/$/, '').toLocaleLowerCase();
}

export function getLibraryId(rootName: string | undefined, files: readonly { path: string }[]): string {
  const explicitRoot = normalizeRoot(rootName ?? '');
  if (explicitRoot) return `root:${explicitRoot}`;
  const roots = files
    .map(({ path }) => path.replace(/\\/g, '/').split('/').filter(Boolean)[0] ?? '')
    .map(normalizeRoot)
    .filter(Boolean);
  return `files:${[...new Set(roots)].sort().join('|') || 'default'}`;
}

export function saveRecentSession(libraryId: string, sessionId: string, lastOpenedAt = new Date().toISOString()): void {
  if (!libraryId || !sessionId || Number.isNaN(Date.parse(lastOpenedAt))) return;
  const store = readStore();
  const entries = [
    { sessionId, lastOpenedAt },
    ...(Array.isArray(store[libraryId]) ? store[libraryId] : []).filter((entry) => entry?.sessionId !== sessionId),
  ].slice(0, MAX_RECENT);
  store[libraryId] = entries;
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(store));
  } catch {
    // El historial de recientes es auxiliar y nunca debe impedir abrir una sesión.
  }
}

export function getRecentSessions(libraryId: string, sessions: readonly ReaderSession[]): ReaderSession[] {
  const byId = new Map(sessions.map((session) => [session.id, session]));
  const scoped = readStore()[libraryId] ?? [];
  if (scoped.length) {
    return scoped
      .filter((entry) => byId.has(entry.sessionId))
      .sort((left, right) => right.lastOpenedAt.localeCompare(left.lastOpenedAt))
      .map((entry) => byId.get(entry.sessionId)!)
      .slice(0, MAX_RECENT);
  }

  // Preserve the pre-library history the first time a library is opened.
  const progress = getAllProgress();
  return sessions
    .filter((session) => progress[session.id]?.lastOpenedAt)
    .sort((left, right) => progress[right.id].lastOpenedAt.localeCompare(progress[left.id].lastOpenedAt))
    .slice(0, MAX_RECENT);
}
