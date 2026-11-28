import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportReaderState, restoreReaderState } from '../src/services/persistence';
import { getFavoriteSessions, setSessionFavorite } from '../src/services/favorite-sessions';

const storage = new Map<string, string>();

beforeEach(() => {
  storage.clear();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
});

afterEach(() => vi.unstubAllGlobals());

describe('favoritos dentro del estado del lector', () => {
  it('se exportan y restauran junto con el progreso', () => {
    setSessionFavorite('sesion-1', true);
    const state = exportReaderState();
    expect(state.favoriteSessions?.['sesion-1']).toBeTruthy();
    storage.clear();
    restoreReaderState(state);
    expect(getFavoriteSessions()).toEqual(state.favoriteSessions);
  });
});
