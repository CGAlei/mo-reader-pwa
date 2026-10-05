import { DEFAULT_LISTENING_SETTINGS, mergeCoverageRanges, normalizeListeningSession, normalizeListeningSettings, type ListeningData, type ListeningExposureEvent, type ListeningSessionRecord, type ListeningSettings } from '../domain/listening';
import { markBackupDirty } from './backup-status';

const SETTINGS_KEY = 'mo-reader-pwa:listening-settings:v1';
const CURRENT_KEY = 'mo-reader-pwa:listening-current:v1';
const SESSION_PREVIEW_KEY = 'mo-reader-pwa:listening-session-preview:v1';
const HISTORY_KEY = 'mo-reader-pwa:listening-history:v1';
const EXPOSURE_EVENTS_KEY = 'mo-reader-pwa:listening-exposure-events:v1';
const MAX_HISTORY = 200;
const MAX_EXPOSURE_EVENTS = 10_000;

function parseJson(key: string): unknown {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') as unknown; }
  catch { return null; }
}

export function loadListeningSettings(): ListeningSettings {
  const raw = parseJson(SETTINGS_KEY);
  return normalizeListeningSettings(raw && typeof raw === 'object' ? raw as Partial<ListeningSettings> : null);
}

export function saveListeningSettings(settings: ListeningSettings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(normalizeListeningSettings(settings)));
  markBackupDirty();
}

export function loadCurrentListeningSession(): ListeningSessionRecord | null {
  const raw = parseJson(CURRENT_KEY);
  if (!raw || typeof raw !== 'object') return null;
  const normalized = normalizeListeningSession(raw as ListeningSessionRecord);
  return normalized.words.length ? normalized : null;
}

export function saveCurrentListeningSession(session: ListeningSessionRecord | null): void {
  if (session) localStorage.setItem(CURRENT_KEY, JSON.stringify(normalizeListeningSession(session)));
  else localStorage.removeItem(CURRENT_KEY);
  markBackupDirty();
}

export function loadSessionPreviewListeningSession(sourceSessionId?: string): ListeningSessionRecord | null {
  const raw = parseJson(SESSION_PREVIEW_KEY);
  if (!raw || typeof raw !== 'object') return null;
  const normalized = normalizeListeningSession(raw as ListeningSessionRecord);
  if (!normalized.words.length || sourceSessionId && normalized.sourceSessionId !== sourceSessionId) return null;
  return normalized;
}

export function saveSessionPreviewListeningSession(session: ListeningSessionRecord | null): void {
  if (session) localStorage.setItem(SESSION_PREVIEW_KEY, JSON.stringify(normalizeListeningSession(session)));
  else localStorage.removeItem(SESSION_PREVIEW_KEY);
  markBackupDirty();
}

export function loadListeningHistory(): ListeningSessionRecord[] {
  const raw = parseJson(HISTORY_KEY);
  if (!Array.isArray(raw)) return [];
  return raw.filter((item) => item && typeof item === 'object').map((item) => normalizeListeningSession(item as ListeningSessionRecord)).filter((item) => item.words.length).slice(0, MAX_HISTORY);
}

export function finishListeningSession(session: ListeningSessionRecord): void {
  const normalized = normalizeListeningSession(session);
  const history = [normalized, ...loadListeningHistory().filter((item) => item.id !== normalized.id)].slice(0, MAX_HISTORY);
  localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
  localStorage.removeItem(CURRENT_KEY);
  markBackupDirty();
}

export function finishSessionPreviewListeningSession(session: ListeningSessionRecord): void {
  const normalized = normalizeListeningSession(session);
  const history = [normalized, ...loadListeningHistory().filter((item) => item.id !== normalized.id)].slice(0, MAX_HISTORY);
  localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
  localStorage.removeItem(SESSION_PREVIEW_KEY);
  markBackupDirty();
}

function normalizeExposureEvent(input: unknown): ListeningExposureEvent | null {
  if (!input || typeof input !== 'object') return null;
  const value = input as Partial<ListeningExposureEvent>;
  if (typeof value.word !== 'string' || !value.word.trim() || typeof value.startedAt !== 'string' || typeof value.endedAt !== 'string') return null;
  const causes: ListeningExposureEvent['cause'][] = ['completed', 'manual-skip', 'interruption', 'decode-error', 'session-stop'];
  return {
    version: 1,
    id: typeof value.id === 'string' && value.id ? value.id : crypto.randomUUID(),
    word: value.word.trim(),
    sessionId: typeof value.sessionId === 'string' ? value.sessionId : undefined,
    sourceSessionId: typeof value.sourceSessionId === 'string' ? value.sourceSessionId : undefined,
    startedAt: value.startedAt,
    endedAt: value.endedAt,
    listenedMs: Number.isFinite(value.listenedMs) ? Math.max(0, value.listenedMs!) : 0,
    durationMs: Number.isFinite(value.durationMs) ? Math.max(0, value.durationMs!) : 0,
    completionRatio: Number.isFinite(value.completionRatio) ? Math.max(0, Math.min(1, value.completionRatio!)) : 0,
    cause: causes.includes(value.cause!) ? value.cause! : 'interruption',
    recommendationReason: typeof value.recommendationReason === 'string' ? value.recommendationReason : undefined,
    coveredRanges: Array.isArray(value.coveredRanges)
      ? mergeCoverageRanges(value.coveredRanges.filter((range): range is [number, number] => Array.isArray(range) && range.length === 2 && range.every((item) => typeof item === 'number' && Number.isFinite(item))))
      : undefined,
  };
}

export function loadListeningExposureEvents(): ListeningExposureEvent[] {
  const raw = parseJson(EXPOSURE_EVENTS_KEY);
  if (!Array.isArray(raw)) return [];
  return raw.map(normalizeExposureEvent).filter((event): event is ListeningExposureEvent => Boolean(event)).slice(-MAX_EXPOSURE_EVENTS);
}

export function appendListeningExposureEvent(event: ListeningExposureEvent): void {
  const normalized = normalizeExposureEvent(event);
  if (!normalized) return;
  const events = loadListeningExposureEvents();
  if (events.some((item) => item.id === normalized.id)) return;
  localStorage.setItem(EXPOSURE_EVENTS_KEY, JSON.stringify([...events, normalized].slice(-MAX_EXPOSURE_EVENTS)));
  markBackupDirty();
}

export function exportListeningData(): ListeningData {
  return { version: 3, settings: loadListeningSettings(), current: loadCurrentListeningSession(), sessionPreview: loadSessionPreviewListeningSession(), history: loadListeningHistory(), exposureEvents: loadListeningExposureEvents() };
}

export function normalizeListeningData(input: unknown): ListeningData {
  if (!input || typeof input !== 'object') return { version: 3, settings: DEFAULT_LISTENING_SETTINGS, current: null, sessionPreview: null, history: [], exposureEvents: [] };
  const source = input as Partial<ListeningData>;
  const current = source.current && typeof source.current === 'object' ? normalizeListeningSession(source.current) : null;
  const sessionPreview = source.sessionPreview && typeof source.sessionPreview === 'object' ? normalizeListeningSession(source.sessionPreview) : null;
  const history = Array.isArray(source.history) ? source.history.filter((item) => item && typeof item === 'object').map((item) => normalizeListeningSession(item)).filter((item) => item.words.length).slice(0, MAX_HISTORY) : [];
  const exposureEvents = Array.isArray(source.exposureEvents) ? source.exposureEvents.map(normalizeExposureEvent).filter((event): event is ListeningExposureEvent => Boolean(event)).slice(-MAX_EXPOSURE_EVENTS) : [];
  return { version: 3, settings: normalizeListeningSettings(source.settings), current: current?.words.length ? current : null, sessionPreview: sessionPreview?.words.length ? sessionPreview : null, history, exposureEvents };
}

export function restoreListeningData(input: unknown): void {
  const incoming = normalizeListeningData(input);
  const existingHistory = loadListeningHistory();
  const merged = new Map(existingHistory.map((item) => [item.id, item]));
  for (const item of incoming.history) {
    const current = merged.get(item.id);
    if (!current || current.updatedAt <= item.updatedAt) merged.set(item.id, item);
  }
  const history = [...merged.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, MAX_HISTORY);
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(incoming.settings));
  localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
  const current = loadCurrentListeningSession();
  if (incoming.current && (!current || current.updatedAt <= incoming.current.updatedAt)) localStorage.setItem(CURRENT_KEY, JSON.stringify(incoming.current));
  const sessionPreview = loadSessionPreviewListeningSession();
  if (incoming.sessionPreview && (!sessionPreview || sessionPreview.updatedAt <= incoming.sessionPreview.updatedAt)) localStorage.setItem(SESSION_PREVIEW_KEY, JSON.stringify(incoming.sessionPreview));
  const existingEvents = new Map(loadListeningExposureEvents().map((event) => [event.id, event]));
  for (const event of incoming.exposureEvents) existingEvents.set(event.id, event);
  localStorage.setItem(EXPOSURE_EVENTS_KEY, JSON.stringify([...existingEvents.values()].sort((a, b) => a.endedAt.localeCompare(b.endedAt)).slice(-MAX_EXPOSURE_EVENTS)));
}
