import type { ReaderSession } from './models';

export interface LibraryTreeFolder {
  name: string;
  path: string;
  folders: LibraryTreeFolder[];
  sessions: ReaderSession[];
  totalSessions: number;
}

export interface LibrarySearchResults {
  folders: LibraryTreeFolder[];
  sessions: Array<{ folder: LibraryTreeFolder; session: ReaderSession }>;
}

function normalizePath(value: string): string {
  return value.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/{2,}/g, '/').replace(/^\/+|\/+$/g, '');
}

function pathParts(value: string): string[] {
  return normalizePath(value).split('/').filter(Boolean);
}

function sameName(left: string, right: string): boolean {
  return left.localeCompare(right, undefined, { sensitivity: 'accent' }) === 0;
}

function stripRoot(parts: string[], rootName: string): string[] {
  if (rootName && parts.length && sameName(parts[0], rootName)) return parts.slice(1);
  return parts;
}

function createFolder(name: string, path: string): LibraryTreeFolder {
  return { name, path, folders: [], sessions: [], totalSessions: 0 };
}

function joinPath(parent: string, name: string): string {
  return parent ? `${parent}/${name}` : name;
}

function sortFolder(folder: LibraryTreeFolder): number {
  folder.folders.sort((left, right) => left.name.localeCompare(right.name, 'es', { sensitivity: 'base' }));
  folder.sessions.sort((left, right) => left.name.localeCompare(right.name, 'es', { sensitivity: 'base' }));
  let total = folder.sessions.length;
  for (const child of folder.folders) total += sortFolder(child);
  folder.totalSessions = total;
  return total;
}

export function inferLibraryRootName(sessions: readonly ReaderSession[]): string {
  for (const session of sessions) {
    const parts = pathParts(session.folderPath);
    if (parts.length) return parts[0];
  }
  return '';
}

export function buildLibraryTree(
  sessions: readonly ReaderSession[],
  rootName = inferLibraryRootName(sessions),
): LibraryTreeFolder {
  const root = createFolder(rootName || 'Biblioteca', '');
  for (const session of sessions) {
    const parts = stripRoot(pathParts(session.folderPath), rootName);
    // `folderPath` es la carpeta de la propia sesión. Para navegar mostramos
    // la carpeta que la contiene y dejamos la sesión como hoja, sin un nivel
    // redundante con el mismo nombre.
    parts.pop();
    let folder = root;
    for (const part of parts) {
      let child = folder.folders.find((candidate) => candidate.name === part);
      if (!child) {
        child = createFolder(part, joinPath(folder.path, part));
        folder.folders.push(child);
      }
      folder = child;
    }
    folder.sessions.push(session);
  }
  sortFolder(root);
  return root;
}

export function findLibraryFolder(root: LibraryTreeFolder, path: string): LibraryTreeFolder | null {
  const parts = pathParts(path);
  let folder: LibraryTreeFolder = root;
  for (const part of parts) {
    const next = folder.folders.find((candidate) => candidate.name === part);
    if (!next) return null;
    folder = next;
  }
  return folder;
}

export function nearestExistingFolderPath(root: LibraryTreeFolder, path: string): string {
  const parts = pathParts(path);
  while (parts.length) {
    const candidate = parts.join('/');
    if (findLibraryFolder(root, candidate)) return candidate;
    parts.pop();
  }
  return '';
}

export function collectLibraryFolderPaths(root: LibraryTreeFolder): string[] {
  const paths: string[] = [];
  const visit = (folder: LibraryTreeFolder) => {
    if (folder.path) paths.push(folder.path);
    for (const child of folder.folders) visit(child);
  };
  visit(root);
  return paths;
}

export function libraryBreadcrumbs(root: LibraryTreeFolder, path: string): LibraryTreeFolder[] {
  const existing = nearestExistingFolderPath(root, path);
  const crumbs: LibraryTreeFolder[] = [root];
  const parts = pathParts(existing);
  let folder = root;
  for (const part of parts) {
    const next = folder.folders.find((candidate) => candidate.name === part);
    if (!next) break;
    crumbs.push(next);
    folder = next;
  }
  return crumbs;
}

export function searchLibraryTree(root: LibraryTreeFolder, query: string): LibrarySearchResults {
  const normalized = query.trim().toLocaleLowerCase();
  const folders: LibraryTreeFolder[] = [];
  const sessions: Array<{ folder: LibraryTreeFolder; session: ReaderSession }> = [];
  if (!normalized) return { folders, sessions };

  const visit = (folder: LibraryTreeFolder) => {
    for (const session of folder.sessions) {
      const haystack = `${session.name} ${folder.path} ${session.category}`.toLocaleLowerCase();
      if (haystack.includes(normalized)) sessions.push({ folder, session });
    }
    for (const child of folder.folders) {
      const haystack = `${child.name} ${child.path}`.toLocaleLowerCase();
      if (haystack.includes(normalized)) folders.push(child);
      visit(child);
    }
  };
  visit(root);
  folders.sort((left, right) => left.path.localeCompare(right.path, 'es', { sensitivity: 'base' }));
  sessions.sort((left, right) => (
    left.folder.path.localeCompare(right.folder.path, 'es', { sensitivity: 'base' })
    || left.session.name.localeCompare(right.session.name, 'es', { sensitivity: 'base' })
  ));
  return { folders, sessions };
}

export function folderLabel(path: string): string {
  const parts = pathParts(path);
  return parts.at(-1) ?? 'Biblioteca';
}
