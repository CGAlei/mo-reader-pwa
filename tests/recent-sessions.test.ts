import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getLibraryId, getRecentSessions, saveRecentSession } from '../src/services/recent-sessions';
import type { ReaderSession } from '../src/domain/models';

const sessions = (['uno', 'dos', 'tres'] as const).map((name) => ({ id: `${name}-id`, name, category: 'Tema', folderPath: `sessions/${name}`, audio: { path: `${name}.mp3`, file: new File([''], `${name}.mp3`) }, transcript: { path: `${name}.json`, file: new File(['{}'], `${name}.json`) } })) satisfies ReaderSession[];

const storage = new Map<string, string>();

beforeEach(() => {
  storage.clear();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    clear: () => storage.clear(),
  });
});

afterEach(() => vi.unstubAllGlobals());

describe('recent sessions by library', () => {
  it('uses the selected root as a stable library identity', () => {
    expect(getLibraryId('Filosofía', [])).toBe('root:filosofía');
    expect(getLibraryId(undefined, [{ path: 'Tecnología/sessions/a.json' }])).toBe('files:tecnología');
  });

  it('does not mix histories from different libraries', () => {
    saveRecentSession('root:uno', 'uno-id', '2026-10-03T10:00:00.000Z');
    saveRecentSession('root:dos', 'dos-id', '2026-10-03T11:00:00.000Z');
    expect(getRecentSessions('root:uno', sessions)).toEqual([sessions[0]]);
    expect(getRecentSessions('root:dos', sessions)).toEqual([sessions[1]]);
  });

  it('falls back to the old global progress when no scoped history exists', () => {
    localStorage.setItem('mo-reader-pwa:progress:v1', JSON.stringify({ 'tres-id': { currentTime: 1, duration: 2, completed: false, lastOpenedAt: '2026-10-03T12:00:00.000Z' } }));
    expect(getRecentSessions('root:tres', sessions)).toEqual([sessions[2]]);
  });

  it('deduplicates, orders and limits each library to six sessions', () => {
    const manySessions = Array.from({ length: 8 }, (_, index) => ({ ...sessions[0], id: `id-${index}`, name: `Sesión ${index}` }));
    manySessions.forEach((session, index) => saveRecentSession('root:tema', session.id, `2026-10-03T${String(index).padStart(2, '0')}:00:00.000Z`));
    saveRecentSession('root:tema', 'id-5', '2026-10-03T12:00:00.000Z');
    expect(getRecentSessions('root:tema', manySessions).map((session) => session.id)).toEqual(['id-5', 'id-7', 'id-6', 'id-4', 'id-3', 'id-2']);
  });

  it('ignores malformed stored entries and does not block when storage is full', () => {
    storage.set('mo-reader-pwa:recent-sessions:v1', JSON.stringify({ 'root:tema': [null, { sessionId: 'uno-id' }, { sessionId: 'dos-id', lastOpenedAt: 'invalid' }] }));
    expect(getRecentSessions('root:tema', sessions)).toEqual([]);
    vi.stubGlobal('localStorage', { getItem: () => '{}', setItem: () => { throw new Error('QuotaExceededError'); } });
    expect(() => saveRecentSession('root:tema', 'uno-id')).not.toThrow();
  });
});
