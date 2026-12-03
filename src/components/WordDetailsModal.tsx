import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { splitMeanings } from '../domain/hud';
import { hasLexicalEntry as hasLexicalEntryValue } from '../domain/dictionary-entry';
import { buildWordMemoryMap } from '../domain/word-memory-map';
import type { CharacterMatch } from '../domain/character-relations';
import { formatReferenceTime } from '../domain/reference-display';
import type { TutorExplanationRecord } from '../domain/tutor';
import type { WordInsight } from '../domain/enrichment';
import type { DictionaryEntry } from '../domain/models';
import type { SentenceReference } from '../domain/word-references';
import type { WordTtsPreference } from '../services/tts-fallback';
import { UiIcon } from './UiIcon';

interface WordDetailsModalProps {
  entry: DictionaryEntry;
  savedWords: ReadonlySet<string>;
  insight: WordInsight | null;
  insightStatus: 'idle' | 'loading' | 'error';
  insightError: string;
  lexicalStatus: 'idle' | 'loading' | 'error';
  lexicalError: string;
  audioStatus: 'idle' | 'loading' | 'playing' | 'error';
  audioError: string;
  canGenerate: boolean;
  favorite: boolean;
  reviewActive: boolean;
  reviewResumable: boolean;
  reviewBlocked: boolean;
  reviewLoading: boolean;
  fontFamily: string;
  wordTtsPreference: WordTtsPreference;
  wordTtsVoice: string;
  references: readonly SentenceReference[];
  referencesStatus: 'idle' | 'loading' | 'error';
  referencesError: string;
  referencesProgress: { done: number; total: number; references: number } | null;
  referencesLimitReached: boolean;
  referencesVisibleCount: number;
  referencesLibraryAvailable: boolean;
  availableSessionIds: ReadonlySet<string>;
  playingReferenceId: string | null;
  referenceAudioStatus: Record<string, 'loading' | 'error'>;
  referenceAudioError: string;
  canGenerateReferenceAudio: boolean;
  wordTrail: readonly string[];
  characterMatches: readonly CharacterMatch[];
  onTrailSelect(index: number): void;
  onOpenRelatedWord(word: string): void;
  tutorRecord: TutorExplanationRecord | null;
  tutorStatus: 'idle' | 'loading' | 'error';
  tutorError: string;
  tutorAudioStatus: 'idle' | 'loading' | 'playing' | 'error';
  tutorAudioError: string;
  tutorSuggestions: string[];
  canGenerateTutor: boolean;
  canSynthesizeTutorAudio: boolean;
  onWordTtsPreferenceChange(preference: WordTtsPreference): void;
  onClose(): void;
  onOpenSettings(): void;
  onGenerateLexical(): void;
  onGenerate(): void;
  onAudioAction(): void;
  onToggleFavorite(): void;
  onSetReview(active: boolean): Promise<void>;
  onRequestReferences(force?: boolean): void;
  onContinueReferences(): void;
  onShowMoreReferences(): void;
  onPlayReference(reference: SentenceReference): void;
  onOpenReferenceInReader(reference: SentenceReference): void;
  onGenerateReferenceAudio(reference: SentenceReference): void;
  onGenerateTutor(comparisonWords: string[], question: string): void;
  onTutorAudioAction(): void;
  onTutorImportAudio(file: File): void;
  onTutorToggleFavorite(): void;
}

function parseComparisonWords(value: string): string[] {
  return [...new Set(value.split(/[,，、;；\s]+/).map((word) => word.trim()).filter(Boolean))];
}

interface MemoryChip {
  word: string;
  saved: boolean;
}

interface MemoryGroup {
  kind: 'alternative' | 'collocation';
  chips: MemoryChip[];
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function highlightMemoryUnits(text: string, groups: readonly MemoryGroup[]): ReactNode {
  const classes = new Map<string, string>();
  for (const group of groups) {
    for (const chip of group.chips) {
      const word = chip.word.trim();
      if (!word) continue;
      classes.set(word, group.kind === 'collocation' ? 'word-memory-mark is-collocation' : 'word-memory-mark');
    }
  }
  const targets = [...classes.keys()].sort((left, right) => right.length - left.length);
  if (!targets.length) return text;
  const pattern = new RegExp(`(${targets.map(escapeRegExp).join('|')})`, 'g');
  return text.split(pattern).map((part, index) => {
    const className = classes.get(part);
    return className
      ? <mark className={className} key={`${part}-${index}`}>{part}</mark>
      : <span key={`${part}-${index}`}>{part}</span>;
  });
}

function highlightCharacters(word: string, shared: readonly string[]): ReactNode {
  const sharedSet = new Set(shared);
  return [...word].map((character, index) => sharedSet.has(character)
    ? <mark className="word-memory-char" key={`${character}-${index}`}>{character}</mark>
    : <span key={`${character}-${index}`}>{character}</span>);
}

function highlightReferenceText(text: string, word: string): ReactNode {
  const target = word.trim();
  if (!target) return text;
  const parts = text.split(target);
  return parts.map((part, index) => (
    <span key={`${part}-${index}`}>
      {part}
      {index < parts.length - 1 && <mark>{target}</mark>}
    </span>
  ));
}

function referenceSource(reference: SentenceReference, availableSessionIds: ReadonlySet<string>) {
  return reference.sources.find((source) => availableSessionIds.has(source.sessionId)) ?? reference.sources[0];
}

async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return; }
  const area = document.createElement('textarea');
  area.value = text;
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.append(area);
  area.select();
  document.execCommand('copy');
  area.remove();
}

export function WordDetailsModal({ entry, savedWords, insight, insightStatus, insightError, lexicalStatus, lexicalError, audioStatus, audioError, canGenerate, favorite, reviewActive, reviewResumable, reviewBlocked, reviewLoading, fontFamily, wordTtsPreference, wordTtsVoice, references, referencesStatus, referencesError, referencesProgress, referencesLimitReached, referencesVisibleCount, referencesLibraryAvailable, availableSessionIds, playingReferenceId, referenceAudioStatus, referenceAudioError, canGenerateReferenceAudio, wordTrail, characterMatches, onTrailSelect, onOpenRelatedWord, tutorRecord, tutorStatus, tutorError, tutorAudioStatus, tutorAudioError, tutorSuggestions, canGenerateTutor, canSynthesizeTutorAudio, onWordTtsPreferenceChange, onClose, onOpenSettings, onGenerateLexical, onGenerate, onAudioAction, onToggleFavorite, onSetReview, onRequestReferences, onContinueReferences, onShowMoreReferences, onPlayReference, onOpenReferenceInReader, onGenerateReferenceAudio, onGenerateTutor, onTutorAudioAction, onTutorImportAudio, onTutorToggleFavorite }: WordDetailsModalProps) {
  const [view, setView] = useState<'dictionary' | 'insight' | 'references' | 'tutor'>('dictionary');
  const [ttsSelectorOpen, setTtsSelectorOpen] = useState(false);
  const [tutorComparison, setTutorComparison] = useState('');
  const [tutorQuestion, setTutorQuestion] = useState('');
  const [tutorCopyStatus, setTutorCopyStatus] = useState('');
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewNotice, setReviewNotice] = useState<{ message: string; undoTo: boolean } | null>(null);
  const [reviewError, setReviewError] = useState('');
  const reviewTimerRef = useRef<number | null>(null);
  const clearReviewTimer = () => {
    if (reviewTimerRef.current !== null) {
      window.clearTimeout(reviewTimerRef.current);
      reviewTimerRef.current = null;
    }
  };
  useLayoutEffect(() => {
    // La palabra cambió: nunca heredar Oraciones/Tutor/insight de la anterior.
    setView('dictionary');
    setTtsSelectorOpen(false);
    clearReviewTimer();
    setReviewBusy(false);
    setReviewNotice(null);
    setReviewError('');
  }, [entry.hanzi]);
  useEffect(() => clearReviewTimer, []);
  const tutorFileRef = useRef<HTMLInputElement>(null);
  const meanings = useMemo(() => splitMeanings(entry.meaning, 3), [entry.meaning]);
  const hasLexicalEntry = hasLexicalEntryValue(entry);
  const suggestions = useMemo(() => [...new Set(tutorSuggestions)].filter((word) => word && word !== entry.hanzi).slice(0, 6), [entry.hanzi, tutorSuggestions]);
  const visibleReferences = references.slice(0, referencesVisibleCount);
  const trailStart = Math.max(0, wordTrail.length - 3);
  const isMeaningView = view === 'dictionary' || view === 'insight';
  const memoryGroupList = useMemo<MemoryGroup[]>(() => {
    if (!isMeaningView || !insight) return [];
    const map = buildWordMemoryMap({
      word: entry.hanzi,
      explanationZh: insight.explanationZh,
      alternativesZh: insight.alternativesZh,
      preferredAlternativeZh: insight.usage.preferredAlternativeZh,
    });
    const groups: MemoryGroup[] = [];
    if (map.alternatives.length) {
      groups.push({
        kind: 'alternative',
        chips: map.alternatives.map((word) => ({ word, saved: savedWords.has(word) })),
      });
    }
    if (map.collocations.length) {
      groups.push({
        kind: 'collocation',
        chips: map.collocations.map((word) => ({ word, saved: savedWords.has(word) })),
      });
    }
    return groups;
  }, [entry.hanzi, insight, isMeaningView, savedWords]);
  const memoryAlternatives = memoryGroupList.find((group) => group.kind === 'alternative')?.chips ?? [];
  const memoryCollocations = memoryGroupList.find((group) => group.kind === 'collocation')?.chips ?? [];
  const memoryWords = new Set([...memoryAlternatives, ...memoryCollocations].map((chip) => chip.word));
  const memoryCharacters = isMeaningView ? characterMatches.filter((match) => !memoryWords.has(match.word)).slice(0, 3) : [];
  const memoryChipCount = memoryAlternatives.length + memoryCollocations.length + memoryCharacters.length;
  // Una alternativa sola ya merece el panel; dos píldoras cualesquiera también.
  const showMemoryPanel = memoryAlternatives.length > 0 || memoryChipCount >= 2;

  const toggleView = (target: typeof view) => setView((current) => current === target ? 'dictionary' : target);
  const appendComparison = (word: string) => setTutorComparison((current) => parseComparisonWords(`${current},${word}`).join(', '));
  const handleTutorGenerate = () => onGenerateTutor(parseComparisonWords(tutorComparison), tutorQuestion.trim());
  const copyTutor = async () => {
    if (!tutorRecord) return;
    try { await copyText([tutorRecord.explanationZh, tutorRecord.huamianZh].filter(Boolean).join('\n\n')); setTutorCopyStatus('Texto copiado.'); }
    catch { setTutorCopyStatus('No se pudo copiar.'); }
  };

  const reviewTitle = reviewBlocked
    ? 'Restaura la palabra en Mis palabras para añadirla a repaso'
    : reviewBusy || reviewLoading
      ? 'Actualizando repaso…'
      : reviewActive
        ? 'Quitar de repaso · conserva el progreso'
        : reviewResumable
          ? 'Reanudar repaso'
          : 'Añadir a repaso';

  const showReviewNotice = (message: string, undoTo: boolean) => {
    clearReviewTimer();
    setReviewNotice({ message, undoTo });
    reviewTimerRef.current = window.setTimeout(() => {
      setReviewNotice(null);
      reviewTimerRef.current = null;
    }, 6_000);
  };

  const changeReview = async (active: boolean) => {
    if (reviewBusy) return;
    setReviewBusy(true);
    setReviewError('');
    try {
      await onSetReview(active);
      showReviewNotice(
        active
          ? reviewResumable
            ? 'Repaso reanudado · la tarjeta conserva su avance.'
            : 'Añadida · primera revisión disponible.'
          : 'Quitada de repaso · el progreso se conserva.',
        !active,
      );
    } catch {
      setReviewError('No se pudo actualizar el repaso. Inténtalo de nuevo.');
    } finally {
      setReviewBusy(false);
    }
  };

  return (
    <div
      className="word-modal-backdrop"
      onClick={onClose}
      role="presentation"
      style={{ '--reader-font-family': fontFamily } as CSSProperties}
    >
      <section
        className="word-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="word-modal-hanzi"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="word-modal-actions">
          {view !== 'dictionary'
            ? <button type="button" onClick={() => setView('dictionary')} aria-label="Volver a los significados">‹</button>
            : <button
                type="button"
                disabled={!hasLexicalEntry && !insight}
                onClick={() => setView('insight')}
                aria-label={insight ? 'Ver la explicación guardada' : hasLexicalEntry ? 'Preparar la explicación china' : 'Genera primero la ficha léxica'}
              >{insight ? 'i' : '+'}</button>}
          <button
            className={view === 'references' ? 'word-references-button active' : 'word-references-button'}
            type="button"
            aria-pressed={view === 'references'}
            onClick={() => {
              const next = view === 'references' ? 'dictionary' : 'references';
              setView(next);
              if (next === 'references') onRequestReferences(false);
            }}
            aria-label="Oraciones de contexto"
          >
            <UiIcon name="references" />
          </button>
          <button
            className={view === 'tutor' ? 'word-tutor-button active' : 'word-tutor-button'}
            type="button"
            aria-pressed={view === 'tutor'}
            onClick={() => toggleView('tutor')}
            aria-label="Tutor de IA"
          >
            <UiIcon name="tutor" />
          </button>
          <button
            type="button"
            disabled={!insight || audioStatus === 'loading'}
            onClick={onAudioAction}
            aria-label={audioStatus === 'playing' ? 'Pausar explicación' : insight?.audio ? 'Reproducir explicación' : 'Generar explicación de audio'}
          >
            {audioStatus === 'loading' ? '…' : audioStatus === 'playing' ? 'Ⅱ' : audioStatus === 'error' ? '!' : insight?.audio ? '▶' : '♪'}
          </button>
          <button
            className={`word-review${reviewActive ? ' active' : reviewResumable ? ' resumable' : ''}`}
            type="button"
            disabled={reviewBlocked || reviewBusy || reviewLoading}
            aria-pressed={reviewActive}
            aria-label={reviewTitle}
            title={reviewTitle}
            onClick={() => void changeReview(!reviewActive)}
          >
            <UiIcon name="review" />
          </button>
          <button className={favorite ? 'word-favorite active' : 'word-favorite'} type="button" onClick={onToggleFavorite} aria-label={favorite ? 'Quitar de favoritos' : 'Marcar como favorita'}>{favorite ? '★' : '☆'}</button>
        </div>
        <button className="word-modal-close" type="button" onClick={onClose} aria-label="Cerrar detalle de palabra" autoFocus>×</button>
        <div className="word-modal-heading">
          {wordTrail.length > 1 && (
            <nav className="word-modal-trail" aria-label="Palabras consultadas">
              {trailStart > 0 && <span className="word-modal-trail-sep" aria-hidden="true">… ›</span>}
              {wordTrail.slice(trailStart).map((word, offset) => {
                const index = trailStart + offset;
                const current = index === wordTrail.length - 1;
                return (
                  <Fragment key={`${word}-${index}`}>
                    {offset > 0 && <span className="word-modal-trail-sep" aria-hidden="true">›</span>}
                    {current
                      ? <span className="word-modal-trail-current" lang="zh-CN" aria-current="page">{word}</span>
                      : <button type="button" lang="zh-CN" onClick={() => onTrailSelect(index)}>{word}</button>}
                  </Fragment>
                );
              })}
            </nav>
          )}
          <strong id="word-modal-hanzi">{entry.hanzi}</strong>
          <span>{entry.pinyin || '—'}</span>
        </div>
        <div className="word-modal-divider" />
        <div className={`word-modal-content is-${view}`}>
          {view === 'dictionary' ? (
            hasLexicalEntry ? (
              <div className="word-modal-meanings" aria-label="Significados">
                {meanings.map((meaning, index) => <p key={`${meaning}-${index}`}>{meaning}</p>)}
              </div>
            ) : lexicalStatus === 'loading' ? (
              <div className="word-lexical-loading" aria-label="Generando ficha léxica" aria-busy="true"><span /><span /><span /></div>
            ) : (
              <div className="word-lexical-empty">
                <p>{lexicalStatus === 'error' ? lexicalError : canGenerate ? 'Esta palabra todavía no tiene una ficha léxica.' : 'Configura OpenRouter para crear la ficha léxica.'}</p>
                <button type="button" onClick={canGenerate ? onGenerateLexical : onOpenSettings}>{lexicalStatus === 'error' ? 'Reintentar' : canGenerate ? 'Generar ficha' : 'Abrir IA y voz'}</button>
              </div>
            )
          ) : view === 'references' ? (
            referencesStatus === 'loading' && references.length === 0 ? (
              <div className="word-references-loading" aria-label="Buscando oraciones" aria-busy="true">
                <p>{referencesProgress ? `Buscando en ${referencesProgress.done} de ${referencesProgress.total} sesiones…` : 'Buscando oraciones…'}</p>
                <div className="word-references-skeleton"><span /><span /><span /></div>
              </div>
            ) : references.length === 0 ? (
              <div className="word-references-empty">
                <p>{referencesStatus === 'error' ? referencesError : referencesLibraryAvailable ? 'Esta palabra todavía no tiene oraciones guardadas.' : 'No hay sesiones cargadas. Abre una biblioteca para buscar oraciones.'}</p>
                {referencesLibraryAvailable && <button type="button" onClick={() => onRequestReferences(true)} disabled={referencesStatus === 'loading'}>{referencesStatus === 'error' ? 'Reintentar' : 'Buscar en la biblioteca'}</button>}
              </div>
            ) : (
              <div className="word-references" aria-label="Oraciones de contexto">
                <div className="word-references-head">
                  <span>{references.length} {references.length === 1 ? 'oración' : 'oraciones'}</span>
                  <button type="button" onClick={() => onRequestReferences(true)} disabled={referencesStatus === 'loading'}>{referencesStatus === 'loading' ? 'Buscando…' : 'Actualizar'}</button>
                </div>
                {referencesStatus === 'loading' && <p className="word-references-progress" role="status">{referencesProgress ? `Buscando en ${referencesProgress.done} de ${referencesProgress.total} sesiones…` : 'Buscando más oraciones…'}</p>}
                {referencesStatus === 'error' && <p className="word-references-error" role="alert">{referencesError}</p>}
                {referenceAudioError && <p className="word-references-error" role="alert">{referenceAudioError}</p>}
                {referencesLimitReached && <p className="word-references-note">Se alcanzó el aviso de seguridad. <button className="word-references-continue" type="button" onClick={onContinueReferences} disabled={referencesStatus === 'loading'}>Continuar buscando</button></p>}
                {visibleReferences.map((reference) => {
                  const source = referenceSource(reference, availableSessionIds);
                  const available = reference.sources.some((item) => availableSessionIds.has(item.sessionId));
                  const occurrences = reference.occurrences[entry.hanzi] ?? 0;
                  const playing = playingReferenceId === reference.id;
                  const tts = reference.audio.kind === 'tts';
                  const audioBusy = referenceAudioStatus[reference.id] === 'loading';
                  const canPlay = tts || available;
                  return (
                    <article className={playing ? 'word-reference playing' : 'word-reference'} key={reference.id}>
                      <button
                        className={playing ? 'word-reference-play active' : 'word-reference-play'}
                        type="button"
                        disabled={!canPlay}
                        onClick={() => onPlayReference(reference)}
                        aria-label={canPlay ? playing ? 'Detener la oración' : 'Reproducir la oración' : 'Sesión no disponible'}
                      >
                        {canPlay ? `${playing ? 'Ⅱ' : '▶'} ${tts ? 'Voz IA' : formatReferenceTime(source?.start ?? 0)}` : 'Sin audio'}
                      </button>
                      <div className="word-reference-main">
                        <p className="word-reference-text" lang="zh-CN">{highlightReferenceText(reference.text, entry.hanzi)}</p>
                        {reference.translation && <p className="word-reference-translation">{reference.translation}</p>}
                        <div className="word-reference-footer">
                          <p className="word-reference-meta">
                            {source?.sessionName ?? 'Sesión desconocida'}
                            {reference.sources.length > 1 ? ` · ${reference.sources.length} sesiones` : ''}
                            {occurrences > 1 ? ` · ×${occurrences}` : ''}
                            {tts ? ' · Voz IA' : ''}
                            {!available ? ' · Sesión no disponible' : ''}
                          </p>
                          <div className="word-reference-actions">
                            {available && <button className="word-reference-open" type="button" onClick={() => onOpenReferenceInReader(reference)}>Ir al lector ↗</button>}
                            <button
                              className="word-reference-tts"
                              type="button"
                              disabled={audioBusy}
                              onClick={() => canGenerateReferenceAudio ? onGenerateReferenceAudio(reference) : onOpenSettings()}
                            >
                              {audioBusy ? 'Generando…' : !canGenerateReferenceAudio ? 'Configurar voz' : tts ? 'Regenerar TTS' : '♪ TTS'}
                            </button>
                          </div>
                        </div>
                      </div>
                    </article>
                  );
                })}
                {references.length > visibleReferences.length && <button className="word-references-more" type="button" onClick={onShowMoreReferences}>Ver más</button>}
              </div>
            )
          ) : view === 'tutor' ? (
            <div className="word-tutor" aria-label="Tutor de IA">
              <p className="word-tutor-intro">Contrasta “{entry.hanzi}” con otras palabras y el tutor te lo explicará con imágenes mentales para recuperarlo al hablar.</p>
              <label className="word-tutor-field">Palabras para comparar
                <input type="text" value={tutorComparison} onChange={(event) => setTutorComparison(event.currentTarget.value)} placeholder="Ej.: 展示, 表现" spellCheck={false} />
              </label>
              {suggestions.length > 0 && <div className="word-tutor-chips" aria-label="Sugerencias">{suggestions.map((word) => <button type="button" key={word} lang="zh-CN" onClick={() => appendComparison(word)}>{word}</button>)}</div>}
              <label className="word-tutor-field">Pregunta o frase (opcional)
                <textarea value={tutorQuestion} onChange={(event) => setTutorQuestion(event.currentTarget.value)} rows={2} placeholder="Opcional: una duda o una frase donde quieras usarla" />
              </label>
              {tutorStatus === 'loading' ? (
                <div className="word-insight-skeleton" aria-label="El tutor está preparando la explicación" aria-busy="true"><span /><span /><span /><div><i /><i /></div></div>
              ) : tutorRecord ? (
                <div className="word-tutor-result">
                  <p className="word-tutor-explanation" lang="zh-CN">{tutorRecord.explanationZh}</p>
                  <p className="word-tutor-huamian" lang="zh-CN">画面 · {tutorRecord.huamianZh}</p>
                  {tutorRecord.distinctionsEs && <p className="word-tutor-distinctions">{tutorRecord.distinctionsEs}</p>}
                </div>
              ) : tutorStatus === 'error' ? (
                <p className="word-tutor-error" role="alert">{tutorError}</p>
              ) : null}
              {tutorAudioError && <p className="word-tutor-error" role="alert">{tutorAudioError}</p>}
              <div className="word-tutor-actions">
                {canGenerateTutor ? <button type="button" disabled={tutorStatus === 'loading'} onClick={handleTutorGenerate}>{tutorRecord ? 'Regenerar' : 'Generar explicación'}</button> : <button type="button" onClick={onOpenSettings}>Abrir IA y voz</button>}
                {tutorRecord && <>
                  <button type="button" disabled={tutorAudioStatus === 'loading' || !canSynthesizeTutorAudio} onClick={onTutorAudioAction}>{tutorAudioStatus === 'loading' ? '…' : tutorAudioStatus === 'playing' ? 'Ⅱ Pausar' : tutorRecord.hasAudio ? '▶ Audio' : '♪ Generar audio'}</button>
                  <button type="button" onClick={() => tutorFileRef.current?.click()}>Subir audio</button>
                  <button type="button" onClick={() => void copyTutor()}>Copiar texto</button>
                  <button type="button" className={tutorRecord.favorite ? 'active' : ''} onClick={onTutorToggleFavorite} aria-label={tutorRecord.favorite ? 'Quitar de favoritos' : 'Marcar como favorita'}>{tutorRecord.favorite ? '★' : '☆'}</button>
                  <input ref={tutorFileRef} className="hidden-input" type="file" accept="audio/*,.mp3,.m4a,.wav" onChange={(event) => { const file = event.currentTarget.files?.[0]; if (file) onTutorImportAudio(file); event.currentTarget.value = ''; }} />
                </>}
              </div>
              {!canSynthesizeTutorAudio && tutorRecord && <p className="word-tutor-note">Configura una voz (ElevenLabs o Azure) o sube tu propio audio.</p>}
              {tutorCopyStatus && <p className="word-tutor-status" role="status">{tutorCopyStatus}</p>}
            </div>
          ) : insightStatus === 'loading' ? (
            <div className="word-insight-skeleton" aria-label="Generando explicación china" aria-busy="true">
              <span /><span /><span />
              <div><i /><i /></div>
            </div>
          ) : insight ? (
            <div className="word-insight" aria-label="Información enriquecida">
              <p className="word-insight-summary" lang="zh-CN">{showMemoryPanel ? highlightMemoryUnits(insight.explanationZh, memoryGroupList) : insight.explanationZh}</p>
              <div className="word-insight-examples">
                {insight.examples.map((example, index) => <p key={`${example.zh}-${index}`}><strong lang="zh-CN">{example.zh}</strong></p>)}
              </div>
              {!insight.audio ? <button className="word-tts-choice" type="button" onClick={() => setTtsSelectorOpen(true)}>Voz de palabra · {wordTtsVoice}</button> : <span className="word-tts-saved">{insight.audio.provider === 'azure-speech' ? 'Azure' : 'ElevenLabs'} · {insight.audio.voice}</span>}
              {audioStatus === 'error' && <p className="word-insight-audio-error" role="alert">{audioError}</p>}
              {!hasLexicalEntry && (
                <button
                  className="word-insight-complete"
                  type="button"
                  disabled={lexicalStatus === 'loading'}
                  onClick={canGenerate ? onGenerateLexical : onOpenSettings}
                >
                  {lexicalStatus === 'loading' ? 'Generando ficha…' : canGenerate ? 'Completar ficha léxica' : 'Abrir IA y voz'}
                </button>
              )}
            </div>
          ) : (
            <div className="word-insight-empty">
              <p>{insightStatus === 'error' ? insightError : !canGenerate ? 'Configura OpenRouter para generar la explicación china.' : !hasLexicalEntry ? 'Primero genera la ficha léxica: la explicación necesita pinyin y significado.' : 'La explicación china todavía no fue generada.'}</p>
              <button
                type="button"
                disabled={!hasLexicalEntry && lexicalStatus === 'loading'}
                onClick={!canGenerate ? onOpenSettings : hasLexicalEntry ? onGenerate : onGenerateLexical}
              >
                {!hasLexicalEntry && lexicalStatus === 'loading' ? 'Generando ficha…' : !canGenerate ? 'Abrir IA y voz' : insightStatus === 'error' && hasLexicalEntry ? 'Reintentar' : hasLexicalEntry ? 'Generar explicación' : 'Generar ficha léxica'}
              </button>
            </div>
          )}
        </div>
        {showMemoryPanel && (
          <>
            <div className="word-modal-divider word-modal-memory-divider" />
            <div className="word-memory-map" aria-label="Formas de decirlo y palabras con el mismo carácter">
              <div className="word-memory-chips">
                {memoryAlternatives.map((chip) => (
                  <button
                    key={chip.word}
                    className={chip.saved ? 'word-memory-chip is-saved is-link' : 'word-memory-chip is-link'}
                    type="button"
                    lang="zh-CN"
                    onClick={() => onOpenRelatedWord(chip.word)}
                    aria-label={`Abrir la tarjeta de ${chip.word}`}
                  >
                    {chip.word}
                    <small aria-hidden="true">{chip.saved ? '✓' : '+'}</small>
                  </button>
                ))}
                {memoryCollocations.length > 0 && (
                  <span className="word-memory-chunks" aria-label={`Colocaciones con ${entry.hanzi}`}>
                    {memoryCollocations.map((chip, index) => (
                      <Fragment key={chip.word}>
                        {index > 0 && <span className="word-memory-chunk-sep" aria-hidden="true">·</span>}
                        <span className="word-memory-chunk" lang="zh-CN">{chip.word}</span>
                      </Fragment>
                    ))}
                  </span>
                )}
                {memoryCharacters.length > 0 && (
                  <span className="word-memory-char-group">
                    <span className="word-memory-char-label" aria-hidden="true">字</span>
                    {memoryCharacters.map((match) => (
                      <button
                        key={match.word}
                        className="word-memory-chip is-character is-link"
                        type="button"
                        lang="zh-CN"
                        title={`Comparte ${match.shared.join('')} con ${entry.hanzi}`}
                        onClick={() => onOpenRelatedWord(match.word)}
                        aria-label={`Abrir la tarjeta de ${match.word}; comparte ${match.shared.join('')} con ${entry.hanzi}`}
                      >
                        <span className="word-memory-text">{highlightCharacters(match.word, match.shared)}</span>
                      </button>
                    ))}
                  </span>
                )}
              </div>
            </div>
          </>
        )}
        {ttsSelectorOpen && <div className="word-tts-sheet" role="dialog" aria-modal="true" aria-label="Voz para audio de palabra">
          <div><strong>Audio de palabra</strong><button type="button" onClick={() => setTtsSelectorOpen(false)} aria-label="Cerrar">×</button></div>
          {([['auto', 'Automático', 'ElevenLabs con respaldo en Azure'], ['azure-speech', 'Azure', 'Usar únicamente la voz Azure configurada'], ['elevenlabs', 'ElevenLabs', 'Usar únicamente la voz ElevenLabs configurada']] as const).map(([value, label, detail]) => <button className={wordTtsPreference === value ? 'active' : ''} type="button" key={value} onClick={() => { onWordTtsPreferenceChange(value); setTtsSelectorOpen(false); }}><b>{label}</b><span>{detail}</span></button>)}
        </div>}
      </section>
      {reviewNotice && (
        <div
          className="word-review-toast"
          role="status"
          onClick={(event) => event.stopPropagation()}
        >
          <span>{reviewNotice.message}</span>
          <button type="button" onClick={() => void changeReview(reviewNotice.undoTo)}>Deshacer</button>
        </div>
      )}
      {reviewError && (
        <div className="word-review-toast is-error" role="alert" onClick={(event) => event.stopPropagation()}>
          <span>{reviewError}</span>
        </div>
      )}
    </div>
  );
}
