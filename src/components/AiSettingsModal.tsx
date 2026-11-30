import { useEffect, useRef, useState } from 'react';
import type { AiSecrets, AiSettings } from '../domain/enrichment';
import { EMPTY_AI_SECRETS, maskSecret } from '../domain/enrichment';
import { clearAiSecretsDraft, loadAiSecretsDraft, saveAiSecretsDraft } from '../services/ai-secrets-draft';
import { listAdultMandarinVoices, type AzureVoice } from '../services/azure-speech';
import { getOpenRouterKeyInfo, testConfiguredOpenRouterModels, type OpenRouterKeyInfo } from '../services/openrouter';
import { createEnrichmentBackup, getEnrichmentBackupSummary, restoreEnrichmentBackup, verifyEnrichmentBackup, type EnrichmentBackupSummary } from '../services/enrichment-backup';
import { getBackupStatus, type BackupStatus } from '../services/backup-status';
import { deleteOrphanedReferenceAudio } from '../services/reference-audio-storage';
import { formatBytes, getStorageEstimate, type StorageEstimate } from '../services/storage';
import { getDriveSettings, isDriveConnected } from '../services/drive-auth';
import { uploadDriveBackup } from '../services/drive-backup';
import { DriveBackupPanel } from './DriveBackupPanel';
import type { DictionaryIndex } from '../domain/models';
import { TEXT_MODELS } from '../domain/text-models';
import { getElevenLabsSubscription, listElevenLabsVoices, type ElevenLabsSubscription, type ElevenLabsVoice } from '../services/elevenlabs';
import { diagnoseJieba, type JiebaDiagnostic } from '../domain/chinese-segmentation';
import { SUBTITLE_COLORS, contrastRatio, isLowContrast, panelColorFromTheme, subtitleColorHex } from '../domain/subtitle-colors';
import { AUTO_SUBTITLE_FONT_SIZE, DEFAULT_SUBTITLE_FONT_SIZE, MAX_SUBTITLE_FONT_SIZE, MIN_SUBTITLE_FONT_SIZE, normalizeSubtitleFontSize } from '../domain/subtitle-typography';

interface AiSettingsModalProps {
  initialSettings: AiSettings;
  initialSecrets: AiSecrets;
  initialSecretsSavedAt: string | null;
  secretsError?: string;
  initialSessionListeningPreview: boolean;
  dictionary: DictionaryIndex;
  subtitleColor: string;
  onSubtitleColorChange(color: string): void;
  subtitleFontSize: number;
  onSubtitleFontSizeChange(size: number): void;
  onClose(): void;
  onSave(settings: AiSettings, secrets: AiSecrets, sessionListeningPreview: boolean): Promise<void>;
  onClearSecrets(): Promise<void>;
  onRetrySecrets(): void;
  onDataRestored(): void;
}

function mergeSecrets(base: AiSecrets, draft: AiSecrets | null): AiSecrets {
  if (!draft) return base;
  return {
    openRouterApiKey: draft.openRouterApiKey || base.openRouterApiKey,
    azureSpeechApiKey: draft.azureSpeechApiKey || base.azureSpeechApiKey,
    elevenLabsApiKey: draft.elevenLabsApiKey || base.elevenLabsApiKey,
  };
}

const AZURE_VOICES: AzureVoice[] = [
  { shortName: 'zh-CN-Yunxi:DragonHDFlashLatestNeural', displayName: 'Yunxi · Dragon HD Flash', gender: 'Male', styles: ['chat'] },
  { shortName: 'zh-CN-XiaoxiaoNeural', displayName: 'Xiaoxiao', gender: 'Female', styles: [] },
  { shortName: 'zh-CN-YunxiNeural', displayName: 'Yunxi', gender: 'Male', styles: [] },
  { shortName: 'zh-CN-XiaoyiNeural', displayName: 'Xiaoyi', gender: 'Female', styles: [] },
  { shortName: 'zh-CN-YunyangNeural', displayName: 'Yunyang', gender: 'Male', styles: [] },
];

export function AiSettingsModal({ initialSettings, initialSecrets, initialSecretsSavedAt, secretsError, initialSessionListeningPreview, dictionary, subtitleColor, onSubtitleColorChange, subtitleFontSize, onSubtitleFontSizeChange, onClose, onSave, onClearSecrets, onRetrySecrets, onDataRestored }: AiSettingsModalProps) {
  const backupInputRef = useRef<HTMLInputElement>(null);
  const verifyInputRef = useRef<HTMLInputElement>(null);
  const voicePreviewRef = useRef<HTMLAudioElement | null>(null);
  const [serverVersion, setServerVersion] = useState<string | null>(null);
  const [installedVersion, setInstalledVersion] = useState<string | null>(null);
  const [settings, setSettings] = useState(initialSettings);
  const [restoredDraft] = useState(() => loadAiSecretsDraft());
  const [secrets, setSecrets] = useState<AiSecrets>(() => mergeSecrets(initialSecrets, restoredDraft));
  const [storedSecrets, setStoredSecrets] = useState(initialSecrets);
  const [draftPending, setDraftPending] = useState(Boolean(restoredDraft));
  const [sessionListeningPreview, setSessionListeningPreview] = useState(initialSessionListeningPreview);
  const [showOpenRouterKey, setShowOpenRouterKey] = useState(false);
  const [showAzureKey, setShowAzureKey] = useState(false);
  const [showElevenLabsKey, setShowElevenLabsKey] = useState(false);
  const [status, setStatus] = useState('');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState<'openrouter' | 'azure' | 'elevenlabs' | null>(null);
  const [voices, setVoices] = useState<AzureVoice[]>(AZURE_VOICES);
  const [elevenLabsVoices, setElevenLabsVoices] = useState<ElevenLabsVoice[]>(() => initialSettings.elevenLabsVoiceId ? [{ voiceId: initialSettings.elevenLabsVoiceId, name: initialSettings.elevenLabsVoiceName || 'Voz guardada', category: 'saved', previewUrl: null }] : []);
  const [generationTab, setGenerationTab] = useState<'words' | 'context'>('words');
  const [ttsTab, setTtsTab] = useState<'azure' | 'elevenlabs'>('elevenlabs');
  const [backupSummary, setBackupSummary] = useState<EnrichmentBackupSummary>({ words: 0, dictionaryWords: dictionary.size, audio: 0, events: 0, reviews: 0, collocations: 0, collocationAudio: 0, tutorExplanations: 0, tutorAudio: 0, sentences: 0, referenceAudio: 0, conversations: 0, turns: 0, tokens: 0, costUsd: 0, estimatedCost: false });
  const [transferring, setTransferring] = useState<'export' | 'import' | 'verify' | null>(null);
  const [cleaningReferences, setCleaningReferences] = useState(false);
  const [driveBusy, setDriveBusy] = useState(false);
  const [progress, setProgress] = useState<{ label: string; done: number; total: number; percent?: boolean } | null>(null);
  const [backupStatus, setBackupStatus] = useState<BackupStatus>(() => getBackupStatus());
  const [storageEstimate, setStorageEstimate] = useState<StorageEstimate | null>(null);
  const [jiebaDiagnostic, setJiebaDiagnostic] = useState<JiebaDiagnostic | null>(null);
  const [testingJieba, setTestingJieba] = useState(false);
  const [openRouterAccount, setOpenRouterAccount] = useState<OpenRouterKeyInfo | null>(null);
  const [elevenLabsAccount, setElevenLabsAccount] = useState<ElevenLabsSubscription | null>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKeyDown);
    return () => { window.removeEventListener('keydown', onKeyDown); voicePreviewRef.current?.pause(); };
  }, [onClose]);

  useEffect(() => {
    setStoredSecrets(initialSecrets);
    if (!draftPending) setSecrets(initialSecrets);
  }, [initialSecrets, draftPending]);

  useEffect(() => {
    void getEnrichmentBackupSummary(dictionary.size).then(setBackupSummary).catch(() => undefined);
  }, [dictionary.size]);

  useEffect(() => {
    void getStorageEstimate().then(setStorageEstimate).catch(() => undefined);
  }, []);

  useEffect(() => {
    // Identificadores de versión: el del service worker activo (contenido en
    // caché) y el del sw.js que sirve el servidor ahora mismo.
    void (async () => {
      const readVersion = async (url: string): Promise<string | null> => {
        try {
          const response = await fetch(url, { cache: 'no-store' });
          if (!response.ok) return null;
          const text = await response.text();
          return /PRECACHE_VERSION\s*=\s*"([^"]+)"/.exec(text)?.[1] ?? null;
        } catch { return null; }
      };
      const base = import.meta.env.BASE_URL;
      setServerVersion(await readVersion(`${base}sw.js`));
      try {
        const cacheNames = await caches.keys();
        const shell = cacheNames.filter((name) => name.startsWith('mo-reader-shell-')).sort();
        setInstalledVersion(shell.at(-1)?.replace('mo-reader-shell-', '') ?? null);
      } catch { /* sin Cache API */ }
    })();
  }, []);

  async function pasteSecret(key: keyof AiSecrets): Promise<void> {
    try {
      const value = await navigator.clipboard.readText();
      updateSecret(key, value.trim());
      setStatus('Clave pegada. Guarda para conservarla.');
    } catch {
      setStatus('Chrome no permitió leer el portapapeles. Mantén pulsado el campo y usa Pegar.');
    }
  }

  function updateSecret(key: keyof AiSecrets, value: string): void {
    const next = { ...secrets, [key]: value };
    setSecrets(next);
    // El borrador guarda solo lo que difiere de lo ya almacenado: así no
    // resucita claves viejas que el usuario quiso reemplazar.
    const draft: AiSecrets = {
      openRouterApiKey: next.openRouterApiKey !== storedSecrets.openRouterApiKey ? next.openRouterApiKey : '',
      azureSpeechApiKey: next.azureSpeechApiKey !== storedSecrets.azureSpeechApiKey ? next.azureSpeechApiKey : '',
      elevenLabsApiKey: next.elevenLabsApiKey !== storedSecrets.elevenLabsApiKey ? next.elevenLabsApiKey : '',
    };
    saveAiSecretsDraft(draft);
    setDraftPending(Boolean(draft.openRouterApiKey || draft.azureSpeechApiKey || draft.elevenLabsApiKey));
  }

  async function clearCredentials(): Promise<void> {
    if (!window.confirm('¿Borrar las credenciales guardadas de este dispositivo? Tendrás que ingresarlas de nuevo.')) return;
    setSaving(true);
    setStatus('');
    try {
      await onClearSecrets();
      clearAiSecretsDraft();
      setDraftPending(false);
      setSecrets({ ...EMPTY_AI_SECRETS });
      setOpenRouterAccount(null);
      setElevenLabsAccount(null);
      setStatus('Credenciales borradas. Ingresa las nuevas y guarda.');
    } catch (reason) {
      setStatus(reason instanceof Error ? reason.message : 'No se pudieron borrar las credenciales.');
    } finally {
      setSaving(false);
    }
  }

  async function save(): Promise<void> {
    setSaving(true);
    setStatus('');
    try {
      await onSave(settings, secrets, sessionListeningPreview);
      clearAiSecretsDraft();
      setDraftPending(false);
      setStatus('Configuración guardada en este dispositivo.');
    } catch (reason) {
      setStatus(reason instanceof Error ? reason.message : 'No se pudo guardar la configuración.');
    } finally {
      setSaving(false);
    }
  }

  async function testOpenRouter(): Promise<void> {
    setTesting('openrouter');
    setStatus('Comprobando clave y modelos seleccionados…');
    try {
      const account = await getOpenRouterKeyInfo(secrets.openRouterApiKey);
      const diagnostics = await testConfiguredOpenRouterModels(settings, secrets.openRouterApiKey);
      setOpenRouterAccount(account);
      setStatus(`OpenRouter conectado. ${diagnostics.map((item) => `${item.scope}: ${item.model} ✓`).join(' · ')}`);
    }
    catch (reason) { setStatus(reason instanceof Error ? reason.message : 'No se pudo conectar con OpenRouter.'); }
    finally { setTesting(null); }
  }

  async function testAzure(): Promise<void> {
    setTesting('azure');
    setStatus('Comprobando Azure y cargando voces adultas…');
    try {
      const available = await listAdultMandarinVoices(settings.azureRegion, secrets.azureSpeechApiKey);
      if (!available.length) throw new Error('Azure no devolvió voces adultas para mandarín.');
      setVoices(available);
      if (!available.some((voice) => voice.shortName === settings.azureVoice)) setSettings((current) => ({ ...current, azureVoice: available[0].shortName }));
      setStatus(`Azure conectado · ${available.length} voces adultas disponibles.`);
    } catch (reason) {
      setStatus(reason instanceof Error ? reason.message : 'No se pudo conectar con Azure Speech.');
    } finally {
      setTesting(null);
    }
  }

  async function testElevenLabs(): Promise<void> {
    setTesting('elevenlabs');
    setStatus('Comprobando ElevenLabs y cargando voces…');
    try {
      const [available, account] = await Promise.all([
        listElevenLabsVoices(secrets.elevenLabsApiKey),
        getElevenLabsSubscription(secrets.elevenLabsApiKey).catch(() => null),
      ]);
      setElevenLabsAccount(account);
      if (!available.length) throw new Error('ElevenLabs no devolvió voces disponibles para esta cuenta.');
      setElevenLabsVoices(available);
      const selected = available.find((voice) => voice.voiceId === settings.elevenLabsVoiceId);
      if (selected) {
        setSettings((current) => ({ ...current, elevenLabsVoiceName: selected.name }));
        setStatus(`ElevenLabs conectado · ${available.length} voces disponibles.`);
      } else if (settings.elevenLabsVoiceId) {
        setSettings((current) => ({ ...current, elevenLabsVoiceId: '', elevenLabsVoiceName: '' }));
        setStatus('ElevenLabs conectado, pero la voz guardada ya no está disponible. Elige otra voz.');
      } else {
        setStatus(`ElevenLabs conectado · ${available.length} voces disponibles. Elige una voz.`);
      }
    } catch (reason) {
      setStatus(reason instanceof Error ? reason.message : 'No se pudo conectar con ElevenLabs.');
    } finally {
      setTesting(null);
    }
  }

  async function testJieba(): Promise<void> {
    setTestingJieba(true);
    setJiebaDiagnostic(null);
    try {
      setJiebaDiagnostic(await diagnoseJieba());
    } finally {
      setTestingJieba(false);
    }
  }

  function previewElevenLabsVoice(): void {
    const preview = elevenLabsVoices.find((voice) => voice.voiceId === settings.elevenLabsVoiceId)?.previewUrl;
    if (!preview) { setStatus('Esta voz no ofrece una muestra previa.'); return; }
    voicePreviewRef.current?.pause();
    const audio = new Audio(preview);
    voicePreviewRef.current = audio;
    void audio.play().catch(() => setStatus('El navegador no pudo reproducir la muestra de voz.'));
  }

  function selectElevenLabsProfile(profile: AiSettings['elevenLabsProfile']): void {
    const recommended = profile === 'teacher' ? { stability: 0.45, similarity: 0.8 } : profile === 'neutral' ? { stability: 0.65, similarity: 0.85 } : { stability: 0.35, similarity: 0.8 };
    setSettings((current) => ({ ...current, elevenLabsProfile: profile, elevenLabsStability: recommended.stability, elevenLabsSimilarity: recommended.similarity }));
  }

  async function exportBackup(): Promise<void> {
    setTransferring('export');
    setStatus('Preparando el backup…');
    setProgress(null);
    try {
      const estimate = await getStorageEstimate();
      if (estimate && estimate.quota > 0 && estimate.quota - estimate.usage < 50 * 1024 * 1024) {
        setStatus('Aviso: queda poco espacio local. El backup puede fallar si no hay sitio suficiente.');
      }
      const result = await createEnrichmentBackup(dictionary, (done, total) => setProgress({ label: 'Guardando', done, total }));
      const url = URL.createObjectURL(result.blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `mo-reader-backup-${new Date().toISOString().slice(0, 10)}.zip`;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      // El ZIP puede ser grande: damos margen a la descarga antes de liberar la
      // URL y el archivo temporal, en lugar de revocar casi de inmediato. Si se
      // sube a Drive, esperamos a que termine para no borrar el origen a mitad.
      let pendingCleanup: (() => Promise<void>) | null = result.cleanup;
      const releaseLater = (): void => {
        window.setTimeout(() => {
          URL.revokeObjectURL(url);
          void pendingCleanup?.().catch(() => undefined);
        }, 60_000);
      };
      setBackupSummary(result.summary);
      setBackupStatus(getBackupStatus());
      let cloudNote = '';
      if (isDriveConnected() && getDriveSettings().autoUpload) {
        setStatus('Subiendo el backup a Google Drive…');
        setProgress({ label: 'Subiendo a Google Drive', done: 0, total: result.blob.size || 1, percent: true });
        try {
          const uploaded = await uploadDriveBackup(result.blob, result.summary, (done, total) => setProgress({ label: 'Subiendo a Google Drive', done, total: total || 1, percent: true }));
          cloudNote = ` y subido a Drive (${uploaded.name}) ✓`;
        } catch (reason) {
          cloudNote = `; no se pudo subir a Drive: ${reason instanceof Error ? reason.message : 'error de red'}`;
        } finally {
          await result.cleanup().catch(() => undefined);
          pendingCleanup = null;
        }
      }
      releaseLater();
      setStatus(`Backup completo${cloudNote} · ${result.summary.dictionaryWords} palabras de diccionario, ${result.summary.words} en tu colección, ${result.summary.sentences} oraciones y ${result.summary.audio} audios.`);
    } catch (reason) {
      setStatus(reason instanceof Error ? reason.message : 'No se pudo exportar el backup.');
    } finally {
      setTransferring(null);
      setProgress(null);
    }
  }

  async function importBackup(file: File): Promise<void> {
    setTransferring('import');
    setStatus('Validando y restaurando el backup…');
    setProgress(null);
    try {
      const estimate = await getStorageEstimate();
      if (estimate && estimate.quota > 0 && estimate.quota - estimate.usage < 50 * 1024 * 1024) {
        setStatus('Aviso: queda poco espacio local. La restauración puede fallar si no hay sitio suficiente.');
      }
      const restored = await restoreEnrichmentBackup(file, (done, total) => setProgress({ label: 'Restaurando', done, total }));
      const dictionaryWords = Math.max(restored.dictionaryWords, dictionary.size);
      setBackupSummary({ ...await getEnrichmentBackupSummary(dictionaryWords), dictionaryWords });
      setBackupStatus(getBackupStatus());
      onDataRestored();
      setStatus(`Restauración completa ✓ · ${dictionaryWords} palabras de diccionario, ${restored.words} en tu colección, ${restored.sentences} oraciones y ${restored.audio} audios recuperados.`);
    } catch (reason) {
      setStatus(reason instanceof Error ? reason.message : 'No se pudo restaurar el backup.');
    } finally {
      setTransferring(null);
      setProgress(null);
      if (backupInputRef.current) backupInputRef.current.value = '';
    }
  }

  async function verifyBackup(file: File): Promise<void> {
    setTransferring('verify');
    setStatus('Comprobando el backup sin modificar tus datos…');
    try {
      const verified = await verifyEnrichmentBackup(file);
      setStatus(`Backup íntegro ✓ · ${verified.dictionaryWords} palabras de diccionario, ${verified.words} en tu colección, ${verified.sentences} oraciones y ${verified.audio} audios listos para restaurar.`);
    } catch (reason) {
      setStatus(reason instanceof Error ? reason.message : 'No se pudo comprobar el backup.');
    } finally {
      setTransferring(null);
      if (verifyInputRef.current) verifyInputRef.current.value = '';
    }
  }

  async function cleanOrphanedReferences(): Promise<void> {
    if (cleaningReferences) return;
    setCleaningReferences(true);
    setStatus('Buscando audios TTS huérfanos…');
    try {
      const deleted = await deleteOrphanedReferenceAudio();
      setBackupSummary(await getEnrichmentBackupSummary(dictionary.size));
      setBackupStatus(getBackupStatus());
      setStatus(deleted > 0
        ? `Limpieza completada: ${deleted} ${deleted === 1 ? 'audio TTS huérfano eliminado' : 'audios TTS huérfanos eliminados'}.`
        : 'No había audios TTS huérfanos.');
    } catch (reason) {
      setStatus(reason instanceof Error ? reason.message : 'No se pudieron limpiar los audios TTS huérfanos.');
    } finally {
      setCleaningReferences(false);
    }
  }

  async function checkForUpdate(): Promise<void> {
    if (!('serviceWorker' in navigator)) { setStatus('Este navegador no admite service workers.'); return; }
    setStatus('Buscando actualizaciones…');
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      if (!registration) { setStatus('La aplicación aún no está instalada como PWA.'); return; }

      const waitForWorker = (worker: ServiceWorker | null, timeoutMs = 15_000): Promise<ServiceWorker | null> => new Promise((resolve) => {
        if (!worker) { resolve(null); return; }
        if (worker.state === 'installed' || worker.state === 'activated' || worker.state === 'redundant') { resolve(worker); return; }
        const timer = window.setTimeout(() => { worker.removeEventListener('statechange', onChange); resolve(worker); }, timeoutMs);
        const onChange = () => {
          if (worker.state === 'installed' || worker.state === 'activated' || worker.state === 'redundant') {
            window.clearTimeout(timer);
            worker.removeEventListener('statechange', onChange);
            resolve(worker);
          }
        };
        worker.addEventListener('statechange', onChange);
      });

      await registration.update();

      let waiting = registration.waiting;
      if (!waiting) {
        // `update()` resuelve antes de que el worker nuevo llegue a "installed":
        // esperamos el cambio de estado para no decir "última versión" por error.
        const worker = await waitForWorker(registration.installing);
        waiting = registration.waiting ?? (worker?.state === 'installed' ? worker : null);
      }

      if (waiting) {
        waiting.postMessage({ type: 'SKIP_WAITING' });
        setStatus('Actualización encontrada. La aplicación se recargará sola.');
        window.setTimeout(() => window.location.reload(), 1_200);
      } else {
        setStatus(`Ya tienes la última versión (${serverVersion ?? 'versión desconocida'}).`);
      }
    } catch (reason) {
      setStatus(reason instanceof Error ? reason.message : 'No se pudo comprobar la versión.');
    }
  }

  const hasStoredSecrets = Boolean(storedSecrets.openRouterApiKey || storedSecrets.azureSpeechApiKey || storedSecrets.elevenLabsApiKey);
  const savedAtLabel = initialSecretsSavedAt
    ? new Date(initialSecretsSavedAt).toLocaleString('es', { dateStyle: 'short', timeStyle: 'short' })
    : null;
  const credentialsStatus = settings.credentialStorage === 'session'
    ? 'Solo durante esta sesión: las claves no se guardan al cerrar.'
    : hasStoredSecrets
      ? `Guardadas en este dispositivo${savedAtLabel ? ` · ${savedAtLabel}` : ''}.`
      : 'No hay credenciales guardadas en este dispositivo.';

  return (
    <div className="settings-backdrop" role="presentation" onClick={onClose}>
      <section className="ai-settings" role="dialog" aria-modal="true" aria-labelledby="ai-settings-title" onClick={(event) => event.stopPropagation()}>
        <header className="ai-settings-header">
          <div><p className="eyebrow">CONFIGURACIÓN</p><h2 id="ai-settings-title">IA y voz</h2></div>
          <button className="icon-button" type="button" onClick={onClose} aria-label="Cerrar configuración">×</button>
        </header>

        <div className="ai-settings-body">
          <section className="settings-group">
            <div className="settings-group-heading"><strong>Generación de contenido</strong><span>OpenRouter</span></div>
            <div className="generation-tabs" role="tablist" aria-label="Tipo de generación">
              <button type="button" role="tab" aria-selected={generationTab === 'words'} aria-controls="generation-model-panel" className={generationTab === 'words' ? 'active' : ''} onClick={() => setGenerationTab('words')}>Palabras</button>
              <button type="button" role="tab" aria-selected={generationTab === 'context'} aria-controls="generation-model-panel" className={generationTab === 'context' ? 'active' : ''} onClick={() => setGenerationTab('context')}>Contenido</button>
            </div>
            <div id="generation-model-panel" className="generation-model-panel" role="tabpanel">
              {generationTab === 'words' ? <>
                <label>Modelo principal<select value={settings.openRouterWordModel} onChange={(event) => setSettings({ ...settings, openRouterWordModel: event.currentTarget.value })}>{TEXT_MODELS.map((model) => <option value={model.id} key={model.id}>{model.label}</option>)}</select></label>
                <label>Modelo de respaldo<select value={settings.openRouterWordFallbackModel} onChange={(event) => setSettings({ ...settings, openRouterWordFallbackModel: event.currentTarget.value })}><option value="">Sin respaldo · mostrar el error</option>{TEXT_MODELS.map((model) => <option value={model.id} key={model.id}>{model.label}</option>)}</select></label>
              </> : <>
                <label>Modelo principal<select value={settings.openRouterContextModel} onChange={(event) => setSettings({ ...settings, openRouterContextModel: event.currentTarget.value })}>{TEXT_MODELS.map((model) => <option value={model.id} key={model.id}>{model.label}</option>)}</select></label>
                <label>Modelo de respaldo<select value={settings.openRouterContextFallbackModel} onChange={(event) => setSettings({ ...settings, openRouterContextFallbackModel: event.currentTarget.value })}><option value="">Sin respaldo · mostrar el error</option>{TEXT_MODELS.map((model) => <option value={model.id} key={model.id}>{model.label}</option>)}</select></label>
              </>}
            </div>
            <label>API key de OpenRouter<div className="secret-row"><input type={showOpenRouterKey ? 'text' : 'password'} autoComplete="off" spellCheck={false} value={secrets.openRouterApiKey} placeholder={maskSecret(storedSecrets.openRouterApiKey)} onChange={(event) => updateSecret('openRouterApiKey', event.currentTarget.value)}/><button type="button" onClick={() => void pasteSecret('openRouterApiKey')}>Pegar</button><button type="button" onPointerDown={() => setShowOpenRouterKey(true)} onPointerUp={() => setShowOpenRouterKey(false)} onPointerCancel={() => setShowOpenRouterKey(false)} aria-label="Mostrar clave de OpenRouter">👁</button></div></label>
            <button className="connection-test" type="button" disabled={testing !== null} onClick={() => void testOpenRouter()}>{testing === 'openrouter' ? 'Comprobando modelos…' : 'Comprobar modelos de OpenRouter'}</button>
            {openRouterAccount && <div className="provider-account" role="status">
              <strong>{openRouterAccount.limitRemaining === null ? 'Clave activa' : `USD ${openRouterAccount.limitRemaining.toFixed(2)} disponibles`}</strong>
              <span>Usado: USD {openRouterAccount.usage.toFixed(2)} · hoy {openRouterAccount.usageDaily.toFixed(2)} · mes {openRouterAccount.usageMonthly.toFixed(2)}{openRouterAccount.limitReset ? ` · reinicio ${openRouterAccount.limitReset}` : ''}</span>
            </div>}
          </section>

          <section className="settings-group tts-settings-group">
            <div className="settings-group-heading"><strong>Texto a voz</strong><span>Principal · ElevenLabs / Respaldo · Azure</span></div>
            <div className="generation-tabs" role="tablist" aria-label="Proveedor de texto a voz">
              <button type="button" role="tab" aria-selected={ttsTab === 'azure'} aria-controls="tts-provider-panel" className={ttsTab === 'azure' ? 'active' : ''} onClick={() => setTtsTab('azure')}>Azure Speech</button>
              <button type="button" role="tab" aria-selected={ttsTab === 'elevenlabs'} aria-controls="tts-provider-panel" className={ttsTab === 'elevenlabs' ? 'active' : ''} onClick={() => setTtsTab('elevenlabs')}>ElevenLabs</button>
            </div>
            <div id="tts-provider-panel" className="tts-provider-panel" role="tabpanel">
              {ttsTab === 'azure' ? <>
                <label>Región de Azure<input type="text" autoCapitalize="none" spellCheck={false} value={settings.azureRegion} placeholder="Ejemplo: eastus" onChange={(event) => setSettings({ ...settings, azureRegion: event.currentTarget.value.trim().toLowerCase() })}/></label>
                <label>Voz<select value={settings.azureVoice} onChange={(event) => setSettings({ ...settings, azureVoice: event.currentTarget.value })}>{voices.map((voice) => <option value={voice.shortName} key={voice.shortName}>{voice.displayName} · {voice.gender === 'Male' ? 'masculina' : 'femenina'}</option>)}</select></label>
                <label>Estilo<select value={settings.azureStyle} onChange={(event) => setSettings({ ...settings, azureStyle: event.currentTarget.value })}><option value="calm">Calm</option><option value="chat">Chat</option><option value="assistant">Assistant</option><option value="">Neutral</option></select></label>
                <label>Velocidad<select value={settings.azureSpeed} onChange={(event) => setSettings({ ...settings, azureSpeed: Number(event.currentTarget.value) })}><option value="1.2">Rápido · 1.2×</option><option value="1">Normal · 1×</option><option value="0.9">Despacio · 0.9×</option><option value="0.8">Lento · 0.8×</option></select></label>
                <label className="tts-full-row">API key de Azure Speech<div className="secret-row"><input type={showAzureKey ? 'text' : 'password'} autoComplete="off" spellCheck={false} value={secrets.azureSpeechApiKey} placeholder={maskSecret(storedSecrets.azureSpeechApiKey)} onChange={(event) => updateSecret('azureSpeechApiKey', event.currentTarget.value)}/><button type="button" onClick={() => void pasteSecret('azureSpeechApiKey')}>Pegar</button><button type="button" onPointerDown={() => setShowAzureKey(true)} onPointerUp={() => setShowAzureKey(false)} onPointerCancel={() => setShowAzureKey(false)} aria-label="Mostrar clave de Azure Speech">👁</button></div></label>
                <button className="connection-test tts-full-row" type="button" disabled={testing !== null} onClick={() => void testAzure()}>{testing === 'azure' ? 'Cargando voces…' : 'Probar Azure y cargar voces'}</button>
                <p className="provider-account-note tts-full-row">Azure informa el consumo desde su portal; esta clave solo permite comprobar el servicio.</p>
              </> : <>
                <label>Voz<select value={settings.elevenLabsVoiceId} disabled={!elevenLabsVoices.length} onChange={(event) => { const selected = elevenLabsVoices.find((voice) => voice.voiceId === event.currentTarget.value); setSettings({ ...settings, elevenLabsVoiceId: event.currentTarget.value, elevenLabsVoiceName: selected?.name ?? '' }); }}><option value="">{elevenLabsVoices.length ? 'Selecciona una voz' : 'Conecta para cargar voces'}</option>{elevenLabsVoices.map((voice) => <option value={voice.voiceId} key={voice.voiceId}>{voice.name}</option>)}</select></label>
                <label>Modelo<select value={settings.elevenLabsModel} onChange={(event) => setSettings({ ...settings, elevenLabsModel: event.currentTarget.value as AiSettings['elevenLabsModel'] })}><option value="eleven_v4">Eleven v4 · máxima calidad</option><option value="eleven_v3">Eleven v3 · expresivo</option></select></label>
                <label>Interpretación<select value={settings.elevenLabsProfile} onChange={(event) => selectElevenLabsProfile(event.currentTarget.value as AiSettings['elevenLabsProfile'])}><option value="teacher">Profesor natural</option><option value="neutral">Neutral</option><option value="natural">Natural humano</option></select></label>
                <label>Estabilidad · {Math.round(settings.elevenLabsStability * 100)}%<input type="range" min="0" max="1" step="0.05" value={settings.elevenLabsStability} onChange={(event) => setSettings({ ...settings, elevenLabsStability: Number(event.currentTarget.value) })}/></label>
                <label>Fidelidad · {Math.round(settings.elevenLabsSimilarity * 100)}%<input type="range" min="0" max="1" step="0.05" value={settings.elevenLabsSimilarity} onChange={(event) => setSettings({ ...settings, elevenLabsSimilarity: Number(event.currentTarget.value) })}/></label>
                <button className="connection-test" type="button" disabled={!settings.elevenLabsVoiceId} onClick={previewElevenLabsVoice}>Escuchar muestra</button>
                <label className="tts-full-row">API key de ElevenLabs<div className="secret-row"><input type={showElevenLabsKey ? 'text' : 'password'} autoComplete="off" spellCheck={false} value={secrets.elevenLabsApiKey} placeholder={maskSecret(storedSecrets.elevenLabsApiKey)} onChange={(event) => updateSecret('elevenLabsApiKey', event.currentTarget.value)}/><button type="button" onClick={() => void pasteSecret('elevenLabsApiKey')}>Pegar</button><button type="button" onPointerDown={() => setShowElevenLabsKey(true)} onPointerUp={() => setShowElevenLabsKey(false)} onPointerCancel={() => setShowElevenLabsKey(false)} aria-label="Mostrar clave de ElevenLabs">👁</button></div></label>
                <button className="connection-test tts-full-row" type="button" disabled={testing !== null} onClick={() => void testElevenLabs()}>{testing === 'elevenlabs' ? 'Cargando voces…' : 'Probar ElevenLabs y cargar voces'}</button>
                {elevenLabsAccount && <div className="provider-account tts-full-row" role="status">
                  <strong>{elevenLabsAccount.creditsRemaining.toLocaleString('es')} créditos disponibles</strong>
                  <span>{elevenLabsAccount.creditsUsed.toLocaleString('es')} de {elevenLabsAccount.creditsLimit.toLocaleString('es')} usados · plan {elevenLabsAccount.tier}{elevenLabsAccount.nextResetAt ? ` · reinicia ${new Date(elevenLabsAccount.nextResetAt).toLocaleDateString('es')}` : ''}</span>
                </div>}
              </>}
            </div>
          </section>

          <section className="settings-group compact-group">
            <div className="settings-group-heading"><strong>Lectura</strong><span>Preparación de sesión</span></div>
            <label>Escucha previa por sesión<select value={sessionListeningPreview ? 'enabled' : 'disabled'} onChange={(event) => setSessionListeningPreview(event.currentTarget.value === 'enabled')}><option value="disabled">Desactivada · abrir karaoke</option><option value="enabled">Activada · escuchar mis palabras</option></select></label>
            <p>Al elegir una sesión, reproduce primero las palabras que aparecen en ese texto, están activas en Mis palabras y tienen audio. Si no encuentra ninguna, abre directamente el karaoke.</p>
          </section>

          <section className="settings-group compact-group subtitle-colors">
            <div className="settings-group-heading"><strong>Subtítulos</strong><span>Color del texto</span></div>
            {(() => {
              const panelBackground = panelColorFromTheme(getComputedStyle(document.documentElement).getPropertyValue('--mo-panel').trim() || '#1c201e');
              const selectedHex = subtitleColorHex(subtitleColor);
              return (
                <>
                  <div className="subtitle-swatches" role="radiogroup" aria-label="Color de los subtítulos">
                    {SUBTITLE_COLORS.map((option) => {
                      const ratio = option.hex ? contrastRatio(option.hex, panelBackground) : null;
                      const selected = subtitleColor === option.id;
                      return (
                        <button
                          key={option.id}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          className={`subtitle-swatch${selected ? ' active' : ''}${isLowContrast(ratio) ? ' low' : ''}`}
                          onClick={() => onSubtitleColorChange(option.id)}
                          title={ratio ? `${option.label} · contraste ${ratio.toFixed(1)}:1` : `${option.label} · según el tema activo`}
                        >
                          <i className={option.hex ? '' : 'auto'} style={option.hex ? { background: option.hex } : undefined} aria-hidden="true" />
                          <span>{option.label}</span>
                          <small>{ratio ? `${ratio.toFixed(1)}:1` : 'tema'}</small>
                        </button>
                      );
                    })}
                  </div>
                  <div className="subtitle-size-row">
                    <span>Tamaño</span>
                    <input
                      type="range"
                      min={MIN_SUBTITLE_FONT_SIZE}
                      max={MAX_SUBTITLE_FONT_SIZE}
                      step={1}
                      value={subtitleFontSize === AUTO_SUBTITLE_FONT_SIZE ? DEFAULT_SUBTITLE_FONT_SIZE : subtitleFontSize}
                      disabled={subtitleFontSize === AUTO_SUBTITLE_FONT_SIZE}
                      aria-label="Tamaño de los subtítulos en píxeles"
                      onChange={(event) => onSubtitleFontSizeChange(normalizeSubtitleFontSize(Number(event.currentTarget.value)))}
                    />
                    <output>{subtitleFontSize === AUTO_SUBTITLE_FONT_SIZE ? 'Auto' : `${subtitleFontSize} px`}</output>
                    <button
                      type="button"
                      className={`subtitle-auto${subtitleFontSize === AUTO_SUBTITLE_FONT_SIZE ? ' active' : ''}`}
                      aria-pressed={subtitleFontSize === AUTO_SUBTITLE_FONT_SIZE}
                      onClick={() => onSubtitleFontSizeChange(AUTO_SUBTITLE_FONT_SIZE)}
                    >Auto</button>
                  </div>
                  <p className="subtitle-preview" style={{ color: selectedHex ?? 'var(--mo-accent)', fontSize: subtitleFontSize === AUTO_SUBTITLE_FONT_SIZE ? undefined : `${subtitleFontSize}px` }}>这就是例子 · Este es un ejemplo de subtítulo.</p>
                  {subtitleColor !== 'auto' && isLowContrast(selectedHex ? contrastRatio(selectedHex, panelBackground) : null) && (
                    <p className="subtitle-contrast-warning" role="status">Contraste bajo sobre este tema (menos de 4.5:1). Se leerá peor en móvil.</p>
                  )}
                  <p>Se aplica solo al texto de los subtítulos. El resaltado del karaoke no cambia.</p>
                </>
              );
            })()}
          </section>

          <section className="settings-group compact-group jieba-diagnostic">
            <div className="settings-group-heading"><strong>Segmentación china</strong><span>{jiebaDiagnostic ? jiebaDiagnostic.available ? 'Jieba activo' : 'Revisar carga' : 'Sin comprobar'}</span></div>
            <p>La prueba es local, no utiliza API ni consume créditos. Debe reconocer 发现 y 我们 como palabras completas.</p>
            <button className="connection-test" type="button" disabled={testingJieba} onClick={() => void testJieba()}>{testingJieba ? 'Cargando Jieba…' : 'Probar Jieba en este dispositivo'}</button>
            {jiebaDiagnostic && <div className={jiebaDiagnostic.available ? 'jieba-result success' : 'jieba-result error'} role="status"><strong>{jiebaDiagnostic.available ? 'Jieba funciona correctamente' : 'Jieba no está disponible'}</strong><span>{jiebaDiagnostic.message}</span></div>}
          </section>

          <section className="settings-group compact-group credentials-group">
            <label>Credenciales<select value={settings.credentialStorage} onChange={(event) => setSettings({ ...settings, credentialStorage: event.currentTarget.value as AiSettings['credentialStorage'] })}><option value="device">Recordar en este dispositivo</option><option value="session">Solo durante esta sesión</option></select></label>
            <p className={secretsError ? 'credentials-status is-error' : 'credentials-status'} role={secretsError ? 'alert' : 'status'}>
              {secretsError ? `No se pudieron leer las credenciales guardadas: ${secretsError}` : credentialsStatus}
            </p>
            {draftPending && <p className="credentials-draft">Hay claves escritas en esta pestaña que todavía no se guardaron. Sobreviven a una recarga y se descartan al cerrar la pestaña.</p>}
            <div className="credentials-actions">
              <button type="button" className="credentials-clear" disabled={saving} onClick={() => void clearCredentials()}>Borrar credenciales guardadas</button>
              {secretsError && <button type="button" className="credentials-retry" onClick={onRetrySecrets}>Reintentar lectura</button>}
            </div>
            <p>Las claves no se incluirán en el diccionario, estadísticas ni exportaciones.</p>
          </section>

          <section className="settings-group backup-group">
            <div className="settings-group-heading"><strong>Datos y backup</strong><span>{backupSummary.words} palabras · {backupSummary.audio} audios · {backupSummary.conversations} conversaciones</span></div>
            <p className="backup-storage-note">Incluye {backupSummary.sentences} oraciones de contexto ({backupSummary.referenceAudio} audios TTS), {backupSummary.collocations} palabras con combinaciones ({backupSummary.collocationAudio} audios) y {backupSummary.tutorExplanations} explicaciones del tutor ({backupSummary.tutorAudio} audios).</p>
            <p className="backup-storage-note">Conversaciones: {backupSummary.conversations} · {backupSummary.turns} turnos · {backupSummary.tokens.toLocaleString('es')} tokens · USD {backupSummary.costUsd.toFixed(4)}{backupSummary.estimatedCost ? ' (estimado)' : ''}.</p>
            <p>El ZIP contiene un único JSON con palabras generadas, favoritos, estadísticas, progreso de lectura, tarjetas, repaso, historial de escucha y configuración, más los audios TTS. Nunca incluye tus API keys.</p>
            <p className={backupStatus.pendingChanges ? 'backup-pending' : 'backup-current'}>{backupStatus.pendingChanges ? `${backupStatus.pendingChanges} cambios sin respaldar` : backupStatus.lastBackupAt ? `Backup actualizado · ${new Date(backupStatus.lastBackupAt).toLocaleDateString()}` : 'Todavía no se creó un backup'}</p>
            {storageEstimate && <p className="backup-storage-note">Uso local: {formatBytes(storageEstimate.usage)} de {formatBytes(storageEstimate.quota)} disponibles.</p>}
            {progress && progress.total > 0 && <div className="backup-progress" role="status" aria-live="polite"><div className="backup-progress-bar"><i style={{ width: `${Math.min(100, Math.round((progress.done / progress.total) * 100))}%` }} /></div><span>{progress.label} {progress.percent ? `${Math.min(100, Math.round((progress.done / progress.total) * 100))} %` : `${progress.done} de ${progress.total}`}…</span></div>}
            <div className="backup-actions">
              <button type="button" disabled={transferring !== null || driveBusy} onClick={() => void exportBackup()}>{transferring === 'export' ? 'Preparando…' : 'Exportar backup'}</button>
              <button type="button" disabled={transferring !== null || driveBusy} onClick={() => backupInputRef.current?.click()}>{transferring === 'import' ? 'Restaurando…' : 'Restaurar backup'}</button>
              <button type="button" disabled={transferring !== null || driveBusy} onClick={() => verifyInputRef.current?.click()}>{transferring === 'verify' ? 'Comprobando…' : 'Comprobar backup'}</button>
              <button type="button" disabled={cleaningReferences || transferring !== null || driveBusy} onClick={() => void cleanOrphanedReferences()}>{cleaningReferences ? 'Limpiando…' : 'Limpiar audios TTS huérfanos'}</button>
              <input ref={backupInputRef} className="hidden-input" type="file" accept=".zip,application/zip" onChange={(event) => { const file = event.currentTarget.files?.[0]; if (file) void importBackup(file); }} />
              <input ref={verifyInputRef} className="hidden-input" type="file" accept=".zip,application/zip" onChange={(event) => { const file = event.currentTarget.files?.[0]; if (file) void verifyBackup(file); }} />
            </div>
            <DriveBackupPanel
              dictionary={dictionary}
              disabled={transferring !== null}
              onBusyChange={setDriveBusy}
              onBackupCreated={() => {
                setBackupStatus(getBackupStatus());
                void getEnrichmentBackupSummary(dictionary.size).then(setBackupSummary).catch(() => undefined);
              }}
              onRestored={(summary) => {
                setBackupSummary(summary);
                setBackupStatus(getBackupStatus());
                onDataRestored();
              }}
            />
          </section>

          <section className="settings-group compact-group">
            <div className="settings-group-heading"><strong>Aplicación</strong><span>Actualizaciones</span></div>
            <p>Si has copiado una versión nueva a tu servidor, pulsa aquí para buscarla sin esperar.</p>
            <p className="backup-storage-note">Instalada: {installedVersion ?? '—'} · Servidor: {serverVersion ?? '—'}</p>
            <button className="connection-test" type="button" onClick={() => void checkForUpdate()}>Buscar actualización</button>
          </section>
        </div>

        <footer className="ai-settings-footer"><span aria-live="polite">{status || 'Prueba cada conexión antes de generar contenido.'}</span><button className="primary-action" type="button" disabled={saving} onClick={() => void save()}>{saving ? 'Guardando…' : 'Guardar'}</button></footer>
      </section>
    </div>
  );
}
