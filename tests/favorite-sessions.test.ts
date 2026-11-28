import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportFavoriteSessions, getFavoriteSessions, isSessionFavorite, restoreFavoriteSessions, setSessionFavorite, toggleSessionFavorite } from '../src/services/favorite-sessions';

const storage = new Map<string, string>();

beforeEach(() => {
  storage.clear();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
});

afterEach(() => vi.unstubAllGlobals());

describe('favoritos de sesión', () => {
  it('marca, consulta y desmarca una sesión', () => {
    expect(isSessionFavorite('sesion-1')).toBe(false);
    setSessionFavorite('sesion-1', true);
    expect(isSessionFavorite('sesion-1')).toBe(true);
    expect(Object.keys(getFavoriteSessions())).toEqual(['sesion-1']);
    toggleSessionFavorite('sesion-1');
    expect(isSessionFavorite('sesion-1')).toBe(false);
    expect(getFavoriteSessions()).toEqual({});
  });

  it('ignora registros dañados y exporta sólo los válidos', () => {
    storage.set('mo-reader-pwa:favorite-sessions:v1', JSON.stringify({ buena: '2026-11-27T10:00:00.000Z', mala: 'ayer', vacia: '' }));
    expect(getFavoriteSessions()).toEqual({ buena: '2026-11-27T10:00:00.000Z' });
    expect(exportFavoriteSessions()).toEqual({ buena: '2026-11-27T10:00:00.000Z' });
  });

  it('restaura favoritos sin perder los existentes y conserva la fecha más reciente', () => {
    setSessionFavorite('existente', true);
    const restored = restoreFavoriteSessions({
      existente: '2099-01-01T00:00:00.000Z',
      nueva: '2026-11-27T10:00:00.000Z',
      rota: 'no-es-fecha',
    });
    expect(Object.keys(restored).sort()).toEqual(['existente', 'nueva']);
    expect(restored.existente).toBe('2099-01-01T00:00:00.000Z');
    expect(isSessionFavorite('nueva')).toBe(true);
  });
});
