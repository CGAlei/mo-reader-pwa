import { useEffect, useMemo, useRef, useState } from 'react';
import { PART_OF_SPEECH_LABELS, type WordCollectionStatus, type WordRecord } from '../domain/enrichment';
import { isFreeLookupQuery, matchesWordSearch, queryWordRecords, type SortDirection, type WordContentFilter, type WordPeriod, type WordSort, type WordStateFilter, type WordSyllableFilter } from '../domain/word-collection';
import { reviewRowInfo, type ReviewRowInfo, type SrsCardRecord } from '../domain/srs';
import { firstMeanings } from '../domain/hud';
import { UiIcon } from './UiIcon';
import { WordAudioSheet } from './WordAudioSheet';

interface WordCollectionScreenProps {
  records: WordRecord[];
  reviewCards: ReadonlyMap<string, SrsCardRecord>;
  referenceWords: ReadonlySet<string>;
  tutorWords: ReadonlySet<string>;
  collocationAudioWords: ReadonlySet<string>;
  tutorAudioWords: ReadonlySet<string>;
  collectionAudio: { word: string; type: 'insight' | 'collocation' | 'tutor'; key: string } | null;
  loading: boolean;
  playingWord: string | null;
  onBack(): void;
  onOpen(record: WordRecord): void;
  onConsultWord(hanzi: string): void;
  onToggleFavorite(record: WordRecord): Promise<void>;
  onPlayInsightAudio(word: string): void;
  onPlayCollocationAudio(key: string, word: string): void;
  onPlayTutorAudio(key: string, word: string): void;
  onUpdateOrganization(record: WordRecord, tags: string[], status: WordCollectionStatus): Promise<void>;
  onDelete(record: WordRecord): Promise<void>;
  canClassify: boolean;
  onClassify(record: WordRecord): Promise<WordRecord>;
  onToggleReview(record: WordRecord): Promise<void>;
  onCreateMission(): void;
}

const PERIODS: Array<[WordPeriod, string]> = [['today', 'Hoy'], ['7d', '7 días'], ['30d', '30 días'], ['90d', '3 meses'], ['all', 'Todo']];

function relativeDate(value: string): string {
  const elapsed = Math.max(0, Date.now() - Date.parse(value));
  const days = Math.floor(elapsed / 86_400_000);
  if (days === 0) return 'hoy';
  if (days === 1) return 'ayer';
  if (days < 30) return `hace ${days} días`;
  const months = Math.floor(days / 30);
  return months === 1 ? 'hace 1 mes' : `hace ${months} meses`;
}

function normalizedTags(value: string): string[] {
  return [...new Set(value.split(',').map((tag) => tag.trim()).filter(Boolean))].slice(0, 12);
}

export function WordCollectionScreen({ records, reviewCards, referenceWords, tutorWords, collocationAudioWords, tutorAudioWords, collectionAudio, loading, playingWord, onBack, onOpen, onConsultWord, onToggleFavorite, onPlayInsightAudio, onPlayCollocationAudio, onPlayTutorAudio, onUpdateOrganization, onDelete, canClassify, onClassify, onToggleReview, onCreateMission }: WordCollectionScreenProps) {
  const [search, setSearch] = useState('');
  const [period, setPeriod] = useState<WordPeriod>('30d');
  const [state, setState] = useState<WordStateFilter>('all');
  const [content, setContent] = useState<WordContentFilter>('all');
  const [sort, setSort] = useState<WordSort>('recent');
  const [direction, setDirection] = useState<SortDirection>('desc');
  const [syllables, setSyllables] = useState<WordSyllableFilter>('all');
  const [selectedWords, setSelectedWords] = useState<Set<string>>(new Set());
  const [selectionMode, setSelectionMode] = useState(false);
  const [audioSheetRecord, setAudioSheetRecord] = useState<WordRecord | null>(null);
  const [bulkActionsOpen, setBulkActionsOpen] = useState(false);
  const [batchActionBusy, setBatchActionBusy] = useState(false);
  const [actionRecord, setActionRecord] = useState<WordRecord | null>(null);
  const [tagDraft, setTagDraft] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [batchConfirm, setBatchConfirm] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null);
  const [batchError, setBatchError] = useState('');
  const holdRef = useRef<{ pointerId: number; timer: number } | null>(null);
  const suppressOpenRef = useRef(false);
  const batchStopRef = useRef(false);
  const reviewSummary = useMemo(() => {
    const entries = new Map<string, ReviewRowInfo>();
    let due = 0;
    const nowMs = Date.now();
    for (const record of records) {
      if (record.collectionStatus !== 'active') continue;
      const card = reviewCards.get(record.word);
      if (!card) continue;
      const info = reviewRowInfo(card, nowMs);
      entries.set(record.word, info);
      if (info.tone === 'new' || info.tone === 'due' || info.tone === 'overdue') due += 1;
    }
    return { entries, total: entries.size, due };
  }, [records, reviewCards]);
  const reviewWords = useMemo(() => new Set(reviewSummary.entries.keys()), [reviewSummary]);
  const visible = useMemo(() => queryWordRecords(records, { search, period, state, content, sort, direction, syllables, referenceWords, tutorWords, reviewWords }), [content, direction, period, records, referenceWords, reviewWords, search, sort, state, syllables, tutorWords]);
  const normalizedSearch = search.trim();
  const hasRecordMatch = useMemo(() => records.some((record) => matchesWordSearch(record, search)), [records, search]);
  const canConsultWord = isFreeLookupQuery(search) && !hasRecordMatch;
  const selected = useMemo(() => visible.filter((record) => selectedWords.has(record.word)), [selectedWords, visible]);
  const classifiable = useMemo(() => visible.filter((record) => record.hasInsight && !record.classificationGeneratedAt).slice(0, 25), [visible]);
  const activeCount = records.filter((record) => record.collectionStatus === 'active').length;

  const openActions = (record: WordRecord) => {
    setActionRecord(record);
    setTagDraft(record.tags.join(', '));
    setConfirmDelete(false);
    setActionError('');
  };
  const closeActions = () => { if (!actionBusy) setActionRecord(null); };
  const toggleSelected = (word: string) => setSelectedWords((current) => { const next = new Set(current); if (next.has(word)) next.delete(word); else next.add(word); return next; });
  const resetFilters = () => {
    setSearch('');
    setPeriod('30d');
    setState('all');
    setContent('all');
    setSyllables('all');
    setSort('recent');
    setDirection('desc');
  };
  const applyBatch = async (action: 'review' | 'favorite' | 'unfavorite' | 'archive' | 'ignore' | 'reset' | 'delete') => {
    if (!selected.length || batchActionBusy) return;
    setBatchActionBusy(true);
    try {
      for (const record of selected) {
        if (action === 'review') await onToggleReview(record);
        else if (action === 'favorite') { if (!record.favorite) await onToggleFavorite(record); }
        else if (action === 'unfavorite') { if (record.favorite) await onToggleFavorite(record); }
        else if (action === 'reset') {
          if (reviewWords.has(record.word)) await onToggleReview(record);
          if (record.favorite) await onToggleFavorite(record);
          if (record.collectionStatus !== 'active') await onUpdateOrganization(record, record.tags, 'active');
        }
        else if (action === 'delete') await onDelete(record);
        else await onUpdateOrganization(record, record.tags, action === 'archive' ? 'archived' : 'ignored');
      }
      setSelectedWords(new Set());
    } finally { setBatchActionBusy(false); }
  };
  const applyOrganization = async (status: WordCollectionStatus) => {
    if (!actionRecord) return;
    setActionBusy(true);
    setActionError('');
    try {
      await onUpdateOrganization(actionRecord, normalizedTags(tagDraft), status);
      setActionRecord(null);
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : 'No se pudo actualizar la palabra.');
    } finally { setActionBusy(false); }
  };
  const permanentlyDelete = async () => {
    if (!actionRecord) return;
    setActionBusy(true);
    setActionError('');
    try { await onDelete(actionRecord); setActionRecord(null); }
    catch (reason) { setActionError(reason instanceof Error ? reason.message : 'No se pudo eliminar la palabra.'); }
    finally { setActionBusy(false); }
  };
  const classifyAction = async () => {
    if (!actionRecord) return;
    setActionBusy(true);
    setActionError('');
    try { setActionRecord(await onClassify(actionRecord)); }
    catch (reason) { setActionError(reason instanceof Error ? reason.message : 'No se pudo clasificar la palabra.'); }
    finally { setActionBusy(false); }
  };
  const toggleReview = async () => {
    if (!actionRecord) return;
    setActionBusy(true);
    setActionError('');
    try { await onToggleReview(actionRecord); }
    catch (reason) { setActionError(reason instanceof Error ? reason.message : 'No se pudo actualizar el repaso.'); }
    finally { setActionBusy(false); }
  };
  const classifyVisible = async () => {
    if (!classifiable.length || batchProgress) return;
    setBatchConfirm(false);
    setBatchError('');
    batchStopRef.current = false;
    setBatchProgress({ done: 0, total: classifiable.length });
    for (let index = 0; index < classifiable.length; index += 1) {
      if (batchStopRef.current) { setBatchProgress(null); return; }
      try { await onClassify(classifiable[index]); setBatchProgress({ done: index + 1, total: classifiable.length }); }
      catch (reason) {
        setBatchError(`Se detuvo en ${classifiable[index].word}: ${reason instanceof Error ? reason.message : 'error desconocido'}`);
        setBatchProgress(null);
        return;
      }
    }
    setBatchProgress(null);
  };
  const cancelHold = () => {
    if (holdRef.current) window.clearTimeout(holdRef.current.timer);
    holdRef.current = null;
  };
  const startHold = (event: React.PointerEvent, record: WordRecord) => {
    cancelHold();
    const pointerId = event.pointerId;
    holdRef.current = { pointerId, timer: window.setTimeout(() => {
      suppressOpenRef.current = true;
      holdRef.current = null;
      openActions(record);
    }, 600) };
  };

  useEffect(() => {
    if (!actionRecord) return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') closeActions(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [actionBusy, actionRecord]);

  return (
    <section className="word-collection" aria-labelledby="word-collection-title">
      <header className="word-collection-header">
        <button className="icon-button" type="button" onClick={onBack} aria-label="Volver al lector">‹</button>
        <div><p className="eyebrow">COLECCIÓN</p><h1 id="word-collection-title">Mis palabras</h1></div>
        <div className="word-collection-header-actions">
          <button className="icon-button icon-with-svg" type="button" disabled={activeCount === 0} onClick={onCreateMission} aria-label="Crear misión libre con Mis palabras" title="Crear misión libre"><UiIcon name="mission"/></button>
          <button className="icon-button icon-with-svg" type="button" onClick={resetFilters} aria-label="Restablecer todos los filtros" title="Restablecer filtros"><UiIcon name="replay"/></button>
          <span className="word-result-count" title={`${activeCount} activas`}>{visible.length}</span>
        </div>
      </header>

      <div className="word-collection-tools">
        <input type="search" value={search} onChange={(event) => setSearch(event.currentTarget.value)} placeholder="Buscar hanzi, pinyin sin tonos o significado" aria-label="Buscar palabras" />
        {canConsultWord && <button className="free-lookup" type="button" onClick={() => onConsultWord(normalizedSearch)} aria-label={`Consultar ${normalizedSearch} como palabra nueva`}><span lang="zh-CN">{normalizedSearch}</span> · Consultar como palabra nueva</button>}
        <div className="period-chips" aria-label="Período">
          {PERIODS.map(([value, label]) => <button className={period === value ? 'active' : ''} type="button" key={value} onClick={() => setPeriod(value)}>{label}</button>)}
        </div>
        <div className="word-filter-row compact-filter-bar" aria-label="Filtros de colección">
          <label className="compact-select" title="Estado"><UiIcon name="visibility"/><select aria-label="Estado" value={state} onChange={(event) => { const next = event.currentTarget.value as WordStateFilter; setState(next); if (next === 'review') setPeriod('all'); }}><option value="all">Activas</option><option value="review">En repaso</option><option value="favorite">Favoritas</option><option value="archived">Archivadas</option><option value="ignored">Ignoradas</option></select></label>
          <button
            className={`sort-direction word-review-view${state === 'review' ? ' active' : ''}`}
            type="button"
            aria-pressed={state === 'review'}
            aria-label={state === 'review' ? 'Quitar el filtro de repaso' : `${reviewSummary.total > 0 ? `Ver solo las ${reviewSummary.total} palabras en repaso` : 'Ver palabras en repaso'}${reviewSummary.due > 0 ? `. ${reviewSummary.due} para hoy` : ''}`}
            title={state === 'review' ? 'Quitar el filtro de repaso' : `Ver solo repaso${reviewSummary.total > 0 ? ` · ${reviewSummary.total} en repaso` : ''}${reviewSummary.due > 0 ? ` · ${reviewSummary.due} para hoy` : ''}`}
            onClick={() => {
              if (state === 'review') { setState('all'); return; }
              setState('review');
              setPeriod('all');
            }}
          >
            <UiIcon name="replay" />
            {reviewSummary.total > 0 && <span className="word-review-view-count" aria-hidden="true">{reviewSummary.total}</span>}
          </button>
          <label className="compact-select" title="Contenido"><UiIcon name="layers"/><select aria-label="Contenido" value={content} onChange={(event) => setContent(event.currentTarget.value as WordContentFilter)}><option value="all">Todo el contenido</option><option value="audio">Con audio</option><option value="sentences">Con oraciones</option><option value="tutor">Con tutor</option></select></label>
          <label className="compact-select pos-filter" title="Tipo"><UiIcon name="type"/><select aria-label="Tipo" value={syllables} onChange={(event) => setSyllables(event.currentTarget.value as WordSyllableFilter)}><option value="all">Todas</option><option value="mono">Monosílabos</option><option value="bi">Bisílabos</option><option value="triPlus">Trisílabos o más</option></select></label>
          <label className="compact-select sort-filter" title="Orden"><UiIcon name="order"/><select aria-label="Orden" value={sort} onChange={(event) => setSort(event.currentTarget.value as WordSort)}><option value="recent">Recientes</option><option value="interest">Interés</option><option value="added">Agregadas</option></select></label>
          <button className="sort-direction" type="button" onClick={() => setDirection((current) => current === 'desc' ? 'asc' : 'desc')} aria-label={direction === 'desc' ? 'Cambiar a orden ascendente' : 'Cambiar a orden descendente'}>{direction === 'desc' ? '↓' : '↑'}</button>
          <button className={`sort-direction${selectionMode ? ' active' : ''}`} type="button" onClick={() => { setSelectionMode((current) => !current); setSelectedWords(new Set()); setBulkActionsOpen(false); }} aria-label={selectionMode ? 'Cerrar selección múltiple' : 'Seleccionar varias palabras'}><UiIcon name="select"/></button>
          {selectionMode && selected.length > 0 && <button className="bulk-actions-inline" type="button" onClick={() => setBulkActionsOpen(true)}>Acciones ({selected.length})</button>}
        </div>
        {classifiable.length > 0 && <div className="classification-bar">
          <span>{batchProgress ? `Clasificando ${batchProgress.done} de ${batchProgress.total}…` : `${classifiable.length}${visible.filter((record) => record.hasInsight && !record.classificationGeneratedAt).length > 25 ? '+' : ''} con explicación sin clasificar`}</span>
          {batchProgress ? <button type="button" onClick={() => { batchStopRef.current = true; }}>Detener</button> : <button type="button" disabled={!canClassify} onClick={() => setBatchConfirm(true)}>{canClassify ? 'Clasificar lote' : 'Falta OpenRouter'}</button>}
        </div>}
        {batchConfirm && <div className="classification-confirm"><p>Se hará una llamada por palabra para {classifiable.length} palabras visibles. El lote se detendrá ante el primer error.</p><div><button type="button" onClick={() => setBatchConfirm(false)}>Cancelar</button><button type="button" onClick={() => void classifyVisible()}>Confirmar {classifiable.length} llamadas</button></div></div>}
        {batchError && <p className="classification-error" role="alert">{batchError}</p>}
      </div>

      <div className="word-list" aria-live="polite">
        {loading ? <div className="word-list-empty">Cargando colección…</div> : visible.length === 0 ? <div className="word-list-empty"><strong>{records.length ? 'No hay coincidencias' : 'Todavía no hay palabras'}</strong><span>{records.length ? 'Prueba otro período o filtro.' : 'Los taps y las consultas del lector aparecerán aquí.'}</span></div> : visible.map((record) => {
          const review = reviewSummary.entries.get(record.word) ?? null;
          const rowClassName = `word-list-row${selectionMode ? ' selection-mode' : ''}${selectedWords.has(record.word) ? ' selected' : ''}${review ? ' is-review' : ''}${review?.urgent ? ' is-urgent' : ''}${review ? ` is-${review.tone}` : ''}${record.favorite ? ' is-favorite' : ''}`;
          const rowLabel = `Abrir ${record.word}${record.favorite ? '. Favorita' : ''}${review ? `. En repaso, ${review.label.toLowerCase()}` : ''}`;
          return (
          <article className={rowClassName} key={record.word}>
            {review && <span className={`word-row-srs-rail tone-${review.railTone}`} aria-hidden="true" />}
            {selectionMode && <button className="word-select-toggle" type="button" onClick={() => toggleSelected(record.word)} aria-label={`${selectedWords.has(record.word) ? 'Quitar' : 'Seleccionar'} ${record.word}`} aria-pressed={selectedWords.has(record.word)}>{selectedWords.has(record.word) ? '✓' : '○'}</button>}
            <button className="word-list-main" type="button" onPointerDown={(event) => startHold(event, record)} onPointerMove={cancelHold} onPointerUp={cancelHold} onPointerCancel={cancelHold} onContextMenu={(event) => { event.preventDefault(); openActions(record); }} onClick={() => { if (suppressOpenRef.current) { suppressOpenRef.current = false; return; } onOpen(record); }} aria-label={rowLabel}>
              <strong lang="zh-CN">{record.word}</strong>
              <span className={`word-list-copy${review ? ' has-review' : ''}`}>
                <span className="word-list-pinyin">
                  <b>{record.pinyin || '—'}</b>
                  {record.favorite && <span className="word-row-favorite" aria-hidden="true">★</span>}
                </span>
                <span className={`word-list-detail${review ? ' has-review' : ''}`}>
                  <small>{firstMeanings(record.meaning, 2) || 'Significado no disponible'}</small>
                  {review && (
                    <span className={`word-row-review${review.urgent ? ' is-urgent' : ''} tone-${review.railTone}`} title={`En repaso · ${review.label}`} aria-hidden="true">
                      {record.favorite && <span className="word-row-review-star">★</span>}
                      <span className="word-row-review-glyph">↻</span>
                      {review.label}
                    </span>
                  )}
                  {(record.tags.length > 0 || record.partOfSpeech.length > 0) && <span className="word-row-tags">{record.partOfSpeech.slice(0, 1).map((part) => <i key={part}>{PART_OF_SPEECH_LABELS[part]}</i>)}{record.tags.slice(0, 1).map((tag) => <i key={tag}>{tag}</i>)}</span>}
                </span>
              </span>
              <span className="word-list-meta"><small>{relativeDate(record.lastSeenAt)}</small><i>{record.interestScore} pts</i></span>
            </button>
            <div className="word-list-actions">
              {record.hasInsight && <span className="word-state-dot" title="Con explicación">i</span>}
              {(record.hasAudio || collocationAudioWords.has(record.word) || tutorAudioWords.has(record.word)) && <button type="button" onClick={() => setAudioSheetRecord(record)} aria-label={playingWord === record.word ? `Pausar o elegir audio de ${record.word}` : `Escuchar audio de ${record.word}`}>{playingWord === record.word ? 'Ⅱ' : '▶'}</button>}
              <button className={record.favorite ? 'favorite active' : 'favorite'} type="button" onClick={() => onToggleFavorite(record)} aria-label={record.favorite ? `Quitar ${record.word} de favoritos` : `Marcar ${record.word} como favorita`}>{record.favorite ? '★' : '☆'}</button>
              <button className="word-more" type="button" onClick={() => openActions(record)} aria-label={`Más acciones para ${record.word}`}>⋮</button>
            </div>
          </article>
          );
        })}
      </div>

      {audioSheetRecord && <WordAudioSheet record={audioSheetRecord} activeAudio={collectionAudio} onPlayInsight={onPlayInsightAudio} onPlayCollocation={onPlayCollocationAudio} onPlayTutor={onPlayTutorAudio} onClose={() => setAudioSheetRecord(null)} />}
      {actionRecord && <div className="word-action-backdrop" role="presentation" onPointerDown={(event) => { if (event.target === event.currentTarget) closeActions(); }}>
        <section className="word-action-sheet" role="dialog" aria-modal="true" aria-labelledby="word-action-title">
          <header><div><strong id="word-action-title" lang="zh-CN">{actionRecord.word}</strong><span>{actionRecord.pinyin}</span></div><button type="button" onClick={closeActions} aria-label="Cerrar acciones">×</button></header>
          <label className="word-tag-editor">Etiquetas<input type="text" value={tagDraft} onChange={(event) => setTagDraft(event.currentTarget.value)} placeholder="Lección 3, trabajo, importante" maxLength={180} /><small>Sepáralas con comas. También podrás buscarlas desde la colección.</small></label>
          <button className="word-action-primary" type="button" disabled={actionBusy} onClick={() => void applyOrganization(actionRecord.collectionStatus)}>Guardar etiquetas</button>
          {actionRecord.classificationGeneratedAt && <div className="word-linguistics-summary">
            <div>{actionRecord.partOfSpeech.map((part) => <span key={part}>{PART_OF_SPEECH_LABELS[part]}</span>)}{actionRecord.semanticTags.map((tag) => <span key={tag}>{tag}</span>)}</div>
            {actionRecord.relatedWords.length > 0 && <p><b>Relacionadas</b> {actionRecord.relatedWords.map((relation) => relation.word).join(' · ')}</p>}
          </div>}
          <div className="word-action-options">
            <button type="button" disabled={actionBusy || actionRecord.collectionStatus !== 'active'} onClick={() => void toggleReview()}><b>{reviewWords.has(actionRecord.word) ? 'Quitar de repaso' : 'Añadir a repaso'}</b><span>{reviewWords.has(actionRecord.word) ? 'Conserva su progreso para poder retomarlo.' : actionRecord.collectionStatus === 'active' ? 'Incluirla voluntariamente en las sesiones SRS.' : 'Restaura primero la palabra a activas.'}</span></button>
            {actionRecord.hasInsight && !actionRecord.classificationGeneratedAt && <button type="button" disabled={actionBusy || !canClassify} onClick={() => void classifyAction()}><b>{actionBusy ? 'Clasificando…' : 'Completar clasificación'}</b><span>{canClassify ? 'Una llamada de IA; conserva el texto y el audio actuales.' : 'Configura primero la API de OpenRouter.'}</span></button>}
            <button type="button" disabled={actionBusy} onClick={() => { onToggleFavorite(actionRecord); setActionRecord({ ...actionRecord, favorite: !actionRecord.favorite }); }}><b>{actionRecord.favorite ? 'Quitar de favoritos' : 'Marcar como favorita'}</b><span>{actionRecord.favorite ? 'La palabra seguirá en la colección.' : 'Destacarla para encontrarla rápidamente.'}</span></button>
            {actionRecord.collectionStatus === 'active' ? <>
              <button type="button" disabled={actionBusy} onClick={() => void applyOrganization('archived')}><b>Archivar</b><span>Ocultarla sin perder datos ni historial.</span></button>
              <button type="button" disabled={actionBusy} onClick={() => void applyOrganization('ignored')}><b>Ignorar</b><span>No volver a registrarla al tocarla.</span></button>
            </> : <button type="button" disabled={actionBusy} onClick={() => void applyOrganization('active')}><b>Restaurar a activas</b><span>Volver a mostrarla y registrar interacciones.</span></button>}
          </div>
          {!confirmDelete ? <button className="word-delete-link" type="button" disabled={actionBusy} onClick={() => setConfirmDelete(true)}>Eliminar definitivamente…</button> : <div className="word-delete-confirm"><p>Se borrarán la explicación, el audio y todo el historial de <strong lang="zh-CN">{actionRecord.word}</strong>.</p><div><button type="button" onClick={() => setConfirmDelete(false)}>Cancelar</button><button className="danger" type="button" disabled={actionBusy} onClick={() => void permanentlyDelete()}>Sí, eliminar</button></div></div>}
          {actionError && <p className="word-action-error" role="alert">{actionError}</p>}
        </section>
      </div>}
      {bulkActionsOpen && selected.length > 0 && <div className="word-action-backdrop" role="presentation" onPointerDown={(event) => { if (event.target === event.currentTarget && !batchActionBusy) setBulkActionsOpen(false); }}>
        <section className="word-action-sheet" role="dialog" aria-modal="true" aria-labelledby="word-bulk-action-title">
          <header><div><strong id="word-bulk-action-title">{selected.length} palabras</strong><span>Acciones grupales</span></div><button type="button" onClick={() => setBulkActionsOpen(false)} aria-label="Cerrar acciones">×</button></header>
          <div className="word-action-options">
            <button type="button" disabled={batchActionBusy} onClick={() => void applyBatch('review')}><b>Añadir a repaso</b><span>Incluir todas las palabras seleccionadas.</span></button>
            <button type="button" disabled={batchActionBusy} onClick={() => void applyBatch('favorite')}><b>Marcar como favoritas</b><span>Destacar todo el grupo.</span></button>
            <button type="button" disabled={batchActionBusy} onClick={() => void applyBatch('unfavorite')}><b>Quitar de favoritas</b><span>Retirar la marca a todo el grupo.</span></button>
            <button type="button" disabled={batchActionBusy} onClick={() => void applyBatch('archive')}><b>Archivar</b><span>Ocultar las palabras sin perder sus datos.</span></button>
            <button type="button" disabled={batchActionBusy} onClick={() => void applyBatch('ignore')}><b>Ignorar</b><span>Dejar de registrarlas al tocarlas.</span></button>
            <button type="button" disabled={batchActionBusy} onClick={() => void applyBatch('reset')}><b>Restablecer</b><span>Devolverlas a activas, sin repaso y sin favoritas.</span></button>
          </div>
          <button className="word-delete-link" type="button" disabled={batchActionBusy} onClick={() => { if (window.confirm(`¿Eliminar ${selected.length} palabras definitivamente?`)) void applyBatch('delete'); }}>Eliminar definitivamente…</button>
        </section>
      </div>}
    </section>
  );
}
