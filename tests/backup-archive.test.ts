import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync } from 'fflate';
import { blobChunks, buildZipArchive, byteChunks, createPersistentSink, type ArchiveSource } from '../src/services/backup-archive';

describe('archivo de backup por streaming', () => {
  it('empaqueta JSON y audio grande por lotes y permite descomprimirlos', async () => {
    const payload = { palabra: '学习', items: Array.from({ length: 2_000 }, (_, index) => index) };
    const manifest = strToU8(JSON.stringify(payload));
    // 6 MB supera el umbral de vaciado y fuerza varios lotes al sink.
    const audio = new Uint8Array(6 * 1024 * 1024);
    for (let index = 0; index < audio.length; index += 1) audio[index] = index % 251;

    const sources: ArchiveSource[] = [
      { name: 'mo-reader-backup.json', parts: () => byteChunks(manifest) },
      { name: 'audio/x.mp3', stored: true, parts: () => blobChunks(new Blob([audio])) },
    ];

    const sink = await createPersistentSink('application/zip');
    const { blob, cleanup } = await buildZipArchive(sources, sink);
    expect(blob.type).toBe('application/zip');

    const archive = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    expect(JSON.parse(strFromU8(archive['mo-reader-backup.json']))).toEqual(payload);
    expect(archive['audio/x.mp3'].byteLength).toBe(audio.byteLength);
    expect(archive['audio/x.mp3'][5 * 1024 * 1024]).toBe(audio[5 * 1024 * 1024]);

    await cleanup();
  });

  it('aborta y limpia el destino cuando la fuente falla', async () => {
    let aborted = false;
    const sink = {
      async write() { throw new Error('disco lleno'); },
      async finish() { return { blob: new Blob(), cleanup: async () => undefined }; },
      async abort() { aborted = true; },
    };
    const sources: ArchiveSource[] = [
      { name: 'a.json', parts: () => byteChunks(strToU8('{"a":1}')) },
      { name: 'audio/x.mp3', stored: true, parts: () => blobChunks(new Blob([new Uint8Array(5 * 1024 * 1024)])) },
    ];
    await expect(buildZipArchive(sources, sink)).rejects.toThrow(/disco lleno/);
    expect(aborted).toBe(true);
  });
});
