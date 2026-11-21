import { useCallback, useEffect, useState } from 'react';
import type { DictionaryIndex } from '../domain/models';
import { createEnrichmentBackup, restoreEnrichmentBackup, type EnrichmentBackupSummary } from '../services/enrichment-backup';
import { beginDriveAuthorization, clearDriveAuthError, disconnectDrive, getDriveAuthError, getDriveSettings, isDriveConnected, saveDriveSettings, type DriveSettings } from '../services/drive-auth';
import { downloadDriveBackup, listDriveBackups, uploadDriveBackup, type DriveBackupFile } from '../services/drive-backup';
import { formatBytes } from '../services/storage';

interface DriveBackupPanelProps {
  dictionary: DictionaryIndex;
  disabled: boolean;
  onBusyChange?(busy: boolean): void;
  onBackupCreated(): void;
  onRestored(summary: EnrichmentBackupSummary): void;
}

interface PanelProgress {
  label: string;
  done: number;
  total: number;
  percent: boolean;
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleString(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function progressText(progress: PanelProgress): string {
  if (progress.total <= 0) return progress.percent ? '0 %' : '';
  return progress.percent
    ? `${Math.min(100, Math.round((progress.done / progress.total) * 100))} %`
    : `${progress.done} de ${progress.total}`;
}

export function DriveBackupPanel({ dictionary, disabled, onBusyChange, onBackupCreated, onRestored }: DriveBackupPanelProps) {
  const [settings, setSettings] = useState<DriveSettings>(() => getDriveSettings());
  const [clientIdDraft, setClientIdDraft] = useState(() => getDriveSettings().clientId);
  const [clientSecretDraft, setClientSecretDraft] = useState(() => getDriveSettings().clientSecret);
  const [connected, setConnected] = useState(() => isDriveConnected());
  const [busy, setBusy] = useState<'connect' | 'upload' | 'restore' | 'list' | null>(null);
  const [message, setMessage] = useState(() => getDriveAuthError() ?? '');
  const [progress, setProgress] = useState<PanelProgress | null>(null);
  const [backups, setBackups] = useState<DriveBackupFile[] | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  const refreshList = useCallback(async (): Promise<void> => {
    if (!isDriveConnected()) {
      setBackups(null);
      return;
    }
    setBusy('list');
    try {
      setBackups(await listDriveBackups());
      setMessage('');
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : 'No se pudo leer la lista de backups.');
      const stillConnected = isDriveConnected();
      setConnected(stillConnected);
      if (!stillConnected) setBackups(null);
    } finally {
      setBusy(null);
    }
  }, []);

  useEffect(() => {
    if (isDriveConnected()) void refreshList();
    const onAuth = () => {
      setConnected(isDriveConnected());
      setSettings(getDriveSettings());
      setClientIdDraft(getDriveSettings().clientId);
      setClientSecretDraft(getDriveSettings().clientSecret);
      const error = getDriveAuthError();
      setMessage(error ?? 'Google Drive conectado ✓');
      if (isDriveConnected()) void refreshList();
    };
    const onLibrary = () => { if (isDriveConnected()) void refreshList(); };
    window.addEventListener('mo-reader:drive-auth', onAuth);
    window.addEventListener('mo-reader:drive-library', onLibrary);
    return () => {
      window.removeEventListener('mo-reader:drive-auth', onAuth);
      window.removeEventListener('mo-reader:drive-library', onLibrary);
    };
  }, [refreshList]);

  useEffect(() => {
    onBusyChange?.(busy !== null);
  }, [busy, onBusyChange]);

  useEffect(() => () => onBusyChange?.(false), [onBusyChange]);

  function updateSettings(patch: Partial<DriveSettings>): void {
    setSettings(saveDriveSettings(patch));
  }

  async function connect(): Promise<void> {
    const clientId = clientIdDraft.trim();
    const clientSecret = clientSecretDraft.trim();
    if (!clientId) {
      setMessage('Pega el Client ID de Google Cloud. No es secreto: identifica a esta app.');
      return;
    }
    if (!clientSecret) {
      setMessage('Pega también el Client secret. Google lo exige al canjear el código aunque la documentación lo llame opcional.');
      return;
    }
    setBusy('connect');
    setMessage('');
    clearDriveAuthError();
    try {
      updateSettings({ clientId, clientSecret });
      await beginDriveAuthorization();
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : 'No se pudo iniciar la conexión con Google.');
      setBusy(null);
    }
  }

  function disconnect(): void {
    disconnectDrive();
    setConnected(false);
    setBackups(null);
    setConfirmingId(null);
    setMessage('Google Drive desconectado. Los backups ya subidos siguen en tu Drive.');
  }

  async function uploadNow(): Promise<void> {
    setBusy('upload');
    setMessage('');
    setProgress({ label: 'Empaquetando backup', done: 0, total: 0, percent: false });
    let cleanup: (() => Promise<void>) | null = null;
    try {
      const result = await createEnrichmentBackup(dictionary, (done, total) => setProgress({ label: 'Empaquetando backup', done, total, percent: false }));
      cleanup = result.cleanup;
      setProgress({ label: 'Subiendo a Google Drive', done: 0, total: result.blob.size || 1, percent: true });
      const uploaded = await uploadDriveBackup(result.blob, result.summary, (done, total) => setProgress({ label: 'Subiendo a Google Drive', done, total: total || 1, percent: true }));
      setMessage(`Backup subido ✓ · ${uploaded.name} · ${formatBytes(uploaded.size)}`);
      onBackupCreated();
      setBackups(await listDriveBackups().catch(() => null));
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : 'No se pudo subir el backup.');
      const stillConnected = isDriveConnected();
      setConnected(stillConnected);
      if (!stillConnected) setBackups(null);
    } finally {
      await cleanup?.().catch(() => undefined);
      setProgress(null);
      setBusy(null);
    }
  }

  async function restore(file: DriveBackupFile): Promise<void> {
    setConfirmingId(null);
    setBusy('restore');
    setMessage('');
    setProgress({ label: 'Descargando backup', done: 0, total: file.size || 1, percent: true });
    try {
      const downloaded = await downloadDriveBackup(file, (done, total) => setProgress({ label: 'Descargando backup', done, total: total || 1, percent: true }));
      setProgress({ label: 'Restaurando', done: 0, total: 0, percent: false });
      const restored = await restoreEnrichmentBackup(downloaded, (done, total) => setProgress({ label: 'Restaurando', done, total, percent: false }));
      onRestored({ ...restored, dictionaryWords: Math.max(restored.dictionaryWords, dictionary.size) });
      setMessage(`Restauración completa ✓ · ${restored.dictionaryWords} palabras de diccionario, ${restored.words} en tu colección y ${restored.audio} audios.`);
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : 'No se pudo restaurar el backup.');
      const stillConnected = isDriveConnected();
      setConnected(stillConnected);
      if (!stillConnected) setBackups(null);
    } finally {
      setProgress(null);
      setBusy(null);
    }
  }

  const working = disabled || busy !== null;

  return (
    <div className="drive-sync">
      <div className="drive-sync-heading">
        <strong>Backup en la nube</strong>
        <span className={connected ? 'drive-connected' : 'drive-offline'}>{connected ? 'Google Drive conectado' : 'Sin conectar'}</span>
      </div>
      <p>Sube el ZIP a la carpeta «{`Mo Reader`}» de tu Google Drive y restáuralo desde el otro dispositivo. Se conservan los 10 backups más recientes y el último de cada dispositivo. Al restaurar, los datos más nuevos ganan: nunca se pisa contenido más reciente.</p>

      {!connected && (
        <>
          <label className="drive-client-id">Client ID de Google
            <input
              type="text"
              autoComplete="off"
              spellCheck={false}
              placeholder="1234567890-abc.apps.googleusercontent.com"
              value={clientIdDraft}
              disabled={working}
              onChange={(event) => setClientIdDraft(event.currentTarget.value)}
            />
          </label>
          <label className="drive-client-id">Client secret
            <input
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder="GOCSPX-…"
              value={clientSecretDraft}
              disabled={working}
              onChange={(event) => setClientSecretDraft(event.currentTarget.value)}
            />
          </label>
          <p className="drive-note">Crea el cliente una vez como OAuth «Desktop app» (mejor en modo Personal). Google exige el secret al canjear el código; en una app instalada no es confidencial y se guarda solo en este dispositivo. Instrucciones en <code>docs/BACKUP_CLOUD.md</code>.</p>
          <button className="connection-test" type="button" disabled={working} onClick={() => void connect()}>{busy === 'connect' ? 'Abriendo Google…' : 'Conectar con Google Drive'}</button>
        </>
      )}

      {connected && (
        <>
          <div className="drive-fields">
            <label>Nombre de este dispositivo
              <input type="text" maxLength={40} value={settings.deviceName} disabled={working} onChange={(event) => updateSettings({ deviceName: event.currentTarget.value })} />
            </label>
            <label className="drive-checkbox">
              <input type="checkbox" checked={settings.autoUpload} disabled={working} onChange={(event) => updateSettings({ autoUpload: event.currentTarget.checked })} />
              Subir automáticamente al exportar
            </label>
          </div>
          <div className="drive-actions">
            <button type="button" disabled={working} onClick={() => void uploadNow()}>{busy === 'upload' ? 'Subiendo…' : 'Subir backup ahora'}</button>
            <button type="button" disabled={working} onClick={() => void refreshList()}>{busy === 'list' ? 'Leyendo…' : 'Actualizar lista'}</button>
          </div>
        </>
      )}

      {progress && (
        <div className="backup-progress" role="status" aria-live="polite">
          <div className="backup-progress-bar"><i style={{ width: `${progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 8}%` }} /></div>
          <span>{progress.label} {progressText(progress)}…</span>
        </div>
      )}

      {connected && backups && (
        <div className="drive-backup-list" aria-label="Backups en Google Drive">
          {backups.length === 0 && <p className="drive-note">Todavía no hay backups en Drive. Usa «Subir backup ahora».</p>}
          {backups.map((file) => (
            <div className="drive-backup-row" key={file.id}>
              <div>
                <strong>{formatDate(file.createdTime)}</strong>
                <span>{file.device} · {formatBytes(file.size)}</span>
              </div>
              {confirmingId === file.id ? (
                <div className="drive-confirm">
                  <button type="button" className="drive-danger" disabled={working} onClick={() => void restore(file)}>Sí, restaurar</button>
                  <button type="button" disabled={working} onClick={() => setConfirmingId(null)}>Cancelar</button>
                </div>
              ) : (
                <button type="button" disabled={working} onClick={() => setConfirmingId(file.id)}>Restaurar</button>
              )}
            </div>
          ))}
        </div>
      )}

      {connected && <button className="drive-disconnect" type="button" disabled={working} onClick={disconnect}>Desconectar Google Drive</button>}
      {message && <p className="drive-status" role="status" aria-live="polite">{message}</p>}
    </div>
  );
}