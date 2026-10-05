import { useMemo, useState, type CSSProperties } from 'react';
import { splitMeanings } from '../domain/hud';
import type { WordInsight } from '../domain/enrichment';
import type { DictionaryEntry } from '../domain/models';
import type { WordTtsPreference } from '../services/tts-fallback';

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
  onWordTtsPreferenceChange(preference: WordTtsPreference): void;
  onClose(): void;
  onOpenSettings(): void;
  onGenerateLexical(): void;
  onGenerate(): void;
  onAudioAction(): void;
  onToggleFavorite(): void;
}

export function WordDetailsModal({ entry, insight, insightStatus, insightError, lexicalStatus, lexicalError, audioStatus, audioError, canGenerate, favorite, fontFamily, wordTtsPreference, wordTtsVoice, onWordTtsPreferenceChange, onClose, onOpenSettings, onGenerateLexical, onGenerate, onAudioAction, onToggleFavorite }: WordDetailsModalProps) {
  const [view, setView] = useState<'dictionary' | 'insight'>('dictionary');
  const [ttsSelectorOpen, setTtsSelectorOpen] = useState(false);
  const meanings = useMemo(() => splitMeanings(entry.meaning, 3), [entry.meaning]);
  const hasLexicalEntry = meanings.length > 0 && Boolean(entry.pinyin.trim());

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
          {view === 'insight'
            ? <button type="button" onClick={() => setView('dictionary')} aria-label="Volver a los significados">‹</button>
            : <button type="button" disabled={!hasLexicalEntry} onClick={() => setView('insight')} aria-label={hasLexicalEntry ? insight ? 'Ver información enriquecida' : 'Preparar información enriquecida' : 'Genera primero la ficha léxica'}>{insight ? 'i' : '+'}</button>}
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
