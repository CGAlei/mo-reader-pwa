import type { TutorListeningSession, TutorListeningSettings } from '../domain/tutor';
import { markBackupDirty } from './backup-status';

const SETTINGS_KEY = 'mo-reader-pwa:tutor-listening-settings:v1';
const SESSION_KEY = 'mo-reader-pwa:tutor-listening-current:v1';

export const DEFAULT_TUTOR_LISTENING_SETTINGS: TutorListeningSettings = {
  sessionSize: 10,
  timerMinutes: 20,
  order: 'random',
};

export function normalizeTutorListeningSettings(input: Partial<TutorListeningSettings> | null | undefined): TutorListeningSettings {
  return {
    sessionSize: input?.sessionSize === 5 || input?.sessionSize === 10 || input?.sessionSize === 20 || input?.sessionSize === 0 ? input.sessionSize : 10,
    timerMinutes: input?.timerMinutes === 0 || input?.timerMinutes === 10 || input?.timerMinutes === 20 || input?.timerMinutes === 30 || input?.timerMinutes === 45 ? input.timerMinutes : 20,
    order: input?.order === 'recent' || input?.order === 'favorites' ? input.order : 'random',
  };
}

export function loadTutorListeningSettings(): TutorListeningSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null') as unknown;
    return normalizeTutorListeningSettings(raw && typeof raw === 'object' ? (raw as Partial<TutorListeningSettings>) : null);
  } catch {
    return DEFAULT_TUTOR_LISTENING_SETTINGS;
  }
}

export function saveTutorListeningSettings(settings: TutorListeningSettings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(normalizeTutorListeningSettings(settings)));
  markBackupDirty();
}

function normalizeSession(input: TutorListeningSession): TutorListeningSession | null {
  if (!input || typeof input !== 'object' || !Array.isArray(input.keys) || !input.keys.length) return null;
  const keys = input.keys.filter((key): key is string => typeof key === 'string');
  if (!keys.length) return null;
  return {
    keys,
    currentIndex: Math.max(0, Math.min(keys.length - 1, Math.floor(Number(input.currentIndex) || 0))),
    currentTime: Number.isFinite(input.currentTime) ? Math.max(0, input.currentTime) : 0,
    playedKeys: Array.isArray(input.playedKeys) ? input.playedKeys.filter((key): key is string => typeof key === 'string') : [],
    settings: normalizeTutorListeningSettings(input.settings),
    startedAt: typeof input.startedAt === 'string' ? input.startedAt : new Date().toISOString(),
    updatedAt: typeof input.updatedAt === 'string' ? input.updatedAt : new Date().toISOString(),
    timerEndsAt: typeof input.timerEndsAt === 'string' ? input.timerEndsAt : null,
    status: ['active', 'paused', 'completed', 'stopped', 'timer'].includes(String(input.status)) ? input.status : 'paused',
  };
}

export function loadTutorListeningSession(): TutorListeningSession | null {
  try {
    const raw = JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null') as TutorListeningSession | null;
    return raw ? normalizeSession(raw) : null;
  } catch {
    return null;
  }
}

export function saveTutorListeningSession(session: TutorListeningSession | null): void {
  if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  else localStorage.removeItem(SESSION_KEY);
  markBackupDirty();
}
