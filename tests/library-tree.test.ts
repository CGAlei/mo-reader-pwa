import { describe, expect, it } from 'vitest';
import type { ReaderSession } from '../src/domain/models';
import { buildLibraryTree, collectLibraryFolderPaths, findLibraryFolder, inferLibraryRootName, libraryBreadcrumbs, nearestExistingFolderPath, searchLibraryTree } from '../src/domain/library-tree';

function session(name: string, folderPath: string): ReaderSession {
  return {
    id: `${folderPath}::${name}`.toLocaleLowerCase(),
    category: folderPath.split('/').at(-1) ?? '',
    name,
    folderPath,
    audio: { path: `${folderPath}/${name}.mp3` },
    transcript: { path: `${folderPath}/${name}.json` },
  };
}

const sessions = [
  session('Uno', 'sessions/00 - Nuevas generaciones/Importado/Uno'),
  session('Dos', 'sessions/00 - Nuevas generaciones/Importado/Dos'),
  session('Tres', 'sessions/01 - Política/Importado/Tres'),
  session('Cuatro', 'sessions/01 - Política/Sesiones derivadas/Cuatro'),
];

describe('árbol de biblioteca', () => {
  it('construye el árbol debajo de la raíz y cuenta descendientes', () => {
    const tree = buildLibraryTree(sessions, 'sessions');

    expect(tree.name).toBe('sessions');
    expect(tree.folders.map((folder) => folder.name)).toEqual([
      '00 - Nuevas generaciones',
      '01 - Política',
    ]);
    expect(tree.totalSessions).toBe(4);

    const first = findLibraryFolder(tree, '00 - Nuevas generaciones');
    expect(first?.totalSessions).toBe(2);
    expect(first?.folders[0].name).toBe('Importado');
    expect(first?.folders[0].sessions.map((item) => item.name)).toEqual(['Dos', 'Uno']);
  });

  it('infiere la raíz y busca en sub-subdirectorios', () => {
    const tree = buildLibraryTree(sessions);
    expect(inferLibraryRootName(sessions)).toBe('sessions');

    const results = searchLibraryTree(tree, 'política');
    expect(results.folders.some((folder) => folder.name === '01 - Política')).toBe(true);
    expect(results.sessions.map(({ session }) => session.name)).toEqual(['Tres', 'Cuatro']);

    const nested = searchLibraryTree(tree, 'derivadas');
    expect(nested.folders.some((folder) => folder.name === 'Sesiones derivadas')).toBe(true);
    expect(nested.sessions[0].folder.path).toBe('01 - Política/Sesiones derivadas');
  });

  it('resuelve breadcrumbs y la carpeta existente más cercana', () => {
    const tree = buildLibraryTree(sessions, 'sessions');
    const path = '01 - Política/Sesiones derivadas';
    expect(libraryBreadcrumbs(tree, path).map((folder) => folder.name)).toEqual([
      'sessions',
      '01 - Política',
      'Sesiones derivadas',
    ]);
    expect(nearestExistingFolderPath(tree, '01 - Política/No existe/Tampoco')).toBe('01 - Política');
    expect(collectLibraryFolderPaths(tree)).toContain('01 - Política/Sesiones derivadas');
  });
});
