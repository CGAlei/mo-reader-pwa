import { Unzip, UnzipInflate, Zip, ZipDeflate, ZipPassThrough } from 'fflate';

// El backup se genera en streaming para no materializar todos los audios y el
// ZIP completo en el montón de JS. En tablets Android con poca memoria esto
// evita que la pestaña se cierre por OOM. Los bytes nunca se acumulan: cada
// fragmento se vuelca al destino (OPFS en disco o Blob respaldado por el
// navegador) y se descarta.

const FLUSH_THRESHOLD_BYTES = 4 * 1024 * 1024;
const CHUNK_BYTES = 4 * 1024 * 1024;

type Bytes = Uint8Array<ArrayBuffer>;

const PENDING_BACKUP_KEY = 'mo-reader-pwa:backup-temp:v1';

function readPendingBackupName(): string | null {
  try { return globalThis.localStorage?.getItem(PENDING_BACKUP_KEY) ?? null; } catch { return null; }
}

function writePendingBackupName(name: string | null): void {
  try {
    if (name) globalThis.localStorage?.setItem(PENDING_BACKUP_KEY, name);
    else globalThis.localStorage?.removeItem(PENDING_BACKUP_KEY);
  } catch { /* almacenamiento no disponible */ }
}

export interface ArchiveSource {
  name: string;
  /** `true` guarda la entrada sin DEFLATE; úsalo para audio MP3 ya comprimido. */
  stored?: boolean;
  parts(): AsyncIterable<Bytes> | Iterable<Bytes>;
}

export interface ArchiveResult {
  blob: Blob;
  cleanup(): Promise<void>;
}

export interface ArchiveSink {
  write(chunk: Bytes): Promise<void>;
  finish(): Promise<ArchiveResult>;
  abort(): Promise<void>;
}

export async function* blobChunks(blob: Blob, chunkSize = CHUNK_BYTES): AsyncGenerator<Bytes> {
  for (let offset = 0; offset < blob.size; offset += chunkSize) {
    yield new Uint8Array(await blob.slice(offset, offset + chunkSize).arrayBuffer());
  }
}

export function* byteChunks(bytes: Bytes, chunkSize = CHUNK_BYTES): Generator<Bytes> {
  for (let offset = 0; offset < bytes.byteLength; offset += chunkSize) {
    yield bytes.subarray(offset, offset + chunkSize);
  }
}

function concatBytes(parts: readonly Bytes[], size: number): Bytes {
  const output = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.byteLength;
  }
  return output;
}

// Lee un único archivo del ZIP sin descomprimir el resto. Devuelve su contenido
// (pequeño, para el manifiesto) junto con el conjunto de nombres presentes, de
// modo que se pueda validar la integridad antes de escribir nada.
export async function readZipEntry(blob: Blob, targetName: string, chunkSize = CHUNK_BYTES): Promise<{ data: Bytes; names: Set<string> }> {
  const names = new Set<string>();
  const parts: Bytes[] = [];
  let size = 0;
  const state: { error: Error | null } = { error: null };
  const unzipper = new Unzip();
  unzipper.register(UnzipInflate);
  unzipper.onfile = (entry) => {
    names.add(entry.name);
    const capture = entry.name === targetName;
    entry.ondata = (error, chunk) => {
      if (error) {
        state.error = error;
        return;
      }
      if (capture && chunk.length) {
        parts.push(chunk.slice());
        size += chunk.byteLength;
      }
    };
    entry.start();
  };

  for (let offset = 0; offset < blob.size; offset += chunkSize) {
    if (state.error) break;
    const slice = new Uint8Array(await blob.slice(offset, offset + chunkSize).arrayBuffer());
    try {
      unzipper.push(slice, offset + chunkSize >= blob.size);
    } catch (reason) {
      state.error = reason instanceof Error ? reason : new Error('El archivo ZIP no es válido.');
      break;
    }
  }
  if (state.error) throw state.error;
  return { data: concatBytes(parts, size), names };
}

export interface ZipAudioTarget {
  mimeType: string;
}

export interface ArchiveProgress {
  done: number;
  total: number;
}

// Recorre el ZIP descomprimiendo cada audio de uno en uno y lo entrega a
// `persist`. La RAM queda acotada al audio mayor: nunca hay dos archivos de
// audio vivos a la vez. `resolveTarget` devuelve null para los archivos que no
// interesan (manifiesto u otros).
export async function importZipAudio(
  blob: Blob,
  resolveTarget: (name: string) => ZipAudioTarget | null,
  persist: (name: string, audio: Blob, target: ZipAudioTarget) => Promise<void>,
  total = 0,
  onProgress?: (progress: ArchiveProgress) => void,
  chunkSize = CHUNK_BYTES,
): Promise<void> {
  const state: { error: Error | null } = { error: null };
  let done = 0;
  let pending: Promise<void>[] = [];
  const unzipper = new Unzip();
  unzipper.register(UnzipInflate);
  unzipper.onfile = (entry) => {
    const target = resolveTarget(entry.name);
    if (!target) {
      entry.ondata = (error) => { if (error) state.error = error; };
      entry.start();
      return;
    }
    let parts: Bytes[] = [];
    entry.ondata = (error, chunk, final) => {
      if (state.error) return;
      if (error) {
        state.error = error;
        return;
      }
      if (chunk.length) {
        parts.push(chunk.slice());
      }
      if (final) {
        const audio = new Blob(parts, { type: target.mimeType });
        parts = [];
        pending.push(persist(entry.name, audio, target).then(() => { done += 1; onProgress?.({ done, total }); }));
      }
    };
    entry.start();
  };

  for (let offset = 0; offset < blob.size; offset += chunkSize) {
    if (state.error) break;
    const slice = new Uint8Array(await blob.slice(offset, offset + chunkSize).arrayBuffer());
    try {
      unzipper.push(slice, offset + chunkSize >= blob.size);
    } catch (reason) {
      state.error = reason instanceof Error ? reason : new Error('El archivo ZIP no es válido.');
      break;
    }
    // Backpressure: vaciamos las escrituras antes de seguir leyendo.
    if (pending.length) {
      await Promise.all(pending);
      pending = [];
    }
  }
  await Promise.all(pending);
  if (state.error) throw state.error;
}

function createBlobSink(mimeType: string): ArchiveSink {
  let parts: BlobPart[] = [];
  return {
    async write(chunk) {
      // Envolver cada fragmento en un Blob permite que el navegador lo respalde
      // en almacenamiento temporal y libera el Uint8Array de inmediato.
      parts.push(new Blob([chunk]));
    },
    async finish() {
      const blob = new Blob(parts, { type: mimeType });
      parts = [];
      return { blob, cleanup: async () => undefined };
    },
    async abort() {
      parts = [];
    },
  };
}

// Guarda el ZIP en el Origin Private File System (disco) cuando el navegador lo
// permite; el archivo resultante es un Blob respaldado por disco, no por RAM.
// Si OPFS no está disponible se cae a un sink en memoria respaldado por Blob.
export async function createPersistentSink(mimeType: string): Promise<ArchiveSink> {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.storage?.getDirectory !== 'function') return createBlobSink(mimeType);
    const root = await navigator.storage.getDirectory();
    // Nombre único por exportación para no pisar una descarga en curso. Antes
    // de crear uno nuevo eliminamos el temporal anterior si quedó huérfano
    // (p. ej. la pestaña se cerró antes de la limpieza programada).
    const previous = readPendingBackupName();
    if (previous) {
      try { await root.removeEntry(previous); } catch { /* ya eliminado */ }
    }
    const name = `mo-reader-backup-${Date.now()}.zip`;
    const handle = await root.getFileHandle(name, { create: true });
    writePendingBackupName(name);
    const writable = await handle.createWritable();
    let closed = false;
    const remove = async (): Promise<void> => {
      try { await root.removeEntry(name); } catch { /* ya eliminado */ }
      if (readPendingBackupName() === name) writePendingBackupName(null);
    };
    return {
      async write(chunk) {
        await writable.write(chunk);
      },
      async finish() {
        if (!closed) {
          await writable.close();
          closed = true;
        }
        const blob = await handle.getFile();
        return { blob, cleanup: remove };
      },
      async abort() {
        try {
          if (!closed) {
            await writable.abort();
            closed = true;
          }
        } catch { /* la escritura pudo no iniciar */ }
        await remove();
      },
    };
  } catch {
    return createBlobSink(mimeType);
  }
}

export async function buildZipArchive(sources: readonly ArchiveSource[], sink: ArchiveSink, onProgress?: (progress: ArchiveProgress) => void): Promise<ArchiveResult> {
  const state: { error: Error | null } = { error: null };
  let queued: Bytes[] = [];
  let queuedBytes = 0;
  let flushing: Promise<void> = Promise.resolve();

  const flush = (): Promise<void> => {
    if (!queued.length) return flushing;
    const batch = queued;
    queued = [];
    queuedBytes = 0;
    flushing = flushing
      .then(async () => {
        for (const chunk of batch) await sink.write(chunk);
      })
      .catch((reason: unknown) => {
        if (!state.error) state.error = reason instanceof Error ? reason : new Error('No se pudo escribir el backup.');
      });
    return flushing;
  };

  const zip = new Zip((error, chunk) => {
    if (error) {
      state.error = error;
      return;
    }
    // Copiamos el fragmento porque fflate puede reutilizar su búfer interno.
    queued.push(chunk.slice());
    queuedBytes += chunk.byteLength;
  });

  try {
    for (let index = 0; index < sources.length; index += 1) {
      if (state.error) break;
      const source = sources[index];
      const entry = source.stored ? new ZipPassThrough(source.name) : new ZipDeflate(source.name, { level: 1 });
      zip.add(entry);
      for await (const part of source.parts()) {
        if (state.error) break;
        entry.push(part, false);
        // Vaciamos al destino en cuanto superamos el umbral para acotar la RAM.
        if (queuedBytes >= FLUSH_THRESHOLD_BYTES) await flush();
      }
      entry.push(new Uint8Array(0), true);
      await flush();
      if (!state.error) onProgress?.({ done: index + 1, total: sources.length });
    }
    zip.end();
    await flush();
    if (state.error) throw state.error;
    return await sink.finish();
  } catch (reason) {
    await sink.abort().catch(() => undefined);
    throw reason instanceof Error ? reason : new Error('No se pudo crear el archivo de backup.');
  }
}