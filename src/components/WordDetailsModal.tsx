import { useMemo, useRef, useState, type CSSProperties } from 'react';
import { splitMeanings } from '../domain/hud';
import { COLLOCATION_CATEGORY_LABELS, type CollocationItem, type CollocationSet } from '../domain/collocation';
import type { TutorExplanationRecord } from '../domain/tutor';
import type { WordInsight } from '../domain/enrichment';
import type { DictionaryEntry } from '../domain/models';
import type { WordTtsPreference } from '../services/tts-fallback';
import { UiIcon } from './UiIcon';

interface WordDetailsModalProps {
  entry: DictionaryEntry;
  insight: WordInsight | null;
  insightStatus: 'idle' | 'loading' | 'error';
  insightError: string;
  lexicalStatus: 'idle' | 'loading' | 'error';
  lexicalError: string;
  audioStatus: 'idle' | 'loading' | 'playing' | 'error';
  audioError: string;
  canGenerate: boolean;
  favorite: boolean;
  fontFamily: string;
  wordTtsPreference: WordTtsPreference;
  wordTtsVoice: string;
  collocationSet: CollocationSet | null;
  collocationStatus: 'idle' | 'loading' | 'error';
  collocationError: string;
  collocationAudioReady: ReadonlySet<string>;
  collocationAudioStatus: Record<string, 'loading' | 'error'>;
  playingCollocationKey: string | null;
  canGenerateCollocations: boolean;
  canSynthesizeCollocationAudio: boolean;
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
  onGenerateCollocations(): void;
  onCollocationAudio(item: CollocationItem): void;
  onGenerateTutor(comparisonWords: string[], question: string): void;
  onTutorAudioAction(): void;
  onTutorImportAudio(file: File): void;
  onTutorToggleFavorite(): void;
}

function parseComparisonWords(value: string): string[] {
  return [...new Set(value.split(/[,，、;；\s]+/).map((word) => word.trim()).filter(Boolean))];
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

export function WordDetailsModal({ entry, insight, insightStatus, insightError, lexicalStatus, lexicalError, audioStatus, audioError, canGenerate, favorite, fontFamily, wordTtsPreference, wordTtsVoice, collocationSet, collocationStatus, collocationError, collocationAudioReady, collocationAudioStatus, playingCollocationKey, canGenerateCollocations, canSynthesizeCollocationAudio, tutorRecord, tutorStatus, tutorError, tutorAudioStatus, tutorAudioError, tutorSuggestions, canGenerateTutor, canSynthesizeTutorAudio, onWordTtsPreferenceChange, onClose, onOpenSettings, onGenerateLexical, onGenerate, onAudioAction, onToggleFavorite, onGenerateCollocations, onCollocationAudio, onGenerateTutor, onTutorAudioAction, onTutorImportAudio, onTutorToggleFavorite }: WordDetailsModalProps) {
  const [view, setView] = useState<'dictionary' | 'insight' | 'collocations' | 'tutor'>('dictionary');
  const [ttsSelectorOpen, setTtsSelectorOpen] = useState(false);
  const [tutorComparison, setTutorComparison] = useState('');
  const [tutorQuestion, setTutorQuestion] = useState('');
  const [tutorCopyStatus, setTutorCopyStatus] = useState('');
  const tutorFileRef = useRef<HTMLInputElement>(null);
  const meanings = useMemo(() => splitMeanings(entry.meaning, 3), [entry.meaning]);
  const hasLexicalEntry = meanings.length > 0 && Boolean(entry.pinyin.trim());
  const suggestions = useMemo(() => [...new Set(tutorSuggestions)].filter((word) => word && word !== entry.hanzi).slice(0, 6), [entry.hanzi, tutorSuggestions]);

  const toggleView = (target: typeof view) => setView((current) => current === target ? 'dictionary' : target);
  const appendComparison = (word: string) => setTutorComparison((current) => parseComparisonWords(`${current},${word}`).join(', '));
  const handleTutorGenerate = () => onGenerateTutor(parseComparisonWords(tutorComparison), tutorQuestion.trim());
  const copyTutor = async () => {
    if (!tutorRecord) return;
    try { await copyText([tutorRecord.explanationZh, tutorRecord.huamianZh].filter(Boolean).join('\n\n')); setTutorCopyStatus('Texto copiado.'); }
    catch { setTutorCopyStatus('No se pudo copiar.'); }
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
            : <button type="button" disabled={!hasLexicalEntry} onClick={() => setView('insight')} aria-label={hasLexicalEntry ? insight ? 'Ver información enriquecida' : 'Preparar información enriquecida' : 'Genera primero la ficha léxica'}>{insight ? 'i' : '+'}</button>}
          <button
            className={view === 'collocations' ? 'word-collocations-button active' : 'word-collocations-button'}
            type="button"
            aria-pressed={view === 'collocations'}
            onClick={() => toggleView('collocations')}
            aria-label="Combinaciones léxicas"
          >
            <UiIcon name="collocations" />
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
          <button className={favorite ? 'word-favorite active' : 'word-favorite'} type="button" onClick={onToggleFavorite} aria-label={favorite ? 'Quitar de favoritos' : 'Marcar como favorita'}>{favorite ? '★' : '☆'}</button>
        </div>
        <button className="word-modal-close" type="button" onClick={onClose} aria-label="Cerrar detalle de palabra" autoFocus>×</button>
        <div className="word-modal-heading">
          <strong id="word-modal-hanzi">{entry.hanzi}</strong>
          <span>{entry.pinyin || '—'}</span>
        </div>
        <div className="word-modal-divider" />
        <div className={`word-modal-content is-${view}`}>
          {view === 'dictionary' ? (
            hasLexicalEntry ? (
              <div className="word-modal-meanings" style={{ '--meaning-count': meanings.length } as CSSProperties} aria-label="Significados">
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
          ) : view === 'collocations' ? (
            collocationStatus === 'loading' ? (
              <div className="word-insight-skeleton" aria-label="Generando combinaciones" aria-busy="true"><span /><span /><span /><div><i /><i /></div></div>
            ) : collocationSet ? (
              <div className="word-collocations" aria-label="Combinaciones léxicas">
                <div className="word-collocations-head">
                  <span>搭配 · combinaciones</span>
                  <button type="button" onClick={onGenerateCollocations} disabled={!canGenerateCollocations}>Regenerar</button>
                </div>
                {collocationSet.items.map((item) => {
                  const status = collocationAudioStatus[item.id];
                  const playing = playingCollocationKey === item.id;
                  const ready = collocationAudioReady.has(item.id);
                  return (
                    <article className="word-collocation" key={item.id}>
                      <div className="word-collocation-main">
                        <strong lang="zh-CN">{item.text}</strong>
                        <span className="word-collocation-pinyin">{item.pinyin}</span>
                        <p className="word-collocation-meaning">{item.translation}</p>
                      </div>
                      <div className="word-collocation-side">
                        <em>{COLLOCATION_CATEGORY_LABELS[item.category]}</em>
                        <button
                          type="button"
                          className={playing ? 'word-collocation-audio active' : 'word-collocation-audio'}
                          disabled={status === 'loading'}
                          onClick={() => onCollocationAudio(item)}
                          aria-label={playing ? 'Pausar audio de la combinación' : ready ? 'Reproducir audio de la combinación' : 'Generar audio de la combinación'}
                        >
                          {status === 'loading' ? '…' : status === 'error' ? '!' : playing ? 'Ⅱ' : ready ? '▶' : '♪'}
                        </button>
                      </div>
                    </article>
                  );
                })}
                {!canSynthesizeCollocationAudio && <p className="word-collocation-note">Configura Azure Speech para generar los audios.</p>}
              </div>
            ) : (
              <div className="word-collocation-empty">
                <p>{collocationStatus === 'error' ? collocationError : canGenerateCollocations ? 'Esta palabra todavía no tiene combinaciones.' : 'Configura OpenRouter para generar combinaciones.'}</p>
                <button type="button" onClick={canGenerateCollocations ? onGenerateCollocations : onOpenSettings}>{collocationStatus === 'error' ? 'Reintentar' : canGenerateCollocations ? 'Generar combinaciones' : 'Abrir IA y voz'}</button>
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
              <p className="word-insight-summary" lang="zh-CN">{insight.explanationZh}</p>
              <div className="word-insight-examples">
                {insight.examples.map((example, index) => <p key={`${example.zh}-${index}`}><strong lang="zh-CN">{example.zh}</strong></p>)}
              </div>
              {!insight.audio ? <button className="word-tts-choice" type="button" onClick={() => setTtsSelectorOpen(true)}>Voz de palabra · {wordTtsVoice}</button> : <span className="word-tts-saved">{insight.audio.provider === 'azure-speech' ? 'Azure' : 'ElevenLabs'} · {insight.audio.voice}</span>}
              {audioStatus === 'error' && <p className="word-insight-audio-error" role="alert">{audioError}</p>}
            </div>
          ) : (
            <div className="word-insight-empty">
              <p>{insightStatus === 'error' ? insightError : canGenerate ? 'La explicación china todavía no fue generada.' : 'Configura OpenRouter para generar la explicación china.'}</p>
              <button type="button" onClick={canGenerate ? onGenerate : onOpenSettings}>{insightStatus === 'error' ? 'Reintentar' : canGenerate ? 'Generar explicación' : 'Abrir IA y voz'}</button>
            </div>
          )}
        </div>
        {ttsSelectorOpen && <div className="word-tts-sheet" role="dialog" aria-modal="true" aria-label="Voz para audio de palabra">
          <div><strong>Audio de palabra</strong><button type="button" onClick={() => setTtsSelectorOpen(false)} aria-label="Cerrar">×</button></div>
          {([['auto', 'Automático', 'ElevenLabs con respaldo en Azure'], ['azure-speech', 'Azure', 'Usar únicamente la voz Azure configurada'], ['elevenlabs', 'ElevenLabs', 'Usar únicamente la voz ElevenLabs configurada']] as const).map(([value, label, detail]) => <button className={wordTtsPreference === value ? 'active' : ''} type="button" key={value} onClick={() => { onWordTtsPreferenceChange(value); setTtsSelectorOpen(false); }}><b>{label}</b><span>{detail}</span></button>)}
        </div>}
      </section>
    </div>
  );
}