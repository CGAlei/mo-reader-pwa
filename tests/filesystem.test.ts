import { describe, expect, it } from 'vitest';
import { directoryPermissionStatus, ensureDirectoryPermission, filesFromDirectoryHandle, libraryFilesFromHandleReferences, libraryFilesFromPaths, materializeLibraryFile, requestDirectoryPermission, walkDirectoryReport, writeGeneratedSession, writeTranslationToSessionFolder, type FileSystemDirectoryHandleLike, type FileSystemFileHandleLike } from '../src/services/filesystem';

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

describe('recorrido tolerante a fallos de Chrome', () => {
  it('no se queda esperando si la raíz nunca responde', async () => {
    const never = new Promise<void>(() => {});
    const root: FileSystemDirectoryHandleLike = {
      kind: 'directory',
      name: 'sessions',
      async *values() { await never; },
    };

    const report = await walkDirectoryReport(root, { stepTimeoutMs: 20 });

    expect(report.rootFailed).toBe(true);
    expect(report.entries).toHaveLength(0);
    expect(report.issues[0]?.message).toContain('no respondió');
  });

  it('omite una subcarpeta rota y conserva los demás archivos', async () => {
    const never = new Promise<void>(() => {});
    const file: FileSystemFileHandleLike = {
      kind: 'file',
      name: 'ok.json',
      async getFile() { return new File(['{}'], 'ok.json'); },
    };
    const broken: FileSystemDirectoryHandleLike = {
      kind: 'directory',
      name: 'roto',
      async *values() { await never; },
    };
    const root: FileSystemDirectoryHandleLike = {
      kind: 'directory',
      name: 'sessions',
      async *values() { yield broken; yield file; },
    };

    const report = await walkDirectoryReport(root, { stepTimeoutMs: 20 });

    expect(report.rootFailed).toBe(false);
    expect(report.entries.map((entry) => entry.path)).toContain('sessions/ok.json');
    expect(report.issues.some((issue) => issue.path === 'sessions/roto')).toBe(true);
  });

  it('trata un permiso que no responde como inválido y no lo espera para siempre', async () => {
    const never = new Promise<PermissionState>(() => {});
    const handle: FileSystemDirectoryHandleLike = {
      kind: 'directory',
      name: 'sessions',
      async *values() { /* vacío */ },
      queryPermission() { return never; },
    };

    await expect(directoryPermissionStatus(handle, 20)).resolves.toBe('timeout');
    await expect(ensureDirectoryPermission(handle, true, 'read', 20)).resolves.toBe(false);
  });

  it('mantiene el comportamiento anterior cuando el navegador no expone queryPermission', async () => {
    const handle: FileSystemDirectoryHandleLike = {
      kind: 'directory',
      name: 'sessions',
      async *values() { /* vacío */ },
    };

    await expect(directoryPermissionStatus(handle, 20)).resolves.toBe('unknown');
    await expect(ensureDirectoryPermission(handle, false, 'read', 20)).resolves.toBe(true);
  });
});

describe('permiso solicitado desde un gesto', () => {
  it('devuelve true cuando Chrome concede el permiso', async () => {
    const handle: FileSystemDirectoryHandleLike = {
      kind: 'directory',
      name: 'sessions',
      async *values() { /* vacío */ },
      async requestPermission() { return 'granted'; },
    };

    await expect(requestDirectoryPermission(handle, 'read', 50)).resolves.toBe(true);
  });

  it('no espera para siempre si el permiso no responde', async () => {
    const never = new Promise<PermissionState>(() => {});
    const handle: FileSystemDirectoryHandleLike = {
      kind: 'directory',
      name: 'sessions',
      async *values() { /* vacío */ },
      requestPermission() { return never; },
    };

    await expect(requestDirectoryPermission(handle, 'read', 20)).resolves.toBe(false);
  });

  it('devuelve false si el navegador no expone requestPermission', async () => {
    const handle: FileSystemDirectoryHandleLike = {
      kind: 'directory',
      name: 'sessions',
      async *values() { /* vacío */ },
    };

    await expect(requestDirectoryPermission(handle, 'read', 20)).resolves.toBe(false);
  });
});

describe('escritura de traducción por handle directo', () => {
  it('recorre y devuelve el handle de la carpeta de la sesión', async () => {
    const file: FileSystemFileHandleLike = {
      kind: 'file',
      name: 'Sesion.json',
      async getFile() { return new File(['{}'], 'Sesion.json'); },
    };
    const folder: FileSystemDirectoryHandleLike = {
      kind: 'directory',
      name: 'Sesion',
      async *values() { yield file; },
    };
    const root: FileSystemDirectoryHandleLike = {
      kind: 'directory',
      name: 'sessions',
      async *values() { yield folder; },
    };

    const report = await walkDirectoryReport(root);

    expect(report.directories.map((entry) => entry.path)).toContain('sessions/Sesion');
  });

  it('escribe el .es.json usando la carpeta de la sesión, sin resolver la ruta desde la raíz', async () => {
    let written = '';
    const fileHandle: FileSystemFileHandleLike = {
      kind: 'file',
      name: 'Sesion.es.json',
      async getFile() { return new File([], 'Sesion.es.json'); },
      async createWritable() {
        return {
          async write(data) { written = data instanceof Blob ? await data.text() : String(data); },
          async close() { /* vacío */ },
        };
      },
    };
    const folder: FileSystemDirectoryHandleLike = {
      kind: 'directory',
      name: 'Sesion',
      async *values() { /* vacío */ },
      async getFileHandle() { return fileHandle; },
    };

    await writeTranslationToSessionFolder(folder, 'Sesion', new Blob(['{"segments":[]}']));

    expect(written).toBe('{"segments":[]}');
  });
});
