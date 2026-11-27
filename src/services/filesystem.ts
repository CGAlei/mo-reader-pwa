import type { LibraryFile } from '../domain/models';
import { isTimeoutError, withTimeout } from './async';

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

export interface LibraryDirectoryHandleReference {
  path: string;
  handle: FileSystemDirectoryHandleLike;
}

export type DirectoryPermissionStatus = 'granted' | 'prompt' | 'denied' | 'unknown' | 'timeout';

export interface DirectoryWalkProgress {
  directories: number;
  files: number;
  path: string;
}

export interface DirectoryWalkIssue {
  path: string;
  message: string;
}

export interface DirectoryWalkOptions {
  onProgress?: (progress: DirectoryWalkProgress) => void;
  onIssue?: (issue: DirectoryWalkIssue) => void;
  stepTimeoutMs?: number;
}

export interface DirectoryWalkReport {
  entries: LibraryFileHandleReference[];
  directories: LibraryDirectoryHandleReference[];
  issues: DirectoryWalkIssue[];
  rootFailed: boolean;
}

const DEFAULT_STEP_TIMEOUT_MS = 4_000;
const DEFAULT_PERMISSION_TIMEOUT_MS = 1_500;
const WRITE_STEP_TIMEOUT_MS = 8_000;

declare global {
  interface Window {
    showDirectoryPicker?: () => Promise<FileSystemDirectoryHandleLike>;
  }

  interface HTMLInputElement {
    webkitdirectory: boolean;
  }
}

interface WalkState {
  entries: LibraryFileHandleReference[];
  directoryHandles: LibraryDirectoryHandleReference[];
  issues: DirectoryWalkIssue[];
  directoriesCount: number;
  files: number;
  stepTimeoutMs: number;
  options: DirectoryWalkOptions;
}

function reportIssue(state: WalkState, path: string, reason: unknown): void {
  const detail = reason instanceof Error ? reason.message : 'Error desconocido.';
  const message = isTimeoutError(reason) ? `${detail} La carpeta se omitió para no bloquear la biblioteca.` : detail;
  const issue = { path, message };
  state.issues.push(issue);
  state.options.onIssue?.(issue);
}

async function walkDirectory(
  handle: FileSystemDirectoryHandleLike,
  prefix: string,
  state: WalkState,
): Promise<boolean> {
  const current = prefix ? `${prefix}/${handle.name}` : handle.name;
  state.directoriesCount += 1;
  state.directoryHandles.push({ path: current, handle });
  state.options.onProgress?.({ directories: state.directoriesCount, files: state.files, path: current });

  let iterator: AsyncIterableIterator<FileSystemFileHandleLike | FileSystemDirectoryHandleLike>;
  try {
    iterator = handle.values();
  } catch (reason) {
    reportIssue(state, current, reason);
    return false;
  }

  while (true) {
    let next: IteratorResult<FileSystemFileHandleLike | FileSystemDirectoryHandleLike>;
    try {
      next = await withTimeout(
        iterator.next(),
        state.stepTimeoutMs,
        `La carpeta "${current}" no respondió en ${state.stepTimeoutMs} ms.`,
      );
    } catch (reason) {
      reportIssue(state, current, reason);
      return false;
    }
    if (next.done) return true;

    const entry = next.value;
    if (entry.kind === 'file') {
      const path = `${current}/${entry.name}`;
      state.entries.push({ path, handle: entry });
      state.files += 1;
      state.options.onProgress?.({ directories: state.directoriesCount, files: state.files, path });
    } else {
      // Un subdirectorio roto no debe tirar abajo toda la biblioteca.
      await walkDirectory(entry, current, state);
    }
  }
}

export async function walkDirectoryReport(
  root: FileSystemDirectoryHandleLike,
  options: DirectoryWalkOptions = {},
): Promise<DirectoryWalkReport> {
  const state: WalkState = {
    entries: [],
    directoryHandles: [],
    issues: [],
    directoriesCount: 0,
    files: 0,
    stepTimeoutMs: options.stepTimeoutMs ?? DEFAULT_STEP_TIMEOUT_MS,
    options,
  };
  const rootOk = await walkDirectory(root, '', state);
  return { entries: state.entries, directories: state.directoryHandles, issues: state.issues, rootFailed: !rootOk };
}

export async function collectDirectoryFileHandles(
  root: FileSystemDirectoryHandleLike,
  options?: DirectoryWalkOptions,
): Promise<LibraryFileHandleReference[]> {
  return (await walkDirectoryReport(root, options)).entries;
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

export async function filesFromHandleReferences(entries: LibraryFileHandleReference[]): Promise<LibraryFile[]> {
  const output = new Array<LibraryFile>(entries.length);
  const concurrency = Math.min(6, entries.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (cursor < entries.length) {
      const index = cursor++;
      const entry = entries[index];
      output[index] = { path: entry.path, file: await withTimeout(entry.handle.getFile(), 8_000, `No se pudo abrir ${entry.path}.`) };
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

export async function libraryPathExists(
  root: FileSystemDirectoryHandleLike,
  path: string,
  timeoutMs = 2_000,
): Promise<boolean> {
  if (!root.getDirectoryHandle || !root.getFileHandle) return false;
  try {
    await withTimeout(fileFromRelativePath(root, path), timeoutMs, `La ruta ${path} no respondió.`);
    return true;
  } catch {
    return false;
  }
}

export function libraryFilesFromPaths(root: FileSystemDirectoryHandleLike, paths: readonly string[]): LibraryFile[] {
  return paths.map((path) => ({ path, handle: { getFile: () => fileFromRelativePath(root, path) } }));
}

export async function materializeLibraryFile(entry: LibraryFile): Promise<LibraryFile & { file: File }> {
  if (entry.file) return { ...entry, file: entry.file };
  if (!entry.handle) throw new Error(`No se puede volver a abrir el archivo ${entry.path}. Relee la carpeta actual.`);
  return { ...entry, file: await withTimeout(entry.handle.getFile(), 8_000, `No se pudo abrir ${entry.path}.`) };
}

export async function directoryPermissionStatus(
  handle: FileSystemDirectoryHandleLike,
  timeoutMs = DEFAULT_PERMISSION_TIMEOUT_MS,
): Promise<DirectoryPermissionStatus> {
  if (!handle.queryPermission) return 'unknown';
  try {
    const status = await withTimeout(
      handle.queryPermission({ mode: 'read' }),
      timeoutMs,
      `El permiso de la carpeta "${handle.name}" no respondió.`,
    );
    return status === 'granted' || status === 'prompt' || status === 'denied' ? status : 'unknown';
  } catch (reason) {
    return isTimeoutError(reason) ? 'timeout' : 'unknown';
  }
}

export async function ensureDirectoryPermission(
  handle: FileSystemDirectoryHandleLike,
  request: boolean,
  mode: 'read' | 'readwrite' = 'read',
  timeoutMs = 2_500,
): Promise<boolean> {
  const status = await directoryPermissionStatus(handle, timeoutMs);
  if (status === 'granted') return true;
  if (status === 'denied' || status === 'timeout') return false;
  if (!request || !handle.requestPermission) {
    // Navegadores sin queryPermission: se mantiene el comportamiento anterior.
    return status === 'unknown';
  }
  try {
    return await withTimeout(handle.requestPermission({ mode }), timeoutMs, 'El permiso no respondió.') === 'granted';
  } catch {
    return false;
  }
}

// Debe llamarse directamente desde un gesto del usuario (click/tap), antes de
// cualquier await, para que Chrome conserve la activación transitoria.
export async function requestDirectoryPermission(
  handle: FileSystemDirectoryHandleLike,
  mode: 'read' | 'readwrite' = 'read',
  timeoutMs = 2_500,
): Promise<boolean> {
  if (!handle.requestPermission) return false;
  try {
    return await withTimeout(
      handle.requestPermission({ mode }),
      timeoutMs,
      `El permiso de la carpeta "${handle.name}" no respondió.`,
    ) === 'granted';
  } catch {
    return false;
  }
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

export function normalizeLibraryPath(value: string): string {
  return value.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/{2,}/g, '/').replace(/^\/+|\/+$/g, '');
}

export async function writeTranslationToSessionFolder(
  sessionFolder: FileSystemDirectoryHandleLike,
  name: string,
  translation: Blob,
): Promise<void> {
  if (!sessionFolder.getFileHandle) throw new Error('La carpeta de la sesión no permite crear archivos.');
  const fileHandle = await withTimeout(
    sessionFolder.getFileHandle(`${name}.es.json`, { create: true }),
    WRITE_STEP_TIMEOUT_MS,
    'La carpeta de la sesión no respondió al crear la traducción.',
  );
  if (!fileHandle.createWritable) throw new Error('El navegador no permite escribir la traducción.');
  const writable = await withTimeout(
    fileHandle.createWritable(),
    WRITE_STEP_TIMEOUT_MS,
    'El navegador no respondió al abrir la traducción para escribir.',
  );
  await withTimeout(writable.write(translation), WRITE_STEP_TIMEOUT_MS, 'La escritura de la traducción no respondió.');
  await withTimeout(writable.close(), WRITE_STEP_TIMEOUT_MS, 'El cierre de la traducción no respondió.');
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
