import type { EnrichmentBackupSummary } from './enrichment-backup';
import { base64UrlEncode, defaultDeviceName, driveFetch, getDriveSettings, getDriveTokens, setDriveFolderId } from './drive-auth';

// Transporte del ZIP de backup hacia Google Drive.
//
// La subida es reanudable: si se corta la conexión, se pregunta a Google cuántos
// bytes recibió y se continúa desde ahí en lugar de empezar de cero. Un backup
// con audio puede ocupar decenas de MB y en Android la red se corta a menudo.

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_NAME = 'Mo Reader';
export const BACKUP_PREFIX = 'mo-reader-backup-';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const CHUNK_BYTES = 8 * 1024 * 1024; // múltiplo de 256 KiB, como exige Drive
const MAX_RETRIES = 5;
const RETENTION = 10;

export interface DriveBackupFile {
  id: string;
  name: string;
  size: number;
  createdTime: string;
  device: string;
}

export interface UploadProgress {
  (uploadedBytes: number, totalBytes: number): void;
}

interface DriveFileResource {
  id?: string;
  name?: string;
  size?: string;
  createdTime?: string;
  appProperties?: Record<string, string>;
}

interface DriveListResponse {
  files?: DriveFileResource[];
  nextPageToken?: string;
}

export class DriveHttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'DriveHttpError';
    this.status = status;
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function buildBackupFileName(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0');
  const stamp = [
    date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate()),
    pad(date.getHours()), pad(date.getMinutes()), pad(date.getSeconds()),
  ].join('-');
  return `${BACKUP_PREFIX}${stamp}.zip`;
}

/** Byte siguiente según la cabecera `Range` de una subida reanudable. */
export function parseUploadedBytes(rangeHeader: string | null): number {
  const match = /^bytes=(\d+)-(\d+)$/.exec(rangeHeader?.trim() ?? '');
  return match ? Number(match[2]) + 1 : 0;
}

/**
 * Devuelve los backups que deben borrarse: conserva los `keep` más recientes y,
 * además, el más reciente de cada dispositivo, para que un equipo con muchos
 * backups no deje a otro sin ninguna copia.
 */
export function selectExpiredBackups(files: readonly DriveBackupFile[], keep = RETENTION): DriveBackupFile[] {
  const sorted = [...files].sort((a, b) => b.createdTime.localeCompare(a.createdTime));
  const newest = sorted.slice(0, Math.max(0, keep));
  const kept = new Set(newest.map((file) => file.id));
  const devices = new Set(newest.map((file) => file.device));
  for (const file of sorted.slice(newest.length)) {
    if (!devices.has(file.device)) {
      kept.add(file.id);
      devices.add(file.device);
    }
  }
  return sorted.filter((file) => !kept.has(file.id));
}

async function driveError(response: Response): Promise<Error> {
  let detail = '';
  try {
    const payload = await response.json() as { error?: { message?: string } };
    detail = payload.error?.message ?? '';
  } catch {
    /* respuesta sin JSON */
  }
  const suffix = detail ? `: ${detail}` : '';
  return new DriveHttpError(response.status, `Google Drive respondió ${response.status}${suffix}`);
}

function toBackupFile(resource: DriveFileResource): DriveBackupFile {
  const device = resource.appProperties?.device?.trim();
  return {
    id: resource.id ?? '',
    name: resource.name ?? 'mo-reader-backup.zip',
    size: Number(resource.size ?? 0),
    createdTime: resource.createdTime ?? new Date(0).toISOString(),
    device: device || 'Dispositivo',
  };
}

async function findOrCreateFolder(): Promise<string> {
  const cached = getDriveTokens()?.folderId;
  if (cached) return cached;

  const query = encodeURIComponent(`name = '${FOLDER_NAME}' and mimeType = '${FOLDER_MIME}' and trashed = false`);
  const listResponse = await driveFetch(`${DRIVE_API}/files?q=${query}&orderBy=createdTime desc&pageSize=10&fields=files(id,name,createdTime)`);
  if (!listResponse.ok) throw await driveError(listResponse);
  const list = await listResponse.json() as DriveListResponse;
  const existing = list.files?.find((file) => Boolean(file.id))?.id;
  if (existing) {
    setDriveFolderId(existing);
    return existing;
  }

  const createResponse = await driveFetch(`${DRIVE_API}/files?fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify({ name: FOLDER_NAME, mimeType: FOLDER_MIME }),
  });
  if (!createResponse.ok) throw await driveError(createResponse);
  const created = await createResponse.json() as DriveFileResource;
  if (!created.id) throw new Error('Google Drive no devolvió el identificador de la carpeta.');
  setDriveFolderId(created.id);
  return created.id;
}

export async function listDriveBackups(): Promise<DriveBackupFile[]> {
  try {
    return await listBackupsInFolder();
  } catch (reason) {
    // La carpeta pudo borrarse desde Drive: se olvida la caché y se recrea.
    if (reason instanceof DriveHttpError && reason.status === 404) {
      setDriveFolderId(null);
      return listBackupsInFolder();
    }
    throw reason;
  }
}

async function listBackupsInFolder(): Promise<DriveBackupFile[]> {
  const folderId = await findOrCreateFolder();
  const files: DriveBackupFile[] = [];
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({
      q: `'${folderId}' in parents and trashed = false and name contains '${BACKUP_PREFIX}'`,
      orderBy: 'createdTime desc',
      pageSize: '100',
      fields: 'nextPageToken,files(id,name,size,createdTime,appProperties)',
    });
    if (pageToken) params.set('pageToken', pageToken);
    const response = await driveFetch(`${DRIVE_API}/files?${params.toString()}`);
    if (!response.ok) throw await driveError(response);
    const page = await response.json() as DriveListResponse;
    for (const resource of page.files ?? []) {
      if (resource.id) files.push(toBackupFile(resource));
    }
    pageToken = page.nextPageToken;
  } while (pageToken);
  return files;
}

async function startUploadSession(size: number, metadata: Record<string, unknown>): Promise<string | null> {
  const response = await driveFetch(`${DRIVE_UPLOAD_API}/files?uploadType=resumable&fields=id,name,size,createdTime,appProperties`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': 'application/zip',
      'X-Upload-Content-Length': String(size),
    },
    body: JSON.stringify(metadata),
  });
  if (!response.ok) throw await driveError(response);
  // Si CORS no expone `Location`, se usa la subida multipart como alternativa.
  return response.headers.get('Location');
}

async function uploadMultipart(blob: Blob, metadata: Record<string, unknown>, onProgress?: UploadProgress): Promise<DriveBackupFile> {
  const boundary = `mo-reader-${base64UrlEncode(crypto.getRandomValues(new Uint8Array(12)))}`;
  // Blob compuesto: el navegador lo envía en streaming sin copiar los MB a RAM.
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: application/zip\r\n\r\n`,
    blob,
    `\r\n--${boundary}--`,
  ]);
  onProgress?.(0, blob.size);
  const response = await driveFetch(`${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=id,name,size,createdTime,appProperties`, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
  });
  if (!response.ok) throw await driveError(response);
  const uploaded = await response.json() as DriveFileResource;
  if (!uploaded.id) throw new Error('Google Drive no devolvió el archivo subido.');
  assertUploadedSize(uploaded, blob.size);
  onProgress?.(blob.size, blob.size);
  return toBackupFile(uploaded);
}

/** El tamaño final es la única comprobación fiable de que no se perdió un fragmento. */
function assertUploadedSize(uploaded: DriveFileResource, expected: number): void {
  if (uploaded.size !== undefined && Number(uploaded.size) !== expected) {
    if (uploaded.id) void removeDriveFile(uploaded.id).catch(() => undefined);
    throw new Error('Google Drive guardó un archivo incompleto. Se reintentará en la próxima subida.');
  }
}

async function queryUploadedBytes(sessionUrl: string, total: number, fallback: number): Promise<number> {
  try {
    const response = await fetch(sessionUrl, {
      method: 'PUT',
      headers: { 'Content-Range': `bytes */${total}` },
    });
    if (response.status === 308) return parseUploadedBytes(response.headers.get('Range')) || fallback;
    if (response.ok) return total;
  } catch {
    /* sin red: se reintenta desde el último punto conocido */
  }
  return fallback;
}

async function uploadResumable(blob: Blob, metadata: Record<string, unknown>, onProgress?: UploadProgress): Promise<DriveBackupFile> {
  const sessionUrl = await startUploadSession(blob.size, metadata);
  if (!sessionUrl) return uploadMultipart(blob, metadata, onProgress);
  const total = blob.size;
  let offset = 0;
  let failures = 0;
  let lastError: Error | null = null;

  while (offset < total) {
    const end = Math.min(offset + CHUNK_BYTES, total) - 1;
    const chunk = new Uint8Array(await blob.slice(offset, end + 1).arrayBuffer());
    let response: Response;
    try {
      response = await fetch(sessionUrl, {
        method: 'PUT',
        headers: { 'Content-Range': `bytes ${offset}-${end}/${total}` },
        body: chunk,
      });
    } catch (reason) {
      lastError = reason instanceof Error ? reason : new Error('Se cortó la conexión durante la subida.');
      failures += 1;
      if (failures > MAX_RETRIES) break;
      await delay(400 * failures);
      offset = await queryUploadedBytes(sessionUrl, total, offset);
      continue;
    }

    if (response.status === 308) {
      const reported = parseUploadedBytes(response.headers.get('Range'));
      // Si el navegador no puede leer `Range`, se asume que Drive aceptó el
      // fragmento completo; el tamaño final se comprueba al terminar.
      const next = reported > offset ? reported : end + 1;
      if (next <= offset) {
        failures += 1;
        if (failures > MAX_RETRIES) break;
        await delay(400 * failures);
      } else {
        failures = 0;
        offset = next;
        onProgress?.(offset, total);
      }
      continue;
    }

    if (response.ok) {
      const uploaded = await response.json() as DriveFileResource;
      if (!uploaded.id) throw new Error('Google Drive no devolvió el archivo subido.');
      assertUploadedSize(uploaded, total);
      onProgress?.(total, total);
      return toBackupFile(uploaded);
    }

    lastError = await driveError(response);
    if (response.status >= 500 || response.status === 429) {
      failures += 1;
      if (failures > MAX_RETRIES) break;
      await delay(500 * failures);
      offset = await queryUploadedBytes(sessionUrl, total, offset);
      continue;
    }
    throw lastError;
  }

  throw new Error(`La subida a Google Drive no terminó. ${lastError?.message ?? 'Comprueba la conexión e inténtalo de nuevo.'}`);
}

async function removeDriveFile(id: string): Promise<void> {
  const response = await driveFetch(`${DRIVE_API}/files/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (!response.ok && response.status !== 404) throw await driveError(response);
}

function notifyLibraryChanged(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('mo-reader:drive-library'));
}

function appProperty(value: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(value).length <= 124) return value;
  let out = '';
  for (const char of value) {
    if (encoder.encode(out + char).length > 124) break;
    out += char;
  }
  return out;
}

/**
 * Sube el ZIP y aplica la retención (10 más recientes, conservando el último de
 * cada dispositivo). Si falla la limpieza, la subida sigue considerándose buena.
 */
export async function uploadDriveBackup(blob: Blob, summary: EnrichmentBackupSummary, onProgress?: UploadProgress): Promise<DriveBackupFile> {
  const { deviceName } = getDriveSettings();
  const createdAt = new Date().toISOString();
  const metadata = {
    name: buildBackupFileName(new Date()),
    appProperties: {
      moReader: 'backup',
      device: appProperty(deviceName || defaultDeviceName()),
      createdAt,
      words: String(summary.words),
      dictionaryWords: String(summary.dictionaryWords),
      audio: String(summary.audio),
      reviews: String(summary.reviews),
    },
  };

  let uploaded: DriveBackupFile | null = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const folderId = await findOrCreateFolder();
    try {
      uploaded = await uploadResumable(blob, { ...metadata, parents: [folderId] }, onProgress);
      break;
    } catch (reason) {
      // La carpeta cacheada pudo borrarse desde Drive: se recrea y reintenta.
      if (attempt === 0 && reason instanceof DriveHttpError && reason.status === 404) {
        setDriveFolderId(null);
        continue;
      }
      throw reason;
    }
  }
  if (!uploaded) throw new Error('No se pudo subir el backup a Google Drive.');

  try {
    const files = await listDriveBackups();
    for (const file of selectExpiredBackups(files)) {
      await removeDriveFile(file.id).catch(() => undefined);
    }
  } catch {
    /* la retención es best-effort */
  }
  notifyLibraryChanged();
  return uploaded;
}

export async function downloadDriveBackup(file: DriveBackupFile, onProgress?: UploadProgress): Promise<File> {
  const response = await driveFetch(`${DRIVE_API}/files/${encodeURIComponent(file.id)}?alt=media`);
  if (!response.ok) throw await driveError(response);
  const total = Number(response.headers.get('content-length')) || file.size;

  if (!response.body) {
    const blob = await response.blob();
    return new File([blob], file.name, { type: 'application/zip' });
  }

  const reader = response.body.getReader();
  const parts: BlobPart[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      parts.push(value.slice());
      received += value.byteLength;
      onProgress?.(received, total);
    }
  }
  const blob = new Blob(parts, { type: 'application/zip' });
  if (blob.size === 0) throw new Error('Google Drive devolvió un backup vacío.');
  return new File([blob], file.name, { type: 'application/zip' });
}

export async function deleteDriveBackup(id: string): Promise<void> {
  await removeDriveFile(id);
  notifyLibraryChanged();
}