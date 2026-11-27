const STORAGE_PREFIX = 'mo-reader-library-navigation-v1:';
const MAX_EXPANDED = 500;

export interface LibraryNavigationState {
  currentPath: string;
  expanded: string[];
}

function storageKey(libraryId: string): string {
  return `${STORAGE_PREFIX}${libraryId}`;
}

function normalizePath(value: unknown): string {
  return typeof value === 'string'
    ? value.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/\/{2,}/g, '/')
    : '';
}

export function loadLibraryNavigation(libraryId: string): LibraryNavigationState | null {
  if (!libraryId) return null;
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(storageKey(libraryId));
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<LibraryNavigationState>;
    return {
      currentPath: normalizePath(value.currentPath),
      expanded: Array.isArray(value.expanded)
        ? [...new Set(value.expanded.map(normalizePath).filter(Boolean))].slice(0, MAX_EXPANDED)
        : [],
    };
  } catch {
    return null;
  }
}

export function saveLibraryNavigation(libraryId: string, state: LibraryNavigationState): void {
  if (!libraryId) return;
  try {
    if (typeof localStorage === 'undefined') return;
    const expanded = [...new Set(state.expanded.map(normalizePath).filter(Boolean))].slice(0, MAX_EXPANDED);
    localStorage.setItem(storageKey(libraryId), JSON.stringify({
      currentPath: normalizePath(state.currentPath),
      expanded,
    }));
  } catch {
    // La memoria de navegación es auxiliar: si falla, el árbol vuelve a la raíz.
  }
}

export function clearLibraryNavigation(libraryId: string): void {
  if (!libraryId) return;
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(storageKey(libraryId));
  } catch {
    // Sin localStorage no hay memoria que borrar.
  }
}
