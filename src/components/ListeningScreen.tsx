import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PART_OF_SPEECH_LABELS, type WordPartOfSpeech, type WordRecord } from '../domain/enrichment';
import { firstMeanings } from '../domain/hud';
import { buildAdaptiveListeningPlan, buildExposureSummaries, buildListeningQueue, coverageRatio, listeningAvailableAt, LISTENING_POLICY_VERSION, mergeCoverageRanges, type ListeningExposureEvent, type ListeningQueueItem, type ListeningSessionRecord, type ListeningSessionStatus, type ListeningSettings } from '../domain/listening';
import { appendListeningExposureEvent, finishListeningSession, finishSessionPreviewListeningSession, loadCurrentListeningSession, loadListeningExposureEvents, loadListeningHistory, loadListeningSettings, loadSessionPreviewListeningSession, saveCurrentListeningSession, saveListeningSettings, saveSessionPreviewListeningSession } from '../services/listening';
import { clearListeningMediaSession, configureListeningMediaSession } from '../services/media-session';
import { UiIcon } from './UiIcon';

interface ListeningScreenProps {
  records: WordRecord[];
  loading: boolean;
  onBack(): void;
  onSwitchCards(): void;
  onSwitchCollocations?(): void;
  onSwitchTutor?(): void;
  onLoadAudio(word: string): Promise<Blob | null>;
  sessionContext?: {
    id: string;
    name: string;
    records: WordRecord[];
    onContinue(): void;
  };
}

const PERIODS: Array<[ListeningSettings['period'], string]> = [['7d', '7 días'], ['30d', '30 días'], ['90d', '3 meses'], ['all', 'Todo']];

function formatClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  return `${Math.floor(safe / 60).toString().padStart(2, '0')}:${(safe % 60).toString().padStart(2, '0')}`;
}

function formatAvailability(timestamp: number): string {
  const minutes = Math.max(1, Math.ceil((timestamp - Date.now()) / 60_000));
  if (minutes < 60) return `en ${minutes} min`;
  const hours = Math.ceil(minutes / 60);
  if (hours < 48) return `en ${hours} h`;
  return new Date(timestamp).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

export function ListeningScreen({ records, loading, onBack, onSwitchCards, onSwitchCollocations, onSwitchTutor, onLoadAudio, sessionContext }: ListeningScreenProps) {
  const isSessionPreview = Boolean(sessionContext);
  const [settings, setSettings] = useState(loadListeningSettings);
  const [session, setSession] = useState<ListeningSessionRecord | null>(() => sessionContext ? loadSessionPreviewListeningSession(sessionContext.id) : loadCurrentListeningSession());
  const [finished, setFinished] = useState<ListeningSessionRecord | null>(null);
  const [playing, setPlaying] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState('');
  const [exposureEvents, setExposureEvents] = useState<ListeningExposureEvent[]>(loadListeningExposureEvents);
  const [history, setHistory] = useState(loadListeningHistory);
  const [trackTime, setTrackTime] = useState(() => session?.currentTime ?? 0);
  const audioRef = useRef<HTMLAudioElement>(null);
  const audioUrlRef = useRef<string | null>(null);
  const requestRef = useRef(0);
  const seekingRef = useRef(false);
  const sessionRef = useRef(session);
  const preloadRef = useRef(new Map<string, Blob>());
  const preloadPendingRef = useRef(new Map<string, Promise<Blob | null>>());
  const lastSavedSecondRef = useRef(-1);
  const trackRef = useRef<{ word: string; sessionId: string; startedAt: string; lastTime: number; listenedMs: number; coveredRanges: Array<[number, number]> } | null>(null);
  const recordsByWord = useMemo(() => new Map(records.map((record) => [record.word, record])), [records]);
  const queueSeed = `${new Date().toISOString().slice(0, 10)}:${history.length}`;
  const adaptivePlan = useMemo(() => settings.order === 'adaptive'
    ? buildAdaptiveListeningPlan(records, settings, queueSeed, new Date(), exposureEvents, history)
    : [], [exposureEvents, history, queueSeed, records, settings]);
  const restingPlan = useMemo(() => settings.order === 'adaptive' && adaptivePlan.length === 0
    ? buildAdaptiveListeningPlan(records, settings, `${queueSeed}:override`, new Date(), exposureEvents, history, true)
    : [], [adaptivePlan.length, exposureEvents, history, queueSeed, records, settings]);
  const queue = useMemo(() => sessionContext
    ? sessionContext.records
    : settings.order === 'adaptive'
      ? adaptivePlan.map((item) => item.record)
      : buildListeningQueue(records, settings, queueSeed, new Date(), exposureEvents, history), [adaptivePlan, exposureEvents, history, queueSeed, records, sessionContext, settings]);
  const restingQueue = useMemo(() => restingPlan.map((item) => item.record), [restingPlan]);
  const nextAvailableAt = useMemo(() => {
    if (!restingPlan.length) return 0;
    const summaries = buildExposureSummaries(exposureEvents);
    const dates = restingPlan.map((item) => listeningAvailableAt(summaries.get(item.record.word))).filter((date) => date > Date.now());
    return dates.length ? Math.min(...dates) : 0;
  }, [exposureEvents, restingPlan]);
  const currentRecord = session ? recordsByWord.get(session.words[session.currentIndex]) : undefined;
  const tags = useMemo(() => [...new Set(records.filter((record) => record.hasAudio).flatMap((record) => record.tags))].sort((a, b) => a.localeCompare(b)), [records]);
  const parts = useMemo(() => [...new Set(records.filter((record) => record.hasAudio).flatMap((record) => record.partOfSpeech))], [records]);
  const listenedToday = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    return history.filter((item) => item.startedAt.startsWith(today)).reduce((total, item) => total + item.playedWords.length, 0);
  }, [history]);

  useEffect(() => { sessionRef.current = session; }, [session]);

  const preloadWords = useCallback((words: readonly string[]) => {
    for (const word of words) {
      if (!word || preloadRef.current.has(word) || preloadPendingRef.current.has(word)) continue;
      const pending = onLoadAudio(word).then((blob) => {
        if (!blob) return null;
        if (preloadRef.current.size >= 8) preloadRef.current.delete(preloadRef.current.keys().next().value as string);
        preloadRef.current.set(word, blob);
        return blob;
      }).catch(() => null).finally(() => preloadPendingRef.current.delete(word));
      preloadPendingRef.current.set(word, pending);
    }
  }, [onLoadAudio]);

  useEffect(() => {
    if (!session) preloadWords((queue.length ? queue : restingQueue).slice(0, 3).map((record) => record.word));
  }, [preloadWords, queue, restingQueue, session]);

  const updateSettings = (next: ListeningSettings) => {
    setSettings(next);
    saveListeningSettings(next);
  };

  const saveActiveSession = useCallback((next: ListeningSessionRecord | null) => {
    if (isSessionPreview) saveSessionPreviewListeningSession(next);
    else saveCurrentListeningSession(next);
  }, [isSessionPreview]);

  const persist = useCallback((transform: (current: ListeningSessionRecord) => ListeningSessionRecord) => {
    setSession((current) => {
      if (!current) return current;
      const next = transform(current);
      sessionRef.current = next;
      saveActiveSession(next);
      return next;
    });
  }, [saveActiveSession]);

  const finalizeTrack = useCallback((cause: ListeningExposureEvent['cause']) => {
    const track = trackRef.current;
    const audio = audioRef.current;
    if (!track || !audio) return;
    const durationMs = Number.isFinite(audio.duration) ? Math.max(0, audio.duration * 1_000) : 0;
    const ranges = mergeCoverageRanges(track.coveredRanges);
    const completionRatio = coverageRatio(ranges, durationMs);
    const event: ListeningExposureEvent = {
      version: 1,
      id: crypto.randomUUID(),
      word: track.word,
      sessionId: track.sessionId,
      sourceSessionId: sessionContext?.id,
      startedAt: track.startedAt,
      endedAt: new Date().toISOString(),
      listenedMs: Math.round(track.listenedMs),
      durationMs: Math.round(durationMs),
      completionRatio,
      cause,
      recommendationReason: sessionRef.current?.recommendationReasons?.[track.word],
      coveredRanges: ranges,
    };
    appendListeningExposureEvent(event);
    trackRef.current = null;
  }, [sessionContext?.id]);

  const endSession = useCallback((status: Exclude<ListeningSessionStatus, 'active' | 'paused'>) => {
    requestRef.current += 1;
    const audio = audioRef.current;
    const current = sessionRef.current;
    const currentTime = audio?.currentTime ?? current?.currentTime ?? 0;
    finalizeTrack(status === 'completed' ? 'completed' : 'session-stop');
    audio?.pause();
    if (audio) { audio.removeAttribute('src'); audio.load(); }
    if (audioUrlRef.current) { URL.revokeObjectURL(audioUrlRef.current); audioUrlRef.current = null; }
    if (!current) return;
    const now = new Date().toISOString();
    const completed = { ...current, currentTime, updatedAt: now, endedAt: now, status };
    if (isSessionPreview) finishSessionPreviewListeningSession(completed);
    else finishListeningSession(completed);
    setHistory(loadListeningHistory());
    setExposureEvents(loadListeningExposureEvents());
    sessionRef.current = null;
    setSession(null);
    setFinished(completed);
    setPlaying(false);
    setPreparing(false);
    clearListeningMediaSession();
  }, [finalizeTrack, isSessionPreview]);

  const playIndexRef = useRef<(target: ListeningSessionRecord, index: number, offset?: number) => Promise<void>>(async () => undefined);

  const playIndex = useCallback(async (target: ListeningSessionRecord, requestedIndex: number, offset = 0): Promise<void> => {
    const requestedWord = target.words[requestedIndex];
    if (trackRef.current && requestedWord) finalizeTrack(trackRef.current.word === requestedWord ? 'interruption' : 'manual-skip');
    if (!requestedWord) {
      finalizeTrack('manual-skip');
      endSession('completed');
      return;
    }
    const request = ++requestRef.current;
    setPreparing(true);
    setError('');
    for (let index = requestedIndex; index < target.words.length; index += 1) {
      const word = target.words[index];
      try {
        const cached = preloadRef.current.get(word);
        const blob = cached ?? await (preloadPendingRef.current.get(word) ?? onLoadAudio(word));
        preloadRef.current.delete(word);
        if (request !== requestRef.current) return;
        if (!blob) continue;
        const audio = audioRef.current;
        if (!audio) return;
        if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
        audioUrlRef.current = URL.createObjectURL(blob);
        audio.src = audioUrlRef.current;
        audio.load();
        if (offset > 0) audio.addEventListener('loadedmetadata', () => { audio.currentTime = Math.min(offset, Number.isFinite(audio.duration) ? Math.max(0, audio.duration - 0.1) : offset); }, { once: true });
        const now = new Date().toISOString();
        const next = { ...target, currentIndex: index, currentTime: offset, updatedAt: now, status: 'active' as const };
        sessionRef.current = next;
        setSession(next);
        saveActiveSession(next);
        setTrackTime(offset);
        trackRef.current = { word, sessionId: target.id, startedAt: now, lastTime: offset, listenedMs: 0, coveredRanges: [] };
        const record = recordsByWord.get(word);
        configureListeningMediaSession({
          title: word,
          pinyin: record?.pinyin ?? '',
          meaning: firstMeanings(record?.meaning ?? '', 2),
          audio,
          onNext: () => { const active = sessionRef.current; if (active) void playIndexRef.current(active, active.currentIndex + 1); },
          onPrevious: () => { const active = sessionRef.current; if (active) void playIndexRef.current(active, Math.max(0, active.currentIndex - 1)); },
        });
        preloadWords(next.words.slice(index + 1, index + 4));
        await audio.play();
        if (request === requestRef.current) { setPlaying(true); setPreparing(false); }
        return;
      } catch (reason) {
        if (request !== requestRef.current) return;
        if (reason instanceof DOMException && reason.name === 'NotAllowedError') {
          setPreparing(false);
          setPlaying(false);
          setError('Android pausó la reproducción automática. Pulsa Play para continuar.');
          persist((item) => ({ ...item, status: 'paused', updatedAt: new Date().toISOString() }));
          return;
        }
        console.warn(`[Mo Reader] No se pudo reproducir el audio de ${word}.`, reason);
      }
    }
    if (request === requestRef.current) endSession('completed');
  }, [endSession, finalizeTrack, onLoadAudio, preloadWords, recordsByWord, saveActiveSession]);

  useEffect(() => { playIndexRef.current = playIndex; }, [playIndex]);

  useEffect(() => () => {
    requestRef.current += 1;
    const current = sessionRef.current;
    const audio = audioRef.current;
    finalizeTrack('interruption');
    if (current) saveActiveSession({ ...current, currentTime: audio?.currentTime ?? current.currentTime, updatedAt: new Date().toISOString(), status: 'paused' });
    audio?.pause();
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    clearListeningMediaSession();
  }, [finalizeTrack, saveActiveSession]);

  const begin = (selectedQueue = queue, selectedPlan: ListeningQueueItem[] = adaptivePlan) => {
    if (!selectedQueue.length) return;
    const now = new Date();
    const created: ListeningSessionRecord = {
      version: 1,
      id: crypto.randomUUID(),
      words: selectedQueue.map((record) => record.word),
      currentIndex: 0,
      currentTime: 0,
      playedWords: [],
      settings,
      startedAt: now.toISOString(),
      updatedAt: now.toISOString(),
      timerEndsAt: settings.timerMinutes ? new Date(now.getTime() + settings.timerMinutes * 60_000).toISOString() : undefined,
      status: 'active',
      queueSeed,
      policyVersion: settings.order === 'adaptive' ? LISTENING_POLICY_VERSION : undefined,
      recommendationReasons: settings.order === 'adaptive' ? Object.fromEntries(selectedPlan.map((item) => [item.record.word, item.reason])) : undefined,
      sourceSessionId: sessionContext?.id,
      sourceSessionName: sessionContext?.name,
    };
    setFinished(null);
    sessionRef.current = created;
    setSession(created);
    saveActiveSession(created);
    void playIndex(created, 0);
  };

  const continueToReading = () => {
    if (!sessionContext) return;
    const current = sessionRef.current;
    const audio = audioRef.current;
    finalizeTrack('interruption');
    audio?.pause();
    if (current) saveActiveSession({ ...current, currentTime: audio?.currentTime ?? current.currentTime, updatedAt: new Date().toISOString(), status: 'paused' });
    clearListeningMediaSession();
    sessionContext.onContinue();
  };

  const resume = () => {
    const current = sessionRef.current;
    if (!current) return;
    void playIndex(current, current.currentIndex, current.currentTime);
  };

  const togglePlayback = () => {
    const audio = audioRef.current;
    const current = sessionRef.current;
    if (!audio || !current) return;
    if (audio.paused) {
      if (!audio.src) void playIndex(current, current.currentIndex, current.currentTime);
      else void audio.play().then(() => { setPlaying(true); persist((item) => ({ ...item, status: 'active', updatedAt: new Date().toISOString() })); }).catch(() => setError('Android no permitió reanudar el audio.'));
    } else {
      audio.pause();
      setPlaying(false);
      persist((item) => ({ ...item, currentTime: audio.currentTime, status: 'paused', updatedAt: new Date().toISOString() }));
    }
  };

  const onEnded = () => {
    const current = sessionRef.current;
    if (!current) return;
    finalizeTrack('completed');
    const word = current.words[current.currentIndex];
    const playedWords = current.playedWords.includes(word) ? current.playedWords : [...current.playedWords, word];
    const next = { ...current, playedWords, currentTime: 0, updatedAt: new Date().toISOString() };
    sessionRef.current = next;
    saveCurrentListeningSession(next);
    if (next.timerEndsAt && Date.now() >= Date.parse(next.timerEndsAt)) endSession('timer');
    else if (next.currentIndex + 1 >= next.words.length) endSession('completed');
    else void playIndex(next, next.currentIndex + 1);
  };

  const onTimeUpdate = () => {
    const audio = audioRef.current;
    const current = sessionRef.current;
    if (!audio || !current) return;
    const track = trackRef.current;
    if (track && Number.isFinite(audio.currentTime)) {
      const delta = audio.currentTime - track.lastTime;
      if (!seekingRef.current && delta >= 0) track.listenedMs += delta * 1_000;
      if (!seekingRef.current && delta > 0) track.coveredRanges = mergeCoverageRanges([...track.coveredRanges, [track.lastTime, audio.currentTime]]);
      track.lastTime = audio.currentTime;
    }
    setTrackTime(audio.currentTime);
    const second = Math.floor(audio.currentTime);
    if (second % 5 === 0 && second !== lastSavedSecondRef.current) {
      lastSavedSecondRef.current = second;
      persist((item) => ({ ...item, currentTime: audio.currentTime, updatedAt: new Date().toISOString() }));
    }
  };

  const onAudioError = () => {
    const current = sessionRef.current;
    if (!current || preparing) return;
    finalizeTrack('decode-error');
    setError(`No se pudo reproducir ${current.words[current.currentIndex]}; continuamos con el siguiente audio.`);
    void playIndex(current, current.currentIndex + 1);
  };

  if (session && currentRecord) return (
    <section className="srs-screen listening-screen" aria-label="Escucha continua">
      <audio ref={audioRef} preload="auto" onEnded={onEnded} onTimeUpdate={onTimeUpdate} onSeeking={() => { seekingRef.current = true; }} onSeeked={(event) => { seekingRef.current = false; if (trackRef.current) trackRef.current.lastTime = event.currentTarget.currentTime; }} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onError={onAudioError} />
      <header className="srs-session-header"><button className="icon-button" type="button" onClick={() => endSession('stopped')} aria-label="Terminar escucha">×</button><span>{isSessionPreview ? 'ANTES DE LEER' : 'ESCUCHA'}</span><small>{session.currentIndex + 1} · {session.words.length}</small></header>
      <article className="listening-player">
        <div className="listening-glow" />
        <p className="eyebrow">AHORA SUENA</p>
        <strong className="listening-word" lang="zh-CN">{currentRecord.word}</strong>
        <span className="listening-pinyin">{currentRecord.pinyin || '—'}</span>
        <p className="listening-meaning">{firstMeanings(currentRecord.meaning, 3)}</p>
        <div className="listening-progress"><span>{session.currentIndex + 1} de {session.words.length}</span><span>{formatClock(trackTime)}</span></div>
        <div className="listening-bar"><i style={{ width: `${Math.max(2, (session.currentIndex / Math.max(1, session.words.length)) * 100)}%` }} /></div>
        <div className="listening-controls">
          <button type="button" disabled={session.currentIndex === 0 || preparing} onClick={() => void playIndex(session, Math.max(0, session.currentIndex - 1))} aria-label="Audio anterior">‹</button>
          <button className="listening-play" type="button" disabled={preparing} onClick={togglePlayback} aria-label={playing ? 'Pausar escucha' : 'Reanudar escucha'}>{preparing ? '…' : playing ? 'Ⅱ' : '▶'}</button>
          <button type="button" disabled={preparing} onClick={() => void playIndex(session, session.currentIndex + 1)} aria-label="Audio siguiente">›</button>
        </div>
        <small className="listening-note">{session.timerEndsAt ? `Temporizador · ${session.settings.timerMinutes} min` : 'Hasta terminar la cola'} · continúa con la pantalla apagada</small>
        {sessionContext && <button className="listening-continue" type="button" onClick={continueToReading}>Ir a la lectura</button>}
        {error && <p className="listening-error" role="alert">{error}</p>}
      </article>
    </section>
  );

  return (
    <section className={`srs-screen listening-screen${sessionContext ? ' session-preview-screen' : ''}`} aria-labelledby="listening-title">
      <audio ref={audioRef} preload="auto" onEnded={onEnded} onTimeUpdate={onTimeUpdate} onSeeking={() => { seekingRef.current = true; }} onSeeked={(event) => { seekingRef.current = false; if (trackRef.current) trackRef.current.lastTime = event.currentTarget.currentTime; }} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} />
      <header className="srs-header"><button className="icon-button" type="button" onClick={onBack} aria-label={sessionContext ? 'Volver a la biblioteca' : 'Volver al lector'}>‹</button><div><p className="eyebrow">{sessionContext ? 'ANTES DE LEER' : 'MEMORIA'}</p><h1 id="listening-title">{sessionContext?.name ?? 'Repaso'}</h1></div><span className="word-result-count">{queue.length}</span></header>
      {!sessionContext && <div className="review-mode-switch" role="tablist" aria-label="Modo de repaso"><button type="button" role="tab" aria-selected="false" onClick={onSwitchCards}>Tarjetas</button><button className="active" type="button" role="tab" aria-selected="true">Escucha</button>{onSwitchCollocations && <button type="button" role="tab" aria-selected="false" onClick={onSwitchCollocations}>Compuestos</button>}{onSwitchTutor && <button type="button" role="tab" aria-selected="false" onClick={onSwitchTutor}>Tutor</button>}</div>}
      <div className="srs-overview listening-overview"><div><strong>{sessionContext ? queue.length : records.filter((record) => record.hasAudio).length}</strong><span>{sessionContext ? 'de la sesión' : 'con audio'}</span></div><div><strong>{queue.filter((record) => record.favorite).length}</strong><span>favoritas</span></div><div><strong>{listenedToday}</strong><span>hoy</span></div></div>
      {sessionContext && <div className="session-listening-words" aria-label="Palabras guardadas de esta sesión">{queue.map((record) => <span lang="zh-CN" key={record.word}>{record.word}</span>)}</div>}
      {!sessionContext && <div className="listening-setup">
        <div className="period-chips" aria-label="Período">{PERIODS.map(([value, label]) => <button className={settings.period === value ? 'active' : ''} type="button" key={value} onClick={() => updateSettings({ ...settings, period: value })}>{label}</button>)}</div>
        <div className="compact-filter-bar" aria-label="Opciones de escucha">
          <label className="compact-select" title="Grupo"><UiIcon name="collection"/><select aria-label="Grupo" value={settings.group} onChange={(event) => updateSettings({ ...settings, group: event.currentTarget.value as ListeningSettings['group'] })}><option value="all">Todas con audio</option><option value="favorites">Favoritas</option><option value="archived">Archivadas</option>{tags.map((tag) => <option value={`tag:${tag}`} key={`tag:${tag}`}>Etiqueta · {tag}</option>)}{parts.map((part) => <option value={`pos:${part}`} key={`pos:${part}`}>{PART_OF_SPEECH_LABELS[part as WordPartOfSpeech]}</option>)}</select></label>
          <label className="compact-select" title="Orden"><UiIcon name="order"/><select aria-label="Orden" value={settings.order} onChange={(event) => { const order = event.currentTarget.value as ListeningSettings['order']; updateSettings({ ...settings, order, direction: order === 'least-played' || order === 'pinyin' ? 'asc' : 'desc' }); }}><option value="adaptive">Adaptativo</option><option value="recent">Recientes</option><option value="interest">Interés</option><option value="least-played">Menos escuchadas</option><option value="pinyin">Pinyin</option><option value="random">Aleatorio diario</option></select></label>
          <label className="compact-select" title="Cantidad"><UiIcon name="quantity"/><select aria-label="Cantidad" value={settings.sessionSize} onChange={(event) => updateSettings({ ...settings, sessionSize: Number(event.currentTarget.value) as ListeningSettings['sessionSize'] })}><option value="10">10 palabras</option><option value="20">20 palabras</option><option value="35">35 palabras</option><option value="0">Todas</option></select></label>
          <button className="sort-direction" type="button" onClick={() => updateSettings({ ...settings, direction: settings.direction === 'desc' ? 'asc' : 'desc' })} aria-label={settings.direction === 'desc' ? 'Cambiar a orden ascendente' : 'Cambiar a orden descendente'}>{settings.direction === 'desc' ? '↓' : '↑'}</button>
        </div>
        <label className="listening-timer">Temporizador<select value={settings.timerMinutes} onChange={(event) => updateSettings({ ...settings, timerMinutes: Number(event.currentTarget.value) as ListeningSettings['timerMinutes'] })}><option value="10">10 minutos</option><option value="20">20 minutos</option><option value="30">30 minutos</option><option value="45">45 minutos</option><option value="0">Hasta terminar</option></select></label>
      </div>}
      <div className="srs-start-card listening-start-card">
        {loading ? <p>Cargando audios…</p> : session ? <><strong>{session.words.length - session.currentIndex} audios pendientes</strong><p>La escucha quedó guardada en {session.words[session.currentIndex]}.</p><button type="button" onClick={resume}>Reanudar escucha</button>{sessionContext && <button className="listening-secondary" type="button" onClick={continueToReading}>Ir a la lectura</button>}<button className="listening-secondary" type="button" onClick={() => endSession('stopped')}>Descartar sesión</button></> : finished ? <><strong>{finished.playedWords.length} palabras escuchadas</strong><p>{finished.status === 'timer' ? 'El temporizador finalizó la sesión con suavidad.' : 'La sesión terminó y su historial quedó guardado.'}</p>{sessionContext ? <button type="button" onClick={continueToReading}>Comenzar lectura</button> : <button type="button" onClick={() => setFinished(null)}>Preparar otra escucha</button>}</> : queue.length === 0 && restingQueue.length > 0 ? <><strong>{restingQueue.length} audios en descanso</strong><p>{nextAvailableAt ? `La próxima palabra vuelve ${formatAvailability(nextAvailableAt)}.` : 'El calendario adaptativo los reservó para más adelante.'}</p><button type="button" onClick={() => begin(restingQueue, restingPlan)}>Escuchar de todos modos</button></> : queue.length === 0 ? <><strong>No hay audios en esta selección</strong><p>{sessionContext ? 'Esta sesión no contiene palabras activas de Mis palabras con audio.' : 'Cambia el período o el grupo. Solo se incluyen audios ya generados.'}</p>{sessionContext && <button type="button" onClick={continueToReading}>Ir a la lectura</button>}</> : <><strong>{queue.length} audios preparados</strong><p>{sessionContext ? 'Palabras de esta sesión que ya guardaste en Mis palabras.' : 'Reproducción continua y tranquila, sin preguntas ni llamadas a servicios externos.'}</p><button type="button" onClick={() => begin()}>Comenzar escucha</button>{sessionContext && <button className="listening-secondary" type="button" onClick={continueToReading}>Ir a la lectura</button>}</>}
      </div>
    </section>
  );
}
