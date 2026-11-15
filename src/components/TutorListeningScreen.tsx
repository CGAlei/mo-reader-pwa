import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildTutorCycle, type TutorExplanationRecord, type TutorListeningSettings } from '../domain/tutor';
import { loadAllTutorExplanations, loadTutorAudioKeys } from '../services/tutor-storage';
import { loadTutorListeningSession, loadTutorListeningSettings, saveTutorListeningSession, saveTutorListeningSettings } from '../services/tutor-listening';
import { clearListeningMediaSession, configureListeningMediaSession } from '../services/media-session';
import { UiIcon } from './UiIcon';

interface TutorListeningScreenProps {
  onLoadAudio(key: string): Promise<Blob | null>;
  onBack(): void;
  onSwitchCards(): void;
  onSwitchListening(): void;
  onSwitchCollocations(): void;
}

function formatClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  return `${Math.floor(safe / 60).toString().padStart(2, '0')}:${(safe % 60).toString().padStart(2, '0')}`;
}

export function TutorListeningScreen({ onLoadAudio, onBack, onSwitchCards, onSwitchListening, onSwitchCollocations }: TutorListeningScreenProps) {
  const [settings, setSettings] = useState<TutorListeningSettings>(loadTutorListeningSettings);
  const [records, setRecords] = useState<TutorExplanationRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState(loadTutorListeningSession);
  const [finished, setFinished] = useState<{ playedKeys: string[]; status: string } | null>(null);
  const [playing, setPlaying] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState('');
  const [trackTime, setTrackTime] = useState(0);
  const audioRef = useRef<HTMLAudioElement>(null);
  const audioUrlRef = useRef<string | null>(null);
  const requestRef = useRef(0);
  const sessionRef = useRef(session);

  useEffect(() => { sessionRef.current = session; }, [session]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoading(true);
      try {
        const [explanations, audioKeys] = await Promise.all([loadAllTutorExplanations(), loadTutorAudioKeys()]);
        if (cancelled) return;
        setRecords(explanations.filter((record) => audioKeys.has(record.id)).sort((left, right) => right.generatedAt.localeCompare(left.generatedAt)));
      } catch (reason) {
        if (!cancelled) setError(reason instanceof Error ? reason.message : 'No se pudieron cargar las explicaciones del tutor.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const byId = useMemo(() => new Map(records.map((record) => [record.id, record])), [records]);

  const eligible = useMemo(() => settings.order === 'favorites' ? records.filter((record) => record.favorite) : records, [records, settings.order]);

  const seededKeys = useMemo(() => {
    const keys = eligible.map((record) => record.id);
    const ordered = settings.order === 'random' ? buildTutorCycle(keys) : keys;
    return settings.sessionSize > 0 ? ordered.slice(0, settings.sessionSize) : ordered;
  }, [eligible, settings.order, settings.sessionSize]);

  const current = session ? byId.get(session.keys[session.currentIndex]) : undefined;

  const updateSettings = (next: TutorListeningSettings) => {
    setSettings(next);
    saveTutorListeningSettings(next);
  };

  const persist = useCallback((transform: (value: NonNullable<typeof session>) => NonNullable<typeof session>) => {
    setSession((value) => {
      if (!value) return value;
      const next = transform(value);
      sessionRef.current = next;
      saveTutorListeningSession(next);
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
    setFinished({ playedKeys: value.playedKeys, status });
    saveTutorListeningSession(null);
    sessionRef.current = null;
    setSession(null);
    setPlaying(false);
    setPreparing(false);
    clearListeningMediaSession();
  }, []);

  const playIndexRef = useRef<(target: NonNullable<typeof session>, index: number, offset?: number) => Promise<void>>(async () => undefined);

  const playIndex = useCallback(async (target: NonNullable<typeof session>, requestedIndex: number, offset = 0): Promise<void> => {
    const key = target.keys[requestedIndex];
    if (!key) { endSession('completed'); return; }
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
      const record = byId.get(key);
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
      saveTutorListeningSession(next);
      setTrackTime(offset);
      configureListeningMediaSession({
        title: record?.targetWord ?? 'Tutor',
        pinyin: record?.targetPinyin ?? '',
        meaning: record?.huamianZh ?? '',
        audio,
        onNext: () => { const active = sessionRef.current; if (active) void playIndexRef.current(active, active.currentIndex + 1); },
        onPrevious: () => { const active = sessionRef.current; if (active) void playIndexRef.current(active, Math.max(0, active.currentIndex - 1)); },
      });
      await audio.play();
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
      if (requestedIndex + 1 < target.keys.length) void playIndexRef.current(target, requestedIndex + 1);
      else endSession('completed');
    }
  }, [byId, endSession, onLoadAudio, persist]);

  useEffect(() => { playIndexRef.current = playIndex; }, [playIndex]);

  useEffect(() => () => {
    requestRef.current += 1;
    const value = sessionRef.current;
    const audio = audioRef.current;
    if (value) saveTutorListeningSession({ ...value, currentTime: audio?.currentTime ?? value.currentTime, updatedAt: new Date().toISOString(), status: 'paused' });
    audio?.pause();
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    clearListeningMediaSession();
  }, []);

  const begin = () => {
    if (!seededKeys.length) return;
    const now = new Date();
    const created = {
      keys: seededKeys,
      currentIndex: 0,
      currentTime: 0,
      startedAt: now.toISOString(),
      updatedAt: now.toISOString(),
      timerEndsAt: settings.timerMinutes ? new Date(now.getTime() + settings.timerMinutes * 60_000).toISOString() : null,
      settings,
      playedKeys: [] as string[],
      status: 'active' as const,
    };
    setFinished(null);
    sessionRef.current = created;
    setSession(created);
    saveTutorListeningSession(created);
    void playIndex(created, 0);
  };

  const extendRandomCycle = (value: NonNullable<typeof session>) => {
    if (settings.order !== 'random' || !eligible.length) return null;
    const lastKey = value.keys[value.currentIndex] ?? null;
    const cycle = buildTutorCycle(eligible.map((record) => record.id), lastKey);
    const room = settings.sessionSize > 0 ? Math.max(0, settings.sessionSize - cycle.length) : cycle.length;
    const extra = settings.sessionSize > 0 ? cycle.slice(0, room) : cycle;
    return extra.length ? { ...value, keys: [...value.keys, ...extra] } : null;
  };

  const onEnded = () => {
    const value = sessionRef.current;
    if (!value) return;
    const key = value.keys[value.currentIndex];
    const playedKeys = key && !value.playedKeys.includes(key) ? [...value.playedKeys, key] : value.playedKeys;
    let next: NonNullable<typeof session> = { ...value, playedKeys, currentTime: 0, updatedAt: new Date().toISOString() };
    if (next.timerEndsAt && Date.now() >= Date.parse(next.timerEndsAt)) { endSession('timer'); return; }
    if (next.currentIndex + 1 >= next.keys.length) {
      const extended = extendRandomCycle(next);
      if (!extended) { endSession('completed'); return; }
      next = extended;
    }
    sessionRef.current = next;
    setSession(next);
    saveTutorListeningSession(next);
    void playIndex(next, next.currentIndex + 1);
  };

  const resume = () => { const value = sessionRef.current; if (value) void playIndex(value, value.currentIndex, value.currentTime); };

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

  const availableCount = eligible.length;

  if (session && current) return (
    <section className="srs-screen listening-screen" aria-label="Escucha del tutor">
      <audio ref={audioRef} preload="auto" onEnded={onEnded} onTimeUpdate={() => { const audio = audioRef.current; if (audio) setTrackTime(audio.currentTime); }} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} />
      <header className="srs-session-header"><button className="icon-button" type="button" onClick={() => endSession('stopped')} aria-label="Terminar escucha">×</button><span>TUTOR</span><small>{session.currentIndex + 1} · {session.keys.length}</small></header>
      <article className="listening-player tutor-player">
        <div className="listening-glow" />
        <p className="eyebrow">AHORA SUENA</p>
        <strong className="listening-word" lang="zh-CN">{current.targetWord}</strong>
        <span className="listening-pinyin">{current.targetPinyin || '—'}</span>
        {current.comparisonWords.length > 0 && <p className="tutor-player-compare" lang="zh-CN">{current.comparisonWords.join(' · ')}</p>}
        <p className="tutor-player-text" lang="zh-CN">{current.explanationZh}</p>
        <p className="tutor-player-huamian" lang="zh-CN">画面 · {current.huamianZh}</p>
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
    <section className="srs-screen listening-screen" aria-labelledby="tutor-listening-title">
      <audio ref={audioRef} preload="auto" onEnded={onEnded} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} />
      <header className="srs-header"><button className="icon-button" type="button" onClick={onBack} aria-label="Volver al lector">‹</button><div><p className="eyebrow">MEMORIA</p><h1 id="tutor-listening-title">Repaso</h1></div><span className="word-result-count">{availableCount}</span></header>
      <div className="review-mode-switch" role="tablist" aria-label="Modo de repaso"><button type="button" role="tab" aria-selected="false" onClick={onSwitchCards}>Tarjetas</button><button type="button" role="tab" aria-selected="false" onClick={onSwitchListening}>Escucha</button><button type="button" role="tab" aria-selected="false" onClick={onSwitchCollocations}>Compuestos</button><button className="active" type="button" role="tab" aria-selected="true">Tutor</button></div>
      <div className="srs-overview listening-overview"><div><strong>{availableCount}</strong><span>con audio</span></div><div><strong>{records.filter((record) => record.favorite).length}</strong><span>favoritas</span></div><div><strong>{records.length}</strong><span>totales</span></div></div>
      <div className="listening-setup">
        <div className="compact-filter-bar" aria-label="Opciones del tutor">
          <label className="compact-select" title="Orden"><UiIcon name="order"/><select aria-label="Orden" value={settings.order} onChange={(event) => updateSettings({ ...settings, order: event.currentTarget.value as TutorListeningSettings['order'] })}><option value="random">Aleatorio</option><option value="recent">Recientes</option><option value="favorites">Favoritas</option></select></label>
          <label className="compact-select" title="Cantidad"><UiIcon name="quantity"/><select aria-label="Cantidad" value={settings.sessionSize} onChange={(event) => updateSettings({ ...settings, sessionSize: Number(event.currentTarget.value) as TutorListeningSettings['sessionSize'] })}><option value="5">5 explicaciones</option><option value="10">10 explicaciones</option><option value="20">20 explicaciones</option><option value="0">Todas</option></select></label>
        </div>
        <label className="listening-timer">Temporizador<select value={settings.timerMinutes} onChange={(event) => updateSettings({ ...settings, timerMinutes: Number(event.currentTarget.value) as TutorListeningSettings['timerMinutes'] })}><option value="10">10 minutos</option><option value="20">20 minutos</option><option value="30">30 minutos</option><option value="45">45 minutos</option><option value="0">Hasta terminar</option></select></label>
      </div>
      <div className="srs-start-card listening-start-card">
        {loading ? <p>Cargando explicaciones…</p>
          : session ? <><strong>{session.keys.length - session.currentIndex} explicaciones pendientes</strong><p>La escucha quedó guardada.</p><button type="button" onClick={resume}>Reanudar escucha</button><button className="listening-secondary" type="button" onClick={() => endSession('stopped')}>Descartar sesión</button></>
            : finished ? <><strong>{finished.playedKeys.length} explicaciones escuchadas</strong><p>{finished.status === 'timer' ? 'El temporizador finalizó la sesión con suavidad.' : 'La sesión terminó.'}</p><button type="button" onClick={() => setFinished(null)}>Preparar otra escucha</button></>
              : availableCount === 0 ? <><strong>Todavía no hay audios del tutor</strong><p>Abre una palabra, entra en el Tutor y genera o sube su audio.</p></>
                : <><strong>{seededKeys.length} explicaciones preparadas</strong><p>Escucha continua de tus contrastes, con la imagen mental de cada palabra.</p><button type="button" onClick={begin}>Comenzar escucha</button></>}
        {error && !session && <p className="listening-error" role="alert">{error}</p>}
      </div>
    </section>
  );
}