import { markBackupDirty } from './backup-status';

export type CollocationListeningOrder = 'random' | 'recent' | 'favorites';

export interface CollocationListeningSettings {
  version: 1;
  sessionSize: 10 | 20 | 35 | 0;
  timerMinutes: 0 | 10 | 20 | 30 | 45;
  order: CollocationListeningOrder;
}

export interface CollocationListeningSession {
  version: 1;
  id: string;
  keys: string[];
  currentIndex: number;
  currentTime: number;
  playedKeys: string[];
  settings: CollocationListeningSettings;
  startedAt: string;
  updatedAt: string;
  timerEndsAt?: string;
  endedAt?: string;
  status: 'active' | 'paused' | 'completed' | 'stopped' | 'timer';
}

const SETTINGS_KEY = 'mo-reader-pwa:collocation-listening-settings:v1';
const SESSION_KEY = 'mo-reader-pwa:collocation-listening-current:v1';

export const DEFAULT_COLLOCATION_LISTENING_SETTINGS: CollocationListeningSettings = { version: 1, sessionSize: 20, timerMinutes: 20, order: 'random' };

export function normalizeCollocationListeningSettings(input: Partial<CollocationListeningSettings> | null | undefined): CollocationListeningSettings {
  return {
    version: 1,
    sessionSize: input?.sessionSize === 10 || input?.sessionSize === 35 || input?.sessionSize === 0 ? input.sessionSize : 20,
    timerMinutes: input?.timerMinutes === 0 || input?.timerMinutes === 10 || input?.timerMinutes === 30 || input?.timerMinutes === 45 ? input.timerMinutes : 20,
    order: input?.order === 'recent' || input?.order === 'favorites' ? input.order : 'random',
  };
}

export function loadCollocationListeningSettings(): CollocationListeningSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null') as unknown;
    return normalizeCollocationListeningSettings(raw && typeof raw === 'object' ? raw as Partial<CollocationListeningSettings> : null);
  } catch {
    return DEFAULT_COLLOCATION_LISTENING_SETTINGS;
  }
}

export function saveCollocationListeningSettings(settings: CollocationListeningSettings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(normalizeCollocationListeningSettings(settings)));
  markBackupDirty();
}

function normalizeSession(input: CollocationListeningSession): CollocationListeningSession | null {
  if (!input || typeof input !== 'object' || !Array.isArray(input.keys) || !input.keys.length) return null;
  const keys = input.keys.filter((key): key is string => typeof key === 'string');
  if (!keys.length) return null;
  return {
    version: 1,
    id: typeof input.id === 'string' && input.id ? input.id : crypto.randomUUID(),
    keys,
    currentIndex: Math.max(0, Math.min(keys.length - 1, Math.floor(Number(input.currentIndex) || 0))),
    currentTime: Number.isFinite(input.currentTime) ? Math.max(0, input.currentTime) : 0,
    playedKeys: Array.isArray(input.playedKeys) ? input.playedKeys.filter((key): key is string => typeof key === 'string') : [],
    settings: normalizeCollocationListeningSettings(input.settings),
    startedAt: typeof input.startedAt === 'string' ? input.startedAt : new Date().toISOString(),
    updatedAt: typeof input.updatedAt === 'string' ? input.updatedAt : new Date().toISOString(),
    timerEndsAt: typeof input.timerEndsAt === 'string' ? input.timerEndsAt : undefined,
    endedAt: typeof input.endedAt === 'string' ? input.endedAt : undefined,
    status: ['active', 'paused', 'completed', 'stopped', 'timer'].includes(String(input.status)) ? input.status : 'paused',
  };
}

export function loadCollocationListeningSession(): CollocationListeningSession | null {
  try {
    const raw = JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null') as CollocationListeningSession | null;
    return raw ? normalizeSession(raw) : null;
  } catch {
    return null;
  }
}

export function saveCollocationListeningSession(session: CollocationListeningSession | null): void {
  if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  else localStorage.removeItem(SESSION_KEY);
  markBackupDirty();
}