import { useEffect, useMemo, useState } from 'react';
import type { WordInsight, WordRecord } from '../domain/enrichment';
import { firstMeanings } from '../domain/hud';
import { buildReviewQueue, reviewReason, srsCardIsDue, srsCardIsNew, type SrsCardRecord, type SrsRating, type SrsSettings } from '../domain/srs';
import { previewReviewIntervals } from '../services/srs';
import { UiIcon } from './UiIcon';
import { ListeningScreen } from './ListeningScreen';
import { CollocationListeningScreen } from './CollocationListeningScreen';
import { TutorListeningScreen } from './TutorListeningScreen';

interface SrsReviewScreenProps {
  cards: SrsCardRecord[];
  records: WordRecord[];
  settings: SrsSettings;
  loading: boolean;
  playingWord: string | null;
  collocationFavoriteWords: ReadonlySet<string>;
  onBack(): void;
  onSettingsChange(settings: SrsSettings): void;
  onLoadInsight(word: string): Promise<WordInsight | null>;
  onRate(card: SrsCardRecord, rating: SrsRating): Promise<void>;
  onPlay(record: WordRecord): void;
  onLoadAudio(word: string): Promise<Blob | null>;
  onLoadCollocationAudio(key: string): Promise<Blob | null>;
  onCollocationPlayed(key: string): void;
  onLoadTutorAudio(key: string): Promise<Blob | null>;
}

const RATINGS: Array<[SrsRating, string]> = [
  ['again', 'Otra vez'], ['hard', 'Difícil'], ['good', 'Bien'], ['easy', 'Fácil'],
];

export function formatReviewInterval(milliseconds: number): string {
  const minutes = Math.max(1, Math.round(milliseconds / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 36) return `${hours} h`;
  const days = Math.round(hours / 24);
  if (days < 45) return days === 1 ? '1 día' : `${days} días`;
  const months = Math.round(days / 30);
  return months === 1 ? '1 mes' : `${months} meses`;
}

export function SrsReviewScreen({ cards, records, settings, loading, playingWord, collocationFavoriteWords, onBack, onSettingsChange, onLoadInsight, onRate, onPlay, onLoadAudio, onLoadCollocationAudio, onCollocationPlayed, onLoadTutorAudio }: SrsReviewScreenProps) {
  const [mode, setMode] = useState<'cards' | 'listening' | 'collocations' | 'tutor'>('cards');
  const [started, setStarted] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [insight, setInsight] = useState<WordInsight | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reviewed, setReviewed] = useState(0);
  const [clock, setClock] = useState(() => Date.now());
  const now = useMemo(() => new Date(clock), [clock]);
  const queue = useMemo(() => buildReviewQueue(cards, records, settings, now), [cards, now, records, settings]);
  const current = started ? queue[0] : undefined;
  const currentRecord = current ? records.find((record) => record.word === current.word) : undefined;
  const activeCards = cards.filter((card) => card.active);
  const dueCount = activeCards.filter((card) => !srsCardIsNew(card) && srsCardIsDue(card, now)).length;
  const newCount = activeCards.filter(srsCardIsNew).length;
  const tags = useMemo(() => [...new Set(records.filter((record) => cards.some((card) => card.active && card.word === record.word)).flatMap((record) => record.tags))].sort((a, b) => a.localeCompare(b)), [cards, records]);
  const nextSelectedDue = useMemo(() => {
    const recordsByWord = new Map(records.map((record) => [record.word, record]));
    return activeCards.reduce<number | null>((closest, card) => {
      const record = recordsByWord.get(card.word);
      if (!record || record.collectionStatus !== 'active') return closest;
      if (settings.group === 'favorites' && !record.favorite) return closest;
      if (settings.group === 'recent:7d' || settings.group === 'recent:30d') {
        const days = settings.group === 'recent:7d' ? 7 : 30;
        if (Date.parse(record.firstSeenAt) < now.getTime() - days * 86_400_000) return closest;
      }
      if (settings.group.startsWith('tag:') && !record.tags.includes(settings.group.slice(4))) return closest;
      const due = Date.parse(card.card.due);
      return due > now.getTime() && (closest === null || due < closest) ? due : closest;
    }, null);
  }, [activeCards, now, records, settings.group]);

  useEffect(() => {
    setRevealed(false);
    setInsight(null);
    setError('');
    if (!current) return;
    let cancelled = false;
    void onLoadInsight(current.word).then((value) => { if (!cancelled) setInsight(value); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [current?.word, onLoadInsight]);

  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const intervals = useMemo(() => current ? previewReviewIntervals(current, settings, now) : null, [current, now, settings]);

  if (mode === 'listening') return <ListeningScreen records={records} loading={loading} onBack={onBack} onSwitchCards={() => setMode('cards')} onSwitchCollocations={() => setMode('collocations')} onSwitchTutor={() => setMode('tutor')} onLoadAudio={onLoadAudio} />;

  if (mode === 'collocations') return <CollocationListeningScreen favoriteWords={collocationFavoriteWords} onLoadAudio={onLoadCollocationAudio} onPlayed={onCollocationPlayed} onBack={onBack} onSwitchCards={() => setMode('cards')} onSwitchListening={() => setMode('listening')} onSwitchTutor={() => setMode('tutor')} />;

  if (mode === 'tutor') return <TutorListeningScreen onLoadAudio={onLoadTutorAudio} onBack={onBack} onSwitchCards={() => setMode('cards')} onSwitchListening={() => setMode('listening')} onSwitchCollocations={() => setMode('collocations')} />;

  const rate = async (rating: SrsRating) => {
    if (!current || busy) return;
    setBusy(true);
    setError('');
    try { await onRate(current, rating); setReviewed((value) => value + 1); setRevealed(false); setClock(Date.now()); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'No se pudo guardar la revisión.'); }
    finally { setBusy(false); }
  };

  if (!started) return (
    <section className="srs-screen" aria-labelledby="srs-title">
      <header className="srs-header"><button className="icon-button" type="button" onClick={onBack} aria-label="Volver al lector">‹</button><div><p className="eyebrow">MEMORIA</p><h1 id="srs-title">Repaso</h1></div><span className="word-result-count">{queue.length}</span></header>
      <div className="review-mode-switch" role="tablist" aria-label="Modo de repaso"><button className="active" type="button" role="tab" aria-selected="true">Tarjetas</button><button type="button" role="tab" aria-selected="false" onClick={() => setMode('listening')}>Escucha</button><button type="button" role="tab" aria-selected="false" onClick={() => setMode('collocations')}>Compuestos</button><button type="button" role="tab" aria-selected="false" onClick={() => setMode('tutor')}>Tutor</button></div>
      <div className="srs-overview"><div><strong>{dueCount}</strong><span>vencidas</span></div><div><strong>{newCount}</strong><span>nuevas</span></div><div><strong>{activeCards.length}</strong><span>activas</span></div></div>
      <div className="srs-setup compact-filter-bar" aria-label="Opciones de repaso">
        <label className="compact-select" title="Grupo"><UiIcon name="collection"/><select aria-label="Grupo" value={settings.group} onChange={(event) => onSettingsChange({ ...settings, group: event.currentTarget.value as SrsSettings['group'] })}><option value="all">Todas las activas</option><option value="recent:7d">Agregadas · últimos 7 días</option><option value="recent:30d">Agregadas · últimos 30 días</option><option value="favorites">Favoritas</option>{tags.map((tag) => <option value={`tag:${tag}`} key={tag}>Etiqueta · {tag}</option>)}</select></label>
        <label className="compact-select" title="Orden"><UiIcon name="order"/><select aria-label="Orden" value={settings.order} onChange={(event) => onSettingsChange({ ...settings, order: event.currentTarget.value as SrsSettings['order'] })}><option value="due">Vencidas primero</option><option value="recent">Más recientes</option><option value="interest">Mayor interés</option></select></label>
        <label className="compact-select" title="Cantidad"><UiIcon name="quantity"/><select aria-label="Cantidad" value={settings.sessionSize} onChange={(event) => onSettingsChange({ ...settings, sessionSize: Number(event.currentTarget.value) as SrsSettings['sessionSize'] })}><option value="5">5 palabras</option><option value="10">10 palabras</option><option value="20">20 palabras</option></select></label>
      </div>
      <div className="srs-start-card">
        {loading ? <p>Cargando repaso…</p> : activeCards.length === 0 ? <><strong>Todavía no hay palabras en repaso</strong><p>Desde “Mis palabras”, abre ⋮ y elige “Añadir a repaso”.</p></> : queue.length === 0 ? <><strong>No hay tarjetas disponibles en este grupo</strong><p>Las próximas aparecerán cuando llegue su fecha.</p></> : <><strong>{queue.length} tarjetas preparadas</strong><p>Primero intenta recordar; después revela la respuesta y califica con sinceridad.</p><button type="button" onClick={() => setStarted(true)}>Comenzar repaso</button></>}
      </div>
    </section>
  );

  if (!current || !currentRecord) return (
    <section className="srs-screen"><header className="srs-header"><button className="icon-button" type="button" onClick={onBack} aria-label="Volver al lector">‹</button><div><p className="eyebrow">{nextSelectedDue && nextSelectedDue - now.getTime() <= 15 * 60_000 ? 'PAUSA BREVE' : 'SESIÓN COMPLETA'}</p><h1>Repaso</h1></div><span className="word-result-count">✓</span></header><div className="srs-complete">{nextSelectedDue && nextSelectedDue - now.getTime() <= 15 * 60_000 ? <><strong>{formatReviewInterval(nextSelectedDue - now.getTime())}</strong><h2>Hasta la próxima tarjeta</h2><p>La sesión se reanudará automáticamente. Puedes esperar o terminar por ahora.</p></> : <><strong>{reviewed}</strong><h2>Revisiones terminadas</h2><p>El progreso quedó guardado localmente y será incluido en el próximo backup.</p></>}<button type="button" onClick={() => { setStarted(false); setReviewed(0); }}>Volver al resumen</button></div></section>
  );

  return (
    <section className="srs-screen" aria-label="Tarjeta de repaso">
      <header className="srs-session-header"><button className="icon-button" type="button" onClick={() => setStarted(false)} aria-label="Terminar sesión">×</button><span>{reviewReason(current, currentRecord)}</span><small>{reviewed + 1} · {reviewed + queue.length}</small></header>
      <article className={`srs-card${revealed ? ' revealed' : ''}`} onClick={() => { if (!revealed) setRevealed(true); }}>
        <div className="srs-question"><strong lang="zh-CN">{current.word}</strong>{!revealed && currentRecord.hasAudio && <button className="srs-audio" type="button" onClick={(event) => { event.stopPropagation(); onPlay(currentRecord); }} aria-label={playingWord === current.word ? 'Pausar audio' : 'Reproducir audio'}>{playingWord === current.word ? 'Ⅱ' : '▶'}</button>}</div>
        {!revealed ? <button className="srs-reveal" type="button" onClick={(event) => { event.stopPropagation(); setRevealed(true); }}>Mostrar respuesta</button> : <div className="srs-answer" onClick={(event) => event.stopPropagation()}>
          <p className="srs-pinyin">{currentRecord.pinyin || 'Pinyin no disponible'}</p>
          <p className="srs-meaning">{firstMeanings(currentRecord.meaning, 3) || 'Significado no disponible'}</p>
          {currentRecord.hasAudio && <button className="srs-answer-audio" type="button" onClick={() => onPlay(currentRecord)} aria-label={playingWord === current.word ? 'Pausar audio' : 'Reproducir audio'}>{playingWord === current.word ? 'Ⅱ' : '▶'}</button>}
          {insight && <><p className="srs-explanation" lang="zh-CN">{insight.explanationZh}</p><div className="srs-examples">{insight.examples.map((example) => <span lang="zh-CN" key={example.zh}>{example.zh}</span>)}</div></>}
          <div className="srs-ratings">{RATINGS.map(([value, label]) => <button type="button" disabled={busy} key={value} onClick={() => void rate(value)}><strong>{label}</strong><span>{intervals ? formatReviewInterval(intervals[value]) : '—'}</span></button>)}</div>
        </div>}
        {error && <p className="srs-error" role="alert">{error}</p>}
      </article>
    </section>
  );
}
