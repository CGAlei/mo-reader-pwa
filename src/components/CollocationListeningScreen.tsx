import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildCollocationCycle, type CollocationItem } from '../domain/collocation';
import { loadAllCollocationSets, loadCollocationAudioKeys } from '../services/collocations-storage';
import { loadCollocationListeningSession, loadCollocationListeningSettings, saveCollocationListeningSession, saveCollocationListeningSettings, type CollocationListeningOrder, type CollocationListeningSession, type CollocationListeningSettings } from '../services/collocation-listening';
import { clearListeningMediaSession, configureListeningMediaSession } from '../services/media-session';
import { UiIcon } from './UiIcon';

interface CollocationPlayable {
  item: CollocationItem;
  word: string;
  generatedAt: string;
}

interface CollocationListeningScreenProps {
  favoriteWords: ReadonlySet<string>;
  onLoadAudio(key: string): Promise<Blob | null>;
  onPlayed(key: string): void;
  onBack(): void;
  onSwitchCards(): void;
  onSwitchListening(): void;
  onSwitchTutor?(): void;
}

function formatClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  return `${Math.floor(safe / 60).toString().padStart(2, '0')}:${(safe % 60).toString().padStart(2, '0')}`;
}

export function CollocationListeningScreen({ favoriteWords, onLoadAudio, onPlayed, onBack, onSwitchCards, onSwitchListening, onSwitchTutor }: CollocationListeningScreenProps) {
  const [settings, setSettings] = useState<CollocationListeningSettings>(loadCollocationListeningSettings);
  const [playables, setPlayables] = useState<CollocationPlayable[]>([]);
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<CollocationListeningSession | null>(loadCollocationListeningSession);
  const [finished, setFinished] = useState<CollocationListeningSession | null>(null);
  const [playing, setPlaying] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState('');
  const [trackTime, setTrackTime] = useState(0);
  const audioRef = useRef<HTMLAudioElement>(null);
  const audioUrlRef = useRef<string | null>(null);
  const requestRef = useRef(0);
  const sessionRef = useRef(session);
  const seekRef = useRef(false);

  useEffect(() => { sessionRef.current = session; }, [session]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoading(true);
      try {
        const [sets, audioKeys] = await Promise.all([loadAllCollocationSets(), loadCollocationAudioKeys()]);
        if (cancelled) return;
        const available: CollocationPlayable[] = [];
        for (const set of sets) {
          for (const item of set.items) {
            if (audioKeys.has(item.id)) available.push({ item, word: set.word, generatedAt: set.generatedAt });
          }
        }
        setPlayables(available);
      } catch (reason) {
        if (!cancelled) setError(reason instanceof Error ? reason.message : 'No se pudieron cargar las combinaciones.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const byKey = useMemo(() => new Map(playables.map((entry) => [entry.item.id, entry])), [playables]);

  const eligible = useMemo(() => {
    const filtered = settings.order === 'favorites' ? playables.filter((entry) => favoriteWords.has(entry.word)) : playables;
    if (settings.order === 'recent') return [...filtered].sort((left, right) => right.generatedAt.localeCompare(left.generatedAt));
    return filtered;
  }, [favoriteWords, playables, settings.order]);

  const seededKeys = useMemo(() => {
    const keys = eligible.map((entry) => entry.item.id);
    const ordered = settings.order === 'random' ? buildCollocationCycle(keys) : keys;
    return settings.sessionSize > 0 ? ordered.slice(0, settings.sessionSize) : ordered;
  }, [eligible, settings.order, settings.sessionSize]);

  const current = session ? byKey.get(session.keys[session.currentIndex]) : undefined;

  const updateSettings = (next: CollocationListeningSettings) => {
    setSettings(next);
    saveCollocationListeningSettings(next);
  };

  const persist = useCallback((transform: (current: CollocationListeningSession) => CollocationListeningSession) => {
    setSession((value) => {
      if (!value) return value;
      const next = transform(value);
      sessionRef.current = next;
      saveCollocationListeningSession(next);
      return next;
    });
  }, []);

  const endSession = useCallback((status: 'completed' | 'stopped' | 'timer') => {
    requestRef.current += 1;
    const audio = audioRef.current;
    audio?.pause();
    if (audio) { audio.removeAttribute('src'); audio.load(); }
    if (audioUrlRef.current) { URL.revokeObjectURL(audioUrlRef.current); audioUrlRef.current = null; }
    const value = sessionRef.current;
    if (!value) return;
    const now = new Date().toISOString();
    const completed = { ...value, currentTime: 0, updatedAt: now, endedAt: now, status } as CollocationListeningSession;
    saveCollocationListeningSession(null);
    sessionRef.current = null;
    setSession(null);
    setFinished(completed);
    setPlaying(false);
    setPreparing(false);
    clearListeningMediaSession();
  }, []);

  const playIndexRef = useRef<(target: CollocationListeningSession, index: number) => Promise<void>>(async () => undefined);

  const playIndex = useCallback(async (target: CollocationListeningSession, requestedIndex: number, offset = 0): Promise<void> => {
    const key = target.keys[requestedIndex];
    if (!key) { endSession('completed'); return; }
    const entry = byKey.get(key);
    if (!entry) {
      // La combinación pudo perder su audio: saltamos al siguiente.
      if (requestedIndex + 1 >= target.keys.length) { endSession('completed'); return; }
      void playIndexRef.current(target, requestedIndex + 1);
      return;
    }
    const request = ++requestRef.current;
    setPreparing(true);
    setError('');
    try {
      const blob = await onLoadAudio(key);
      if (request !== requestRef.current) return;
      if (!blob) {
        if (requestedIndex + 1 >= target.keys.length) { endSession('completed'); return; }
        void playIndexRef.current(target, requestedIndex + 1);
        return;
      }
      const audio = audioRef.current;
      if (!audio) return;
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = URL.createObjectURL(blob);
      audio.src = audioUrlRef.current;
      audio.load();
      if (offset > 0) audio.addEventListener('loadedmetadata', () => { audio.currentTime = Math.min(offset, Number.isFinite(audio.duration) ? Math.max(0, audio.duration - 0.1) : offset); }, { once: true });
      const now = new Date().toISOString();
      const next = { ...target, currentIndex: requestedIndex, currentTime: offset, updatedAt: now, status: 'active' as const };
      sessionRef.current = next;
      setSession(next);
      saveCollocationListeningSession(next);
      setTrackTime(offset);
      configureListeningMediaSession({
        title: entry.item.text,
        pinyin: entry.item.pinyin,
        meaning: entry.item.translation,
        audio,
        onNext: () => { const active = sessionRef.current; if (active) void playIndexRef.current(active, active.currentIndex + 1); },
        onPrevious: () => { const active = sessionRef.current; if (active) void playIndexRef.current(active, Math.max(0, active.currentIndex - 1)); },
      });
      await audio.play();
      onPlayed(key);
      if (request === requestRef.current) { setPlaying(true); setPreparing(false); }
    } catch (reason) {
      if (request !== requestRef.current) return;
      setPreparing(false);
      setPlaying(false);
      if (reason instanceof DOMException && reason.name === 'NotAllowedError') {
        setError('Android pausó la reproducción automática. Pulsa Play para continuar.');
        persist((value) => ({ ...value, status: 'paused', updatedAt: new Date().toISOString() }));
        return;
      }
      setError('No se pudo reproducir una combinación; continuamos con la siguiente.');
      if (requestedIndex + 1 < target.keys.length) void playIndexRef.current(target, requestedIndex + 1);
      else endSession('completed');
    }
  }, [byKey, endSession, onLoadAudio, onPlayed, persist]);

  useEffect(() => { playIndexRef.current = playIndex; }, [playIndex]);

  useEffect(() => () => {
    requestRef.current += 1;
    const current = sessionRef.current;
    const audio = audioRef.current;
    if (current) saveCollocationListeningSession({ ...current, currentTime: audio?.currentTime ?? current.currentTime, updatedAt: new Date().toISOString(), status: 'paused' });
    audio?.pause();
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    clearListeningMediaSession();
  }, []);

  const begin = () => {
    if (!seededKeys.length) return;
    const now = new Date();
    const created: CollocationListeningSession = {
      version: 1,
      id: crypto.randomUUID(),
      keys: seededKeys,
      currentIndex: 0,
      currentTime: 0,
      playedKeys: [],
      settings,
      startedAt: now.toISOString(),
      updatedAt: now.toISOString(),
      timerEndsAt: settings.timerMinutes ? new Date(now.getTime() + settings.timerMinutes * 60_000).toISOString() : undefined,
      status: 'active',
    };
    setFinished(null);
    sessionRef.current = created;
    setSession(created);
    saveCollocationListeningSession(created);
    void playIndex(created, 0);
  };

  const extendRandomCycle = (value: CollocationListeningSession): CollocationListeningSession | null => {
    if (settings.order !== 'random' || !eligible.length) return null;
    const lastKey = value.keys[value.currentIndex] ?? null;
    const nextCycle = buildCollocationCycle(eligible.map((entry) => entry.item.id), lastKey);
    const room = settings.sessionSize > 0 ? Math.max(0, settings.sessionSize - nextCycle.length) : nextCycle.length;
    const extra = settings.sessionSize > 0 ? nextCycle.slice(0, room) : nextCycle;
    if (!extra.length) return { ...value };
    return { ...value, keys: [...value.keys, ...extra] };
  };

  const onEnded = () => {
    const value = sessionRef.current;
    if (!value) return;
    const key = value.keys[value.currentIndex];
    const playedKeys = key && !value.playedKeys.includes(key) ? [...value.playedKeys, key] : value.playedKeys;
    let next: CollocationListeningSession = { ...value, playedKeys, currentTime: 0, updatedAt: new Date().toISOString() };
    if (next.timerEndsAt && Date.now() >= Date.parse(next.timerEndsAt)) { endSession('timer'); return; }
    if (next.currentIndex + 1 >= next.keys.length) {
      const extended = extendRandomCycle(next);
      if (!extended || extended.keys.length === next.keys.length) { endSession('completed'); return; }
      next = extended;
    }
    sessionRef.current = next;
    setSession(next);
    saveCollocationListeningSession(next);
    void playIndex(next, next.currentIndex + 1);
  };

  const resume = () => {
    const value = sessionRef.current;
    if (!value) return;
    void playIndex(value, value.currentIndex, value.currentTime);
  };

  const togglePlayback = () => {
    const audio = audioRef.current;
    const value = sessionRef.current;
    if (!audio || !value) return;
    if (audio.paused) {
      if (!audio.src) void playIndex(value, value.currentIndex, value.currentTime);
      else void audio.play().then(() => { setPlaying(true); persist((item) => ({ ...item, status: 'active', updatedAt: new Date().toISOString() })); }).catch(() => setError('Android no permitió reanudar el audio.'));
    } else {
      audio.pause();
      setPlaying(false);
      persist((item) => ({ ...item, currentTime: audio.currentTime, status: 'paused', updatedAt: new Date().toISOString() }));
    }
  };

  const onTimeUpdate = () => {
    const audio = audioRef.current;
    if (audio && Number.isFinite(audio.currentTime)) setTrackTime(audio.currentTime);
  };

  const availableCount = eligible.length;

  if (session && current) return (
    <section className="srs-screen listening-screen" aria-label="Escucha de combinaciones">
      <audio ref={audioRef} preload="auto" onEnded={onEnded} onTimeUpdate={onTimeUpdate} onSeeking={() => { seekRef.current = true; }} onSeeked={() => { seekRef.current = false; }} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} />
      <header className="srs-session-header"><button className="icon-button" type="button" onClick={() => endSession('stopped')} aria-label="Terminar escucha">×</button><span>COMPUESTOS</span><small>{session.currentIndex + 1} · {session.keys.length}</small></header>
      <article className="listening-player">
        <div className="listening-glow" />
        <p className="eyebrow">AHORA SUENA</p>
        <strong className="listening-word" lang="zh-CN">{current.item.text}</strong>
        <span className="listening-pinyin">{current.item.pinyin || '—'}</span>
        <p className="listening-meaning">{current.item.translation} · {current.word}</p>
        <div className="listening-progress"><span>{session.currentIndex + 1} de {session.keys.length}</span><span>{formatClock(trackTime)}</span></div>
        <div className="listening-bar"><i style={{ width: `${Math.max(2, (session.currentIndex / Math.max(1, session.keys.length)) * 100)}%` }} /></div>
        <div className="listening-controls">
          <button type="button" disabled={session.currentIndex === 0 || preparing} onClick={() => void playIndex(session, Math.max(0, session.currentIndex - 1))} aria-label="Anterior">‹</button>
          <button className="listening-play" type="button" disabled={preparing} onClick={togglePlayback} aria-label={playing ? 'Pausar' : 'Reanudar'}>{preparing ? '…' : playing ? 'Ⅱ' : '▶'}</button>
          <button type="button" disabled={preparing} onClick={() => void playIndex(session, session.currentIndex + 1)} aria-label="Siguiente">›</button>
        </div>
        <small className="listening-note">{session.timerEndsAt ? `Temporizador · ${session.settings.timerMinutes} min` : 'Hasta terminar la cola'} · continúa con la pantalla apagada</small>
        {error && <p className="listening-error" role="alert">{error}</p>}
      </article>
    </section>
  );

  return (
    <section className="srs-screen listening-screen" aria-labelledby="collocations-title">
      <audio ref={audioRef} preload="auto" onEnded={onEnded} onTimeUpdate={onTimeUpdate} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} />
      <header className="srs-header"><button className="icon-button" type="button" onClick={onBack} aria-label="Volver al lector">‹</button><div><p className="eyebrow">MEMORIA</p><h1 id="collocations-title">Repaso</h1></div><span className="word-result-count">{availableCount}</span></header>
      <div className="review-mode-switch" role="tablist" aria-label="Modo de repaso"><button type="button" role="tab" aria-selected="false" onClick={onSwitchCards}>Tarjetas</button><button type="button" role="tab" aria-selected="false" onClick={onSwitchListening}>Escucha</button><button className="active" type="button" role="tab" aria-selected="true">Compuestos</button>{onSwitchTutor && <button type="button" role="tab" aria-selected="false" onClick={onSwitchTutor}>Tutor</button>}</div>
      <div className="srs-overview listening-overview"><div><strong>{availableCount}</strong><span>con audio</span></div><div><strong>{eligible.filter((entry) => favoriteWords.has(entry.word)).length}</strong><span>favoritas</span></div><div><strong>{playables.length}</strong><span>totales</span></div></div>
      <div className="listening-setup">
        <div className="compact-filter-bar" aria-label="Opciones de compuestos">
          <label className="compact-select" title="Orden"><UiIcon name="order"/><select aria-label="Orden" value={settings.order} onChange={(event) => updateSettings({ ...settings, order: event.currentTarget.value as CollocationListeningOrder })}><option value="random">Aleatorio</option><option value="recent">Recientes</option><option value="favorites">Favoritas</option></select></label>
          <label className="compact-select" title="Cantidad"><UiIcon name="quantity"/><select aria-label="Cantidad" value={settings.sessionSize} onChange={(event) => updateSettings({ ...settings, sessionSize: Number(event.currentTarget.value) as CollocationListeningSettings['sessionSize'] })}><option value="10">10 combinaciones</option><option value="20">20 combinaciones</option><option value="35">35 combinaciones</option><option value="0">Todas</option></select></label>
        </div>
        <label className="listening-timer">Temporizador<select value={settings.timerMinutes} onChange={(event) => updateSettings({ ...settings, timerMinutes: Number(event.currentTarget.value) as CollocationListeningSettings['timerMinutes'] })}><option value="10">10 minutos</option><option value="20">20 minutos</option><option value="30">30 minutos</option><option value="45">45 minutos</option><option value="0">Hasta terminar</option></select></label>
      </div>
      <div className="srs-start-card listening-start-card">
        {loading ? <p>Cargando combinaciones…</p>
          : session ? <><strong>{session.keys.length - session.currentIndex} combinaciones pendientes</strong><p>La escucha quedó guardada en {byKey.get(session.keys[session.currentIndex])?.item.text ?? 'una combinación'}.</p><button type="button" onClick={resume}>Reanudar escucha</button><button className="listening-secondary" type="button" onClick={() => endSession('stopped')}>Descartar sesión</button></>
            : finished ? <><strong>{finished.playedKeys.length} combinaciones escuchadas</strong><p>{finished.status === 'timer' ? 'El temporizador finalizó la sesión con suavidad.' : 'La sesión terminó.'}</p><button type="button" onClick={() => setFinished(null)}>Preparar otra escucha</button></>
              : availableCount === 0 ? <><strong>Todavía no hay audios de combinaciones</strong><p>Genera combinaciones y su audio desde la ficha de una palabra.</p></>
                : <><strong>{seededKeys.length} combinaciones preparadas</strong><p>Reproducción continua y aleatoria, sin preguntas ni llamadas a servicios externos.</p><button type="button" onClick={begin}>Comenzar escucha</button></>}
        {error && !session && <p className="listening-error" role="alert">{error}</p>}
      </div>
    </section>
  );
}