import type { LibraryFile } from '../domain/models';

export interface FileSystemFileHandleLike {
  kind: 'file';
  name: string;
  getFile(): Promise<File>;
  createWritable?(): Promise<{ write(data: Blob | BufferSource | string): Promise<void>; close(): Promise<void> }>;
}

export interface FileSystemDirectoryHandleLike {
  kind: 'directory';
  name: string;
  values(): AsyncIterableIterator<FileSystemFileHandleLike | FileSystemDirectoryHandleLike>;
  getDirectoryHandle?(name: string, options?: { create?: boolean }): Promise<FileSystemDirectoryHandleLike>;
  getFileHandle?(name: string, options?: { create?: boolean }): Promise<FileSystemFileHandleLike>;
  queryPermission?(descriptor?: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
  requestPermission?(descriptor?: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
  isSameEntry?(other: FileSystemDirectoryHandleLike): Promise<boolean>;
}

export interface LibraryFileHandleReference {
  path: string;
  handle: FileSystemFileHandleLike;
}

declare global {
  interface Window {
    showDirectoryPicker?: () => Promise<FileSystemDirectoryHandleLike>;
  }

  interface HTMLInputElement {
    webkitdirectory: boolean;
  }
}

async function walkDirectory(
  handle: FileSystemDirectoryHandleLike,
  prefix: string,
  output: LibraryFileHandleReference[],
): Promise<void> {
  const current = prefix ? `${prefix}/${handle.name}` : handle.name;
  for await (const entry of handle.values()) {
    if (entry.kind === 'file') {
      output.push({ path: `${current}/${entry.name}`, handle: entry });
    } else {
      await walkDirectory(entry, current, output);
    }
  }
}

export function supportsDirectoryPicker(): boolean {
  return typeof window.showDirectoryPicker === 'function';
}

export async function pickDirectoryFiles(): Promise<LibraryFile[]> {
  const root = await pickDirectoryHandle();
  return filesFromDirectoryHandle(root);
}

export async function pickDirectoryHandle(): Promise<FileSystemDirectoryHandleLike> {
  if (!window.showDirectoryPicker) throw new Error('El selector de carpetas no está disponible.');
  return window.showDirectoryPicker();
}

export async function filesFromDirectoryHandle(root: FileSystemDirectoryHandleLike): Promise<LibraryFile[]> {
  return filesFromHandleReferences(await collectDirectoryFileHandles(root));
}

export async function collectDirectoryFileHandles(root: FileSystemDirectoryHandleLike): Promise<LibraryFileHandleReference[]> {
  const entries: LibraryFileHandleReference[] = [];
  await walkDirectory(root, '', entries);
  return entries;
}

export async function filesFromHandleReferences(entries: LibraryFileHandleReference[]): Promise<LibraryFile[]> {
  const output = new Array<LibraryFile>(entries.length);
  const concurrency = Math.min(6, entries.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (cursor < entries.length) {
      const index = cursor++;
      const entry = entries[index];
      output[index] = { path: entry.path, file: await entry.handle.getFile() };
    }
  }));
  return output;
}

export function libraryFilesFromHandleReferences(entries: readonly LibraryFileHandleReference[]): LibraryFile[] {
  return entries.map((entry) => ({ path: entry.path, handle: entry.handle }));
}

async function fileFromRelativePath(root: FileSystemDirectoryHandleLike, path: string): Promise<File> {
  const parts = path.replace(/\\/g, '/').split('/').filter(Boolean);
  if (parts[0] === root.name) parts.shift();
  const fileName = parts.pop();
  if (!fileName || !root.getDirectoryHandle) throw new Error(`No se puede resolver ${path}. Relee la carpeta actual.`);
  let directory = root;
  for (const part of parts) {
    const next = await directory.getDirectoryHandle?.(part, { create: false });
    if (!next) throw new Error(`No se encontró la carpeta de ${path}. Relee la carpeta actual.`);
    directory = next;
  }
  const fileHandle = await directory.getFileHandle?.(fileName, { create: false });
  if (!fileHandle) throw new Error(`No se encontró ${path}. Relee la carpeta actual.`);
  return fileHandle.getFile();
}

export function libraryFilesFromPaths(root: FileSystemDirectoryHandleLike, paths: readonly string[]): LibraryFile[] {
  return paths.map((path) => ({ path, handle: { getFile: () => fileFromRelativePath(root, path) } }));
}

export async function materializeLibraryFile(entry: LibraryFile): Promise<LibraryFile & { file: File }> {
  if (entry.file) return { ...entry, file: entry.file };
  if (!entry.handle) throw new Error(`No se puede volver a abrir el archivo ${entry.path}. Relee la carpeta actual.`);
  return { ...entry, file: await entry.handle.getFile() };
}

export async function ensureDirectoryPermission(
  handle: FileSystemDirectoryHandleLike,
  request: boolean,
  mode: 'read' | 'readwrite' = 'read',
): Promise<boolean> {
  if (!handle.queryPermission) return true;
  if (await handle.queryPermission({ mode }) === 'granted') return true;
  if (!request || !handle.requestPermission) return false;
  return await handle.requestPermission({ mode }) === 'granted';
}

export async function writeGeneratedSession(
  root: FileSystemDirectoryHandleLike,
  directoryPath: string,
  name: string,
  audio: Blob,
  transcript: Blob,
  audioFilename = `${name}.mp3`,
): Promise<void> {
  if (!root.getDirectoryHandle || !root.getFileHandle) throw new Error('El navegador no permite escribir sesiones en la carpeta seleccionada.');
  let destination = root;
  for (const part of directoryPath.replace(/\\/g, '/').split('/').filter(Boolean)) {
    const next = await destination.getDirectoryHandle?.(part, { create: true });
    if (!next) throw new Error(`No se pudo crear la carpeta ${part}.`);
    destination = next;
  }
  const sessionHandle = await destination.getDirectoryHandle?.(name, { create: true });
  if (!sessionHandle?.getFileHandle) throw new Error('No se pudo crear la carpeta de la nueva sesión.');
  const write = async (fileName: string, content: Blob): Promise<void> => {
    const fileHandle = await sessionHandle.getFileHandle!(fileName, { create: true });
    if (!fileHandle.createWritable) throw new Error('El navegador no permite escribir archivos en la carpeta seleccionada.');
    const writable = await fileHandle.createWritable();
    await writable.write(content);
    await writable.close();
  };
  await write(audioFilename, audio);
  await write(`${name}.json`, transcript);
}

export async function writeSessionTranslation(root: FileSystemDirectoryHandleLike, folderPath: string, name: string, translation: Blob): Promise<void> {
  if (!root.getDirectoryHandle) throw new Error('El navegador no permite escribir la traducción en la carpeta seleccionada.');
  let directory = root;
  const parts = folderPath.replace(/\\/g, '/').split('/').filter(Boolean);
  const start = parts[0] === root.name ? 1 : 0;
  for (const part of parts.slice(start)) directory = await directory.getDirectoryHandle!(part, { create: false });
  const sessionHandle = directory;
  if (!sessionHandle.getFileHandle) throw new Error('No se encontró la carpeta de la sesión.');
  const fileHandle = await sessionHandle.getFileHandle(`${name}.es.json`, { create: true });
  if (!fileHandle.createWritable) throw new Error('El navegador no permite escribir la traducción.');
  const writable = await fileHandle.createWritable();
  await writable.write(translation);
  await writable.close();
}

export function filesFromInput(fileList: FileList): LibraryFile[] {
  return Array.from(fileList).map((file) => ({
    path: file.webkitRelativePath || file.name,
    file,
  }));
}
