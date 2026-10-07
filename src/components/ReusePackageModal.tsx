import { useEffect, useMemo, useState } from 'react';
import type { WordRecord } from '../domain/enrichment';
import type { ParsedSession } from '../domain/models';
import { countReuseCandidates, createReusePromptPackage, MAX_REUSE_WORDS, prepareReuseCandidates, reuseCandidateReasons, selectReuseCandidates, type ReusePackageOptions, type ReuseSelectionLimit, type ReuseSelectionPreset, type ReuseTopicMode, type ReuseWorkType } from '../domain/reuse-package';
import { clearGeneratedSessionDraft, loadGeneratedSessionDraft, type GeneratedSessionDraft } from '../services/generated-session-drafts';

interface ReusePackageModalProps {
  records: WordRecord[];
  reviewWords: Set<string>;
  parsed?: ParsedSession;
  sessionName?: string;
  initialScope: 'session' | 'collection';
  onClose(): void;
  onGenerateSession?(prompt: string, sessionName: string, onProgress?: (message: string) => void): Promise<void>;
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
  if (!copied) throw new Error('El navegador no permitió copiar.');
}

const DEFAULT_OPTIONS: ReusePackageOptions = { workType: 'story', topicMode: 'distant', difficulty: 'same', includeTranslation: false, includeNewVocabulary: false };

const DRAFT_STAGE_LABELS: Record<NonNullable<GeneratedSessionDraft['stage']>, string> = {
  'text-generated': 'Texto generado, pendiente de aprobación',
  'text-approved': 'Texto aprobado, pendiente de audio',
  'audio-persisted': 'Audio TTS verificado y guardado',
  aligned: 'Audio y alineamiento guardados',
  'writing-session': 'Preparando archivos de la sesión',
};

function downloadDraftAudio(draft: GeneratedSessionDraft): void {
  if (!draft.audio) return;
  const url = URL.createObjectURL(draft.audio);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${draft.requestedName.replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim() || 'sesion'}-recuperado.mp3`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export function ReusePackageModal({ records, reviewWords, parsed, sessionName, initialScope, onClose, onGenerateSession }: ReusePackageModalProps) {
  const [useReference, setUseReference] = useState(initialScope === 'session');
  const effectiveParsed = useReference ? parsed : undefined;
  const effectiveSessionName = useReference ? sessionName : undefined;
  const candidates = useMemo(() => prepareReuseCandidates(records, effectiveParsed, reviewWords), [effectiveParsed, records, reviewWords]);
  const initialPreset: ReuseSelectionPreset = initialScope === 'session' ? 'all' : 'consulted';
  const initialSessionOnly = initialScope === 'session';
  const initialCandidates = selectReuseCandidates(candidates, initialPreset, 60, initialSessionOnly);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(initialCandidates.slice(0, MAX_REUSE_WORDS).map((item) => item.word)));
  const [preset, setPreset] = useState<ReuseSelectionPreset>(initialPreset);
  const [selectionLimit, setSelectionLimit] = useState<ReuseSelectionLimit>(60);
  const [sessionOnly, setSessionOnly] = useState(initialSessionOnly);
  const [search, setSearch] = useState('');
  const [options, setOptions] = useState<ReusePackageOptions>(DEFAULT_OPTIONS);
  const [status, setStatus] = useState('');
  const [showPreview, setShowPreview] = useState(false);
  const [editedPrompt, setEditedPrompt] = useState<string | null>(null);
  const [showWordPicker, setShowWordPicker] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [derivedName, setDerivedName] = useState(() => `${effectiveSessionName || 'Misión'} · hija`);
  const [recoverableDraft, setRecoverableDraft] = useState<GeneratedSessionDraft | null>(null);

  const selectedCandidates = useMemo(() => candidates.filter((item) => selected.has(item.word)), [candidates, selected]);
  const visibleCandidates = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    return needle ? candidates.filter((item) => `${item.word} ${item.pinyin} ${item.meaning}`.toLocaleLowerCase().includes(needle)) : candidates;
  }, [candidates, search]);
  const promptPackage = useMemo(() => selectedCandidates.length ? createReusePromptPackage({ sessionName: effectiveSessionName, parsed: effectiveParsed, vocabulary: selectedCandidates, options }) : null, [effectiveParsed, effectiveSessionName, options, selectedCandidates]);
  const promptText = editedPrompt ?? promptPackage?.prompt ?? '';
  const quality = useMemo(() => ({
    pinyin: selectedCandidates.filter((item) => item.pinyin).length,
    meaning: selectedCandidates.filter((item) => item.meaning).length,
    context: selectedCandidates.filter((item) => item.context).length,
    inSession: selectedCandidates.filter((item) => item.inSourceText).length,
  }), [selectedCandidates]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    void loadGeneratedSessionDraft().then(setRecoverableDraft).catch(() => undefined);
  }, []);

  function applyQuickSelection(nextPreset: ReuseSelectionPreset, nextLimit = selectionLimit, nextSessionOnly = sessionOnly): void {
    const eligibleCount = countReuseCandidates(candidates, nextPreset, nextSessionOnly);
    const next = selectReuseCandidates(candidates, nextPreset, nextLimit, nextSessionOnly);
    setPreset(nextPreset);
    setSelectionLimit(nextLimit);
    setSessionOnly(nextSessionOnly);
    setSelected(new Set(next.map((item) => item.word)));
    if (!next.length) setStatus('No hay palabras que cumplan este criterio. Puedes probar otro o seleccionar manualmente.');
    else if (eligibleCount > next.length) setStatus(`${next.length} de ${eligibleCount} palabras seleccionadas según relevancia.`);
    else setStatus(`${next.length} palabras seleccionadas.`);
  }

  function toggleWord(word: string): void {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(word)) next.delete(word);
      else if (next.size < MAX_REUSE_WORDS) next.add(word);
      else setStatus(`El límite actual es ${MAX_REUSE_WORDS} palabras.`);
      return next;
    });
  }

  function changeReference(nextUseReference: boolean): void {
    const nextCandidates = prepareReuseCandidates(records, nextUseReference ? parsed : undefined, reviewWords);
    const nextSessionOnly = nextUseReference ? sessionOnly : false;
    const next = selectReuseCandidates(nextCandidates, preset, selectionLimit, nextSessionOnly);
    setUseReference(nextUseReference);
    if (!nextUseReference && options.workType === 'linguistic-analysis') setOptions((current) => ({ ...current, workType: 'story' }));
    setSessionOnly(nextSessionOnly);
    setSelected(new Set(next.map((item) => item.word)));
    setStatus(nextUseReference ? `Sesión “${sessionName}” vinculada como texto de referencia.` : 'Misión libre: no se incluirá ningún texto de referencia.');
  }

  async function copy(label: string, text: string): Promise<void> {
    try { await copyText(text); setStatus(`${label} copiado al portapapeles.`); }
    catch (reason) { setStatus(`${reason instanceof Error ? reason.message : 'No se pudo copiar.'} Inténtalo de nuevo.`); }
  }

  async function pastePrompt(): Promise<void> {
    try {
      if (!navigator.clipboard?.readText) throw new Error('El navegador no permite leer el portapapeles.');
      const pasted = (await navigator.clipboard.readText()).trim();
      if (!pasted) throw new Error('El portapapeles está vacío.');
      setEditedPrompt(pasted);
      setShowPreview(true);
      setStatus('Prompt completo pegado. Puedes revisarlo o editarlo antes de crear la sesión.');
    } catch (reason) {
      setStatus(`${reason instanceof Error ? reason.message : 'No se pudo pegar el prompt.'} Puedes tocar el área y pegarlo manualmente.`);
    }
  }

  async function generateSession(): Promise<void> {
    if (!promptPackage || !onGenerateSession) return;
    if (recoverableDraft) {
      setStatus('Primero reanuda o descarta la sesión en preparación. No se iniciará otro gasto de TTS.');
      return;
    }
    setGenerating(true);
    setStatus('Generando texto chino y preparando la sesión…');
    try {
      await onGenerateSession(promptText, derivedName, setStatus);
      const pending = await loadGeneratedSessionDraft();
      setRecoverableDraft(pending);
      setStatus(pending ? 'La sesión quedó guardada para continuarla. No se iniciará otra hasta resolverla.' : 'Sesión creada y cargada.');
    } catch (reason) {
      setStatus(reason instanceof Error ? reason.message : 'No se pudo crear la sesión.');
    } finally {
      setGenerating(false);
    }
  }

  async function resumeDraft(): Promise<void> {
    if (!recoverableDraft || !onGenerateSession) return;
    setGenerating(true);
    setStatus(recoverableDraft.audio ? 'Recuperando el audio TTS guardado…' : 'Recuperando el texto guardado…');
    try {
      await onGenerateSession(recoverableDraft.prompt, recoverableDraft.requestedName, setStatus);
      setRecoverableDraft(null);
      setStatus('Sesión recuperada y cargada.');
    } catch (reason) {
      setStatus(reason instanceof Error ? reason.message : 'No se pudo reanudar el borrador.');
    } finally { setGenerating(false); }
  }

  async function discardDraft(): Promise<void> {
    if (!recoverableDraft || !window.confirm(`¿Descartar el borrador “${recoverableDraft.requestedName}”?${recoverableDraft.audio ? ' Contiene audio TTS guardado.' : ''}`)) return;
    await clearGeneratedSessionDraft();
    setRecoverableDraft(null);
    setStatus('Borrador descartado.');
  }

  if (showWordPicker) return (
    <div className="settings-backdrop" role="presentation" onClick={() => setShowWordPicker(false)}>
      <section className="reuse-package reuse-vocabulary-selector" role="dialog" aria-modal="true" aria-labelledby="reuse-vocabulary-title" onClick={(event) => event.stopPropagation()}>
        <header className="reuse-package-header">
          <div><p className="eyebrow">VOCABULARIO OBJETIVO</p><h2 id="reuse-vocabulary-title">Elegir vocabulario</h2></div>
          <button className="icon-button" type="button" onClick={() => setShowWordPicker(false)} aria-label="Volver a la misión">‹</button>
        </header>
        <div className="reuse-vocabulary-body">
          <section className="reuse-vocabulary-toolbar">
            <div className="reuse-vocabulary-count"><strong>{selected.size}/{MAX_REUSE_WORDS}</strong><span>{selected.size === MAX_REUSE_WORDS ? 'Límite alcanzado' : 'palabras seleccionadas'}</span></div>
            <input type="search" value={search} onChange={(event) => setSearch(event.currentTarget.value)} placeholder="Buscar palabra…" aria-label="Buscar vocabulario objetivo" />
            <div className="reuse-vocabulary-actions" aria-label="Selección rápida de vocabulario">
              <button className={preset === 'consulted' ? 'active' : ''} type="button" onClick={() => applyQuickSelection('consulted', selectionLimit)}>Consultadas</button>
              <button className={preset === 'favorites' ? 'active' : ''} type="button" onClick={() => applyQuickSelection('favorites')}>Favoritas</button>
              <span aria-hidden="true" />
              {([30, 60] as const).map((limit) => <button className={selectionLimit === limit ? 'active' : ''} type="button" key={limit} onClick={() => applyQuickSelection(preset, limit)}>{limit}</button>)}
              <button type="button" onClick={() => { setSelected(new Set()); setStatus('Selección vaciada.'); }}>Quitar selección</button>
            </div>
          </section>
          <div className="reuse-vocabulary-list">
            {visibleCandidates.length ? visibleCandidates.map((item) => { const reasons = reuseCandidateReasons(item); return <label key={item.word} className={selected.has(item.word) ? 'selected' : ''}><input type="checkbox" checked={selected.has(item.word)} onChange={() => toggleWord(item.word)}/><strong lang="zh-CN">{item.word}</strong><span>{item.pinyin || 'sin pinyin'} · {item.meaning || 'sin significado'}{reasons.length ? <small>{reasons.slice(0, 3).join(' · ')}</small> : null}</span>{item.inSourceText && <i>en sesión</i>}</label>; }) : <p>No hay coincidencias.</p>}
          </div>
        </div>
        <footer className="reuse-vocabulary-footer">
          <button type="button" onClick={() => setShowWordPicker(false)}>Confirmar selección · {selected.size}</button>
        </footer>
      </section>
    </div>
  );

  return (
    <div className="settings-backdrop" role="presentation" onClick={onClose}>
      <section className="reuse-package" role="dialog" aria-modal="true" aria-labelledby="reuse-package-title" onClick={(event) => event.stopPropagation()}>
        <header className="reuse-package-header">
          <div><p className="eyebrow">{useReference ? 'MISIÓN DESDE ESTA SESIÓN' : 'MISIÓN LIBRE'}</p><h2 id="reuse-package-title">Preparar prompt portable</h2></div>
          <button className="icon-button" type="button" onClick={onClose} aria-label="Cerrar misión">×</button>
        </header>
        <div className="reuse-package-body">
          {recoverableDraft && <section className="reuse-draft-recovery">
            <div><strong>Sesión en preparación</strong><span>{recoverableDraft.requestedName} · {[...recoverableDraft.text].length.toLocaleString('es')} caracteres</span><b>{recoverableDraft.stage ? DRAFT_STAGE_LABELS[recoverableDraft.stage] : recoverableDraft.audio ? 'Audio TTS guardado · no se volverá a generar' : 'Texto guardado · audio todavía no generado'}</b></div>
            <div><button type="button" disabled={generating} onClick={() => void resumeDraft()}>Reanudar borrador</button>{recoverableDraft.audio && <button type="button" disabled={generating} onClick={() => downloadDraftAudio(recoverableDraft)}>Descargar MP3</button>}<button type="button" disabled={generating} onClick={() => void discardDraft()}>Descartar</button></div>
          </section>}
          <section className="reuse-summary">
            <strong>{selected.size} palabras seleccionadas</strong>
            <span>{quality.pinyin} con pinyin · {quality.meaning} con significado · {useReference ? `${quality.context} con contexto · ${quality.inSession} en esta sesión` : 'sin texto de referencia'}</span>
            {promptPackage && <span>Prompt v{promptPackage.promptVersion} · {promptPackage.approximateCharacters.toLocaleString('es')} caracteres · ≈ {promptPackage.approximateTokens.toLocaleString('es')} tokens</span>}
          </section>

          {initialScope === 'collection' && parsed && sessionName && <section className="reuse-reference-choice"><div><strong>Referencia</strong><span>{useReference ? `Usando “${sessionName}”` : 'Misión independiente de la sesión abierta'}</span></div><label><input type="checkbox" checked={useReference} onChange={(event) => changeReference(event.currentTarget.checked)} />Usar la sesión abierta</label></section>}

          <section className="reuse-quick-selection" aria-labelledby="reuse-quick-title">
            <div className="reuse-quick-heading"><div><strong id="reuse-quick-title">Selección rápida</strong><span>Las palabras simples no se ocultan; quedan disponibles en la lista.</span></div>{useReference && parsed && <label><input type="checkbox" checked={sessionOnly} onChange={(event) => applyQuickSelection(preset, selectionLimit, event.currentTarget.checked)} />Solo esta sesión</label>}</div>
            <div className="reuse-selection-actions">
              <div className="reuse-scope-actions" aria-label="Criterio de selección">
                <button className={preset === 'consulted' ? 'active' : ''} type="button" onClick={() => applyQuickSelection('consulted', selectionLimit)}>Consultadas</button>
                <button className={preset === 'favorites' ? 'active' : ''} type="button" onClick={() => applyQuickSelection('favorites')}>Favoritas</button>
                <button type="button" onClick={() => { setSelected(new Set()); setStatus('Selección vaciada.'); }}>Quitar selección</button>
              </div>
              <div className="reuse-limit-actions" aria-label="Cantidad máxima">
                {([30, 60] as const).map((limit) => <button className={selectionLimit === limit ? 'active' : ''} type="button" key={limit} onClick={() => applyQuickSelection(preset, limit)}>{limit}</button>)}
              </div>
            </div>
          </section>

          <section className="reuse-options">
            {onGenerateSession && <label className="reuse-name reuse-full">Nombre de la sesión hija<input type="text" value={derivedName} onChange={(event) => setDerivedName(event.currentTarget.value)} placeholder="Ejemplo: El silencio y la memoria" /></label>}
            <label className="reuse-work">Tipo de texto<select value={options.workType} onChange={(event) => setOptions({ ...options, workType: event.currentTarget.value as ReuseWorkType })}><option value="story">Obra continua por escenas</option><option value="series">Serie de textos conectados</option><option value="dialogue">Ensayo dialogado</option>{useReference && <><option value="linguistic-analysis">Análisis lingüístico</option><option value="third-person-analysis">Análisis en tercera persona</option></>}</select></label>
            <label className="reuse-context">Contexto nuevo<select value={options.topicMode} disabled={options.workType === 'linguistic-analysis' || options.workType === 'third-person-analysis'} onChange={(event) => setOptions({ ...options, topicMode: event.currentTarget.value as ReuseTopicMode })}>{options.workType === 'linguistic-analysis' || options.workType === 'third-person-analysis' ? <option value={options.topicMode}>Analizar texto original</option> : <><option value="distant">{useReference ? 'Alejado del texto original' : 'Tema completamente nuevo'}</option><option value="proposed">Que la IA proponga</option><option value="manual">Tema escrito por mí</option></>}</select></label>
            {options.workType !== 'linguistic-analysis' && options.topicMode === 'manual' && <label className="reuse-topic">Tema<input type="text" value={options.topic ?? ''} onChange={(event) => setOptions({ ...options, topic: event.currentTarget.value })} placeholder="Ejemplo: una ciudad que pierde la memoria" /></label>}
            <label className="reuse-difficulty">Dificultad<select value={options.difficulty} onChange={(event) => setOptions({ ...options, difficulty: event.currentTarget.value as ReusePackageOptions['difficulty'] })}><option value="same">{useReference ? 'Similar al original' : 'Intermedia natural'}</option><option value="intermediate">Intermedia</option><option value="advanced">Avanzada</option></select></label>
          </section>

          <button className="reuse-vocabulary-summary" type="button" onClick={() => setShowWordPicker(true)}>
            <span><strong>Vocabulario — {selected.size} de {candidates.length}</strong></span>
            <span className="reuse-vocabulary-chips" aria-hidden="true">{selectedCandidates.slice(0, 8).map((item) => <i lang="zh-CN" key={item.word}>{item.word}</i>)}{selectedCandidates.length > 8 && <i>+{selectedCandidates.length - 8}</i>}</span>
            <b>Revisar vocabulario</b>
          </button>

          <button className="reuse-preview-toggle" type="button" disabled={!promptPackage} onClick={() => setShowPreview((value) => !value)}>{showPreview ? 'Ocultar prompt' : 'Previsualizar prompt completo'}</button>
          {showPreview && promptPackage && <textarea className="reuse-preview" value={promptText} onChange={(event) => setEditedPrompt(event.currentTarget.value)} aria-label="Prompt completo editable" />}
          <div className="reuse-action-stack">
            {onGenerateSession && <button className="reuse-generate-action" type="button" disabled={!promptText || generating || Boolean(recoverableDraft)} onClick={() => void generateSession()}>{generating ? 'Creando sesión…' : recoverableDraft ? 'Primero resuelve la sesión pendiente' : 'Crear sesión con ElevenLabs'}</button>}
            <button className="reuse-copy-action" type="button" disabled={!promptText || generating} onClick={() => void copy('Prompt completo', promptText)}>Copiar prompt completo</button>
            <button className="reuse-copy-action" type="button" disabled={generating} onClick={() => void pastePrompt()}>Pegar prompt completo</button>
          </div>
          {status && <div className={`reuse-status${generating ? ' generating' : ''}`} role="status" title={status}>{generating && <span className="reuse-status-dot" aria-hidden="true"/>}<span>{status}</span></div>}
        </div>
      </section>
    </div>
  );
}
