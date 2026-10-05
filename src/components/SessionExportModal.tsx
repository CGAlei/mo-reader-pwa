import { useEffect, useMemo, useState } from 'react';
import type { DictionaryIndex, ParsedSession } from '../domain/models';
import { buildCleanSessionText, buildSessionVocabulary, type VocabularyExportFormat } from '../domain/session-export';

interface SessionExportModalProps {
  sessionName: string;
  parsed: ParsedSession;
  dictionary: DictionaryIndex;
  onCreateMission(): void;
  onClose(): void;
}

async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.append(area);
  area.select();
  const copied = document.execCommand('copy');
  area.remove();
  if (!copied) throw new Error('El navegador no permitió copiar el texto.');
}

export function SessionExportModal({ sessionName, parsed, dictionary, onCreateMission, onClose }: SessionExportModalProps) {
  const [status, setStatus] = useState('');
  const [vocabularyFormat, setVocabularyFormat] = useState<VocabularyExportFormat>('enriched');
  const [includeTitle, setIncludeTitle] = useState(false);
  const cleanText = useMemo(() => buildCleanSessionText(parsed), [parsed]);
  const vocabulary = useMemo(() => buildSessionVocabulary(parsed, dictionary, vocabularyFormat), [dictionary, parsed, vocabularyFormat]);
  const titledCleanText = includeTitle ? `${sessionName}\n\n${cleanText}` : cleanText;
  const shareSupported = typeof (navigator as unknown as { share?: unknown }).share === 'function';

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  async function copy(label: string, text: string): Promise<void> {
    setStatus('');
    try {
      if (!text) throw new Error(`No hay ${label.toLowerCase()} disponible para esta sesión.`);
      await copyText(text);
      setStatus(`${label} copiado al portapapeles.`);
    } catch (reason) {
      setStatus(`${reason instanceof Error ? reason.message : 'No se pudo copiar.'} Inténtalo de nuevo.`);
    }
  }

  async function share(): Promise<void> {
    if (!shareSupported) {
      setStatus('Este navegador no ofrece el menú Compartir. Puedes copiar el texto.');
      return;
    }
    try {
      await navigator.share({ title: sessionName, text: titledCleanText });
      setStatus('Texto enviado al menú Compartir.');
    } catch (reason) {
      if (reason instanceof DOMException && reason.name === 'AbortError') return;
      setStatus('No se pudo compartir el texto. Puedes copiarlo al portapapeles.');
    }
  }

  return (
    <div className="settings-backdrop" role="presentation" onClick={onClose}>
      <section className="session-export" role="dialog" aria-modal="true" aria-labelledby="session-export-title" onClick={(event) => event.stopPropagation()}>
        <header className="session-export-header">
          <div><p className="eyebrow">EXPORTAR SESIÓN</p><h2 id="session-export-title">{sessionName}</h2></div>
          <button className="icon-button" type="button" onClick={onClose} aria-label="Cerrar exportación">×</button>
        </header>
        <div className="session-export-body">
          <p>Texto limpio, sin timestamps ni datos técnicos del karaoke.</p>
          <div className="session-export-actions">
            <label className="session-export-option"><input type="checkbox" checked={includeTitle} onChange={(event) => setIncludeTitle(event.currentTarget.checked)}/><span>Incluir título en el texto</span></label>
            <button type="button" onClick={() => void copy('Texto chino', titledCleanText)}><strong>Copiar texto chino</strong><span>{titledCleanText.length.toLocaleString('es')} caracteres</span></button>
            <label>Formato del vocabulario<select value={vocabularyFormat} onChange={(event) => setVocabularyFormat(event.currentTarget.value as VocabularyExportFormat)}><option value="hanzi">Hanzi</option><option value="enriched">Hanzi, pinyin y significado</option><option value="context">Añadir frase de contexto</option></select></label>
            <button type="button" disabled={!vocabulary} onClick={() => void copy('Vocabulario', vocabulary)}><strong>Copiar vocabulario</strong><span>{vocabulary ? `${vocabulary.split(vocabularyFormat === 'context' ? '\n\n' : '\n').length} palabras` : 'Sin entradas de diccionario'}</span></button>
            <button type="button" disabled={!shareSupported} onClick={() => void share()}><strong>Compartir</strong><span>{shareSupported ? 'Menú del dispositivo' : 'No disponible en este navegador'}</span></button>
            <button className="session-export-mission" type="button" onClick={onCreateMission}><strong>Crear misión desde esta sesión</strong><span>Texto de referencia y vocabulario objetivo</span></button>
          </div>
          {status && <p className="session-export-status" role="status">{status}</p>}
        </div>
      </section>
    </div>
  );
}
