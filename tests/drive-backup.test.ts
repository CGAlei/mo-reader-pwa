import { describe, expect, it } from 'vitest';
import { buildBackupFileName, parseUploadedBytes, selectExpiredBackups, type DriveBackupFile } from '../src/services/drive-backup';

function backup(id: string, day: number, device = 'Linux'): DriveBackupFile {
  return {
    id,
    name: `mo-reader-backup-2026-11-${String(day).padStart(2, '0')}.zip`,
    size: 1024,
    createdTime: new Date(Date.UTC(2026, 10, day, 12)).toISOString(),
    device,
  };
}

describe('nombres y reanudación de backups en Drive', () => {
  it('genera un nombre ordenable y estable', () => {
    expect(buildBackupFileName(new Date(2026, 10, 21, 14, 5, 9))).toBe('mo-reader-backup-2026-11-21-14-05-09.zip');
    expect(buildBackupFileName(new Date(2027, 0, 2, 3, 4, 5))).toBe('mo-reader-backup-2027-01-02-03-04-05.zip');
  });

  it('interpreta la cabecera Range de una subida reanudable', () => {
    expect(parseUploadedBytes('bytes=0-8388607')).toBe(8388608);
    expect(parseUploadedBytes('bytes=0-0')).toBe(1);
    expect(parseUploadedBytes(null)).toBe(0);
    expect(parseUploadedBytes('basura')).toBe(0);
  });
});

describe('retención de backups en la nube', () => {
  it('conserva los 10 más recientes y elimina el resto', () => {
    const files = Array.from({ length: 12 }, (_, index) => backup(`b${index + 1}`, index + 1));
    const expired = selectExpiredBackups(files).map((file) => file.id).sort();
    expect(expired).toEqual(['b1', 'b2']);
  });

  it('nunca borra el único backup de un dispositivo aunque sea antiguo', () => {
    const files = [
      ...Array.from({ length: 12 }, (_, index) => backup(`pc${index + 1}`, index + 1, 'Linux')),
      backup('android1', 1, 'Android'),
      backup('android2', 2, 'Android'),
    ];
    const expired = selectExpiredBackups(files).map((file) => file.id).sort();
    // pc1 y pc2 salen por antigüedad; android2 se conserva por ser el último de Android.
    expect(expired).toEqual(['android1', 'pc1', 'pc2']);
  });

  it('con keep=0 conserva solo el más reciente de cada dispositivo', () => {
    const files = [backup('a1', 1, 'A'), backup('a2', 2, 'A'), backup('b1', 3, 'B')];
    expect(selectExpiredBackups(files, 0).map((file) => file.id)).toEqual(['a1']);
  });
});