import { useState } from 'react';
import { MAX_DERIVED_SESSION_CHARACTERS } from '../domain/reuse-package';

interface GeneratedTextReviewModalProps {
  text: string;
  model: string;
  onCancel(): void;
  onAccept(text: string): void;
}

async function pasteText(): Promise<string> {
  if (navigator.clipboard?.readText) return navigator.clipboard.readText();
  throw new Error('El navegador no permitió leer el portapapeles. Mantén pulsado el editor y usa Pegar.');
}

export function GeneratedTextReviewModal({ text: initialText, model, onCancel, onAccept }: GeneratedTextReviewModalProps) {
  const [text, setText] = useState(initialText);
  const [status, setStatus] = useState('');
  const [confirmOverLimit, setConfirmOverLimit] = useState(false);

  async function paste(): Promise<void> {
    try { setText(await pasteText()); setConfirmOverLimit(false); setStatus('Texto pegado. Revísalo antes de generar audio.'); }
    catch (reason) { setStatus(reason instanceof Error ? reason.message : 'No se pudo pegar el texto.'); }
  }

  function accept(): void {
    const clean = text.trim();
    if (!clean) { setStatus('Escribe o pega un texto chino antes de continuar.'); return; }
    if (!/[\u3400-\u9fff]/u.test(clean)) { setStatus('El texto debe contener chino simplificado.'); return; }
    if ([...clean].length > MAX_DERIVED_SESSION_CHARACTERS && !confirmOverLimit) {
      setConfirmOverLimit(true);
      setStatus(`Aviso: el texto supera los ${MAX_DERIVED_SESSION_CHARACTERS.toLocaleString('es')} caracteres recomendados. Edita el texto o pulsa otra vez “Generar de todos modos”.`);
      return;
    }
    onAccept(clean);
  }

  return <div className="settings-backdrop" role="presentation">
    <section className="generated-text-review" role="dialog" aria-modal="true" aria-labelledby="generated-text-review-title">
      <header className="generated-text-review-header">
        <div><p className="eyebrow">REVISIÓN ANTES DEL TTS</p><h2 id="generated-text-review-title">Revisar texto chino</h2></div>
      </header>
      <div className="generated-text-review-body">
        <p className="generated-text-review-note">El texto fue generado con {model}. Todavía no se ha llamado a ElevenLabs ni se han consumido créditos de audio.</p>
        <textarea value={text} onChange={(event) => { setText(event.currentTarget.value); setConfirmOverLimit(false); }} aria-label="Texto chino que se convertirá en audio" spellCheck={false} lang="zh-CN" />
        <div className="generated-text-review-meta"><span className={[...text].length > MAX_DERIVED_SESSION_CHARACTERS ? 'over-limit' : ''}>{[...text].length.toLocaleString('es')} / {MAX_DERIVED_SESSION_CHARACTERS.toLocaleString('es')} caracteres recomendados</span><span>Se usará exactamente el texto aprobado</span></div>
        {status && <p className="generated-text-review-status" role="status">{status}</p>}
      </div>
      <footer className="generated-text-review-actions">
        <button type="button" onClick={() => { setText(initialText); setConfirmOverLimit(false); }}>Restaurar texto generado</button>
        <button type="button" onClick={() => void paste()}>Pegar texto</button>
        <button type="button" onClick={onCancel}>Cancelar</button>
        <button className="primary-action" type="button" onClick={accept}>{[...text].length > MAX_DERIVED_SESSION_CHARACTERS ? 'Generar de todos modos' : 'Aceptar y generar audio'}</button>
      </footer>
    </section>
  </div>;
}
