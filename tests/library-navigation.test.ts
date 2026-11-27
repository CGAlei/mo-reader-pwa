import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearLibraryNavigation, loadLibraryNavigation, saveLibraryNavigation } from '../src/services/library-navigation';

function createStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    clear() { values.clear(); },
    getItem(key: string) { return values.get(key) ?? null; },
    key(index: number) { return [...values.keys()][index] ?? null; },
    removeItem(key: string) { values.delete(key); },
    setItem(key: string, value: string) { values.set(key, String(value)); },
  } as Storage;
}

let storage: Storage;

beforeEach(() => {
  storage = createStorage();
  vi.stubGlobal('localStorage', storage);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('memoria de navegación de biblioteca', () => {
  it('guarda y recupera la carpeta actual y las ramas expandidas', () => {
    saveLibraryNavigation('root:sessions', {
      currentPath: '04 - Filosofía/Importado',
      expanded: ['04 - Filosofía', '04 - Filosofía/Importado', '04 - Filosofía/Importado'],
    });

    expect(loadLibraryNavigation('root:sessions')).toEqual({
      currentPath: '04 - Filosofía/Importado',
      expanded: ['04 - Filosofía', '04 - Filosofía/Importado'],
    });
  });

  it('normaliza barras y no mezcla bibliotecas distintas', () => {
    saveLibraryNavigation('root:uno', { currentPath: '/Tema/Sub/', expanded: ['/Tema/'] });

    expect(loadLibraryNavigation('root:uno')?.currentPath).toBe('Tema/Sub');
    expect(loadLibraryNavigation('root:dos')).toBeNull();
  });

  it('olvida solo la biblioteca indicada', () => {
    saveLibraryNavigation('root:uno', { currentPath: 'A', expanded: ['A'] });
    saveLibraryNavigation('root:dos', { currentPath: 'B', expanded: ['B'] });

    clearLibraryNavigation('root:uno');

    expect(loadLibraryNavigation('root:uno')).toBeNull();
    expect(loadLibraryNavigation('root:dos')?.currentPath).toBe('B');
  });
});
