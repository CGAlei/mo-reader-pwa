import { useEffect, useRef, useState } from 'react';

interface UploadedAudioSessionModalProps {
  onClose(): void;
  onCreate(audio: File, text: string, name: string, onProgress: (message: string) => void): Promise<void>;
}

export function UploadedAudioSessionModal({ onClose, onCreate }: UploadedAudioSessionModalProps) {
  const audioInput = useRef<HTMLInputElement>(null);
  const [audio, setAudio] = useState<File | null>(null);
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  const [status, setStatus] = useState('');
  const [creating, setCreating] = useState(false);
  const [duration, setDuration] = useState<number | null>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape' && !creating) onClose(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [creating, onClose]);

  useEffect(() => {
    setDuration(null);
    if (!audio) return;
    const url = URL.createObjectURL(audio);
    const element = document.createElement('audio');
    element.preload = 'metadata';
    element.onloadedmetadata = () => setDuration(Number.isFinite(element.duration) ? element.duration : null);
    element.src = url;
    return () => { element.removeAttribute('src'); element.load(); URL.revokeObjectURL(url); };
  }, [audio]);

  async function create(): Promise<void> {
    if (!audio) { setStatus('Selecciona primero el audio MP3.'); return; }
    if (!audio.name.toLowerCase().endsWith('.mp3')) { setStatus('Para esta etapa utiliza únicamente archivos MP3.'); return; }
    const fallbackName = audio.name.replace(/\.[^.]+$/, '').trim() || 'sesion-audio';
    setCreating(true);
    setStatus(text.trim() ? 'Preparando alineación…' : 'Preparando transcripción…');
    try {
      await onCreate(audio, text.trim(), name.trim() || fallbackName, setStatus);
      setStatus('Sesión creada y cargada.');
    } catch (reason) {
      setStatus(reason instanceof Error ? reason.message : 'No se pudo crear la sesión.');
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="settings-backdrop" role="presentation" onClick={() => { if (!creating) onClose(); }}>
      <section className="reuse-package uploaded-audio-session" role="dialog" aria-modal="true" aria-labelledby="uploaded-audio-title" onClick={(event) => event.stopPropagation()}>
        <header className="reuse-package-header">
          <div><p className="eyebrow">RECUPERAR AUDIO</p><h2 id="uploaded-audio-title">Crear sesión desde audio</h2></div>
          <button className="icon-button" type="button" disabled={creating} onClick={onClose} aria-label="Cerrar">×</button>
        </header>
        <div className="reuse-package-body">
          <p className="reuse-status">Si agregas el texto chino exacto, ElevenLabs solo alineará el audio. Si lo dejas vacío, transcribirá el MP3 y usará sus timestamps por palabra.</p>
          <p className="reuse-status"><strong>Destino automático:</strong> Nuevas generaciones → Importado. Podrás clasificar la sesión por tema después.</p>
          <label className="upload-file-row">Audio MP3<input ref={audioInput} type="file" accept=".mp3,audio/mpeg" onChange={(event) => setAudio(event.currentTarget.files?.[0] ?? null)} /></label>
          <label className="upload-field">Texto chino exacto · opcional<textarea value={text} onChange={(event) => setText(event.currentTarget.value)} placeholder="Pégalo aquí si ya lo tienes. Si lo dejas vacío, ElevenLabs transcribirá el audio." /></label>
          <label className="upload-field">Nombre de la sesión<input type="text" value={name} onChange={(event) => setName(event.currentTarget.value)} placeholder={audio?.name.replace(/\.[^.]+$/, '') || 'Nombre de la sesión'} /></label>
          {audio && <p className="reuse-status">Audio seleccionado: {audio.name} · {(audio.size / 1_000_000).toFixed(1)} MB{duration !== null ? ` · ${Math.ceil(duration / 60)} min facturables aprox.` : ''} · {text.trim() ? 'Forced Alignment' : 'Transcripción'}</p>}
          {text && <p className="reuse-status">Texto cargado: {text.length.toLocaleString('es')} caracteres chinos.</p>}
          {status && <p className="reuse-status" role="status">{status}</p>}
        </div>
        <footer className="reuse-package-footer">
          <button type="button" disabled={creating} onClick={onClose}>Cancelar</button>
          <button className="primary-action" type="button" disabled={creating} onClick={() => void create()}>{creating ? 'Procesando…' : text.trim() ? 'Alinear y crear sesión' : 'Transcribir y crear sesión'}</button>
        </footer>
      </section>
    </div>
  );
}
