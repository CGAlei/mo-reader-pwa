import { describe, expect, it } from 'vitest';
import { filesFromDirectoryHandle, libraryFilesFromHandleReferences, libraryFilesFromPaths, materializeLibraryFile, writeGeneratedSession, type FileSystemDirectoryHandleLike, type FileSystemFileHandleLike } from '../src/services/filesystem';

describe('filesFromDirectoryHandle', () => {
  it('materializa los archivos con concurrencia limitada para que las sesiones queden listas', async () => {
    let opened = 0;
    const files: FileSystemFileHandleLike[] = Array.from({ length: 12 }, (_, index) => ({
      kind: 'file',
      name: `${index}.json`,
      async getFile() {
        opened += 1;
        return new File(['{}'], `${index}.json`, { type: 'application/json' });
      },
    }));
    const root: FileSystemDirectoryHandleLike = {
      kind: 'directory',
      name: 'sessions',
      async *values() { yield* files; },
    };

    const result = await filesFromDirectoryHandle(root);

    expect(result).toHaveLength(12);
    expect(result[0].path).toBe('sessions/0.json');
    expect(result[0].file?.name).toBe('0.json');
    expect(opened).toBe(12);
  });

  it('construye el índice sin abrir archivos y materializa solo el elegido', async () => {
    let opened = 0;
    const handle: FileSystemFileHandleLike = {
      kind: 'file',
      name: 'sesion.mp3',
      async getFile() {
        opened += 1;
        return new File(['audio'], 'sesion.mp3', { type: 'audio/mpeg' });
      },
    };
    const indexed = libraryFilesFromHandleReferences([{ path: 'Tema/sesion.mp3', handle }]);
    expect(indexed).toHaveLength(1);
    expect(indexed[0].file).toBeUndefined();
    expect(opened).toBe(0);
    const materialized = await materializeLibraryFile(indexed[0]);
    expect(materialized.file.name).toBe('sesion.mp3');
    expect(opened).toBe(1);
  });

  it('resuelve una ruta ligera desde la carpeta raíz solo al abrir la sesión', async () => {
    let opened = 0;
    const audioHandle: FileSystemFileHandleLike = {
      kind: 'file', name: 'Lección.mp3',
      async getFile() { opened += 1; return new File(['audio'], 'Lección.mp3', { type: 'audio/mpeg' }); },
    };
    const lesson: FileSystemDirectoryHandleLike = {
      kind: 'directory', name: 'Lección',
      async *values() { yield audioHandle; },
      async getDirectoryHandle() { throw new Error('No hay más subcarpetas'); },
      async getFileHandle(name) { return name === audioHandle.name ? audioHandle : Promise.reject(new Error('No existe')); },
    };
    const root: FileSystemDirectoryHandleLike = {
      kind: 'directory', name: 'Filosofía',
      async *values() { yield lesson; },
      async getDirectoryHandle(name) { return name === lesson.name ? lesson : Promise.reject(new Error('No existe')); },
    };
    const indexed = libraryFilesFromPaths(root, ['Filosofía/Lección/Lección.mp3']);
    expect(opened).toBe(0);
    expect((await materializeLibraryFile(indexed[0])).file.name).toBe('Lección.mp3');
    expect(opened).toBe(1);
  });

  it('crea todos los niveles de la ruta temática al guardar una sesión', async () => {
    const written = new Map<string, Blob | BufferSource | string>();
    const directories: string[] = [];
    const makeDirectory = (path: string): FileSystemDirectoryHandleLike => ({
      kind: 'directory',
      name: path.split('/').at(-1) ?? path,
      async *values() { /* vacío */ },
      async getDirectoryHandle(name) {
        const next = `${path}/${name}`;
        directories.push(next);
        return makeDirectory(next);
      },
      async getFileHandle(name) {
        return {
          kind: 'file',
          name,
          async getFile() { return new File([], name); },
          async createWritable() {
            return { async write(data) { written.set(`${path}/${name}`, data); }, async close() { /* vacío */ } };
          },
        };
      },
    });

    await writeGeneratedSession(
      makeDirectory('sessions'),
      '05 - Psicología, hábitos y vida/Sesiones derivadas',
      'Ansiedad · D01',
      new Blob(['audio']),
      new Blob(['{}']),
    );

    expect(directories).toContain('sessions/05 - Psicología, hábitos y vida/Sesiones derivadas/Ansiedad · D01');
    expect(written.has('sessions/05 - Psicología, hábitos y vida/Sesiones derivadas/Ansiedad · D01/Ansiedad · D01.mp3')).toBe(true);
    expect(written.has('sessions/05 - Psicología, hábitos y vida/Sesiones derivadas/Ansiedad · D01/Ansiedad · D01.json')).toBe(true);
  });
});
