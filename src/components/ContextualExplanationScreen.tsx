import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { contextualExplanationKey } from '../domain/contextual-audio';
import type { ContextualExplanation } from '../domain/contextual-explanation';
import { buildContextualLibraryItems, queryContextualLibrary, type ContextualLibraryAudioFilter, type ContextualLibraryItem, type ContextualLibrarySort } from '../domain/contextual-library';
import { loadAllContextualActivity, loadAllContextualAudio, loadAllContextualExplanations, recordContextualActivity } from '../services/enrichment-storage';
import { UiIcon } from './UiIcon';

interface ContextualExplanationScreenProps {
  refreshToken: number;
  onBack(): void;
  onOpen(explanation: ContextualExplanation): void;
}

let savedScrollY = 0;

export function ContextualExplanationScreen({ refreshToken, onBack, onOpen }: ContextualExplanationScreenProps) {
  const [items, setItems] = useState<ContextualLibraryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [audioFilter, setAudioFilter] = useState<ContextualLibraryAudioFilter>('all');
  const [sort, setSort] = useState<ContextualLibrarySort>('recent');
  const [playback, setPlayback] = useState<{ key: string; status: 'playing' | 'paused' | 'ended' } | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);

  function stopAudio(): void {
    if (audioRef.current) {
      audioRef.current.onplay = null;
      audioRef.current.onpause = null;
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      audioRef.current.pause();
    }
    audioRef.current = null;
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    audioUrlRef.current = null;
    setPlayback(null);
  }

  useLayoutEffect(() => {
    window.scrollTo({ top: savedScrollY });
    return () => { savedScrollY = window.scrollY; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([loadAllContextualExplanations(), loadAllContextualAudio(), loadAllContextualActivity()]).then(([explanations, audio, activity]) => {
      if (!cancelled) {
        setItems(buildContextualLibraryItems(explanations, audio, activity));
        setLoading(false);
      }
    }).catch(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [refreshToken]);

  useEffect(() => () => {
    if (audioRef.current) {
      audioRef.current.onplay = null;
      audioRef.current.onpause = null;
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      audioRef.current.pause();
    }
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
  }, []);

  const visible = useMemo(() => queryContextualLibrary(items, { search, audio: audioFilter, sort }), [audioFilter, items, search, sort]);

  function updateActivity(key: string, activity: ContextualLibraryItem['activity']): void {
    setItems((current) => current.map((item) => contextualExplanationKey(item.explanation.fragment, item.explanation.targetWord) === key ? { ...item, activity } : item));
  }

  function openItem(item: ContextualLibraryItem): void {
    const key = contextualExplanationKey(item.explanation.fragment, item.explanation.targetWord);
    const occurredAt = new Date().toISOString();
    updateActivity(key, { ...item.activity, viewCount: item.activity.viewCount + 1, lastViewedAt: occurredAt });
    void recordContextualActivity(item.explanation, 'view', occurredAt).then((activity) => updateActivity(key, activity)).catch(() => undefined);
    onOpen(item.explanation);
  }

  async function toggleAudio(item: ContextualLibraryItem): Promise<void> {
    if (!item.audio) return;
    const key = contextualExplanationKey(item.explanation.fragment, item.explanation.targetWord);
    if (playback?.key === key && playback.status === 'playing') {
      audioRef.current?.pause();
      return;
    }
    if (playback?.key === key && playback.status === 'paused' && audioRef.current) {
      try { await audioRef.current.play(); } catch { setPlayback(null); }
      return;
    }
    stopAudio();
    const url = URL.createObjectURL(item.audio.audio);
    audioUrlRef.current = url;
    const audio = new Audio(url);
    audioRef.current = audio;
    audio.onplay = () => setPlayback({ key, status: 'playing' });
    audio.onpause = () => { if (!audio.ended) setPlayback({ key, status: 'paused' }); };
    audio.onended = () => setPlayback({ key, status: 'ended' });
    audio.onerror = () => stopAudio();
    try {
      await audio.play();
      const occurredAt = new Date().toISOString();
      updateActivity(key, { ...item.activity, audioPlayCount: item.activity.audioPlayCount + 1, lastPlayedAt: occurredAt });
      void recordContextualActivity(item.explanation, 'audio-play', occurredAt).then((activity) => updateActivity(key, activity)).catch(() => undefined);
    } catch {
      stopAudio();
    }
  }

  function audioLabel(item: ContextualLibraryItem): string {
    const key = contextualExplanationKey(item.explanation.fragment, item.explanation.targetWord);
    if (playback?.key !== key) return 'Escuchar explicación';
    if (playback.status === 'playing') return 'Pausar explicación';
    if (playback.status === 'paused') return 'Continuar explicación';
    return 'Repetir explicación';
  }

  function audioIcon(item: ContextualLibraryItem): 'play' | 'pause' | 'replay' {
    const key = contextualExplanationKey(item.explanation.fragment, item.explanation.targetWord);
    if (playback?.key !== key) return 'play';
    if (playback.status === 'playing') return 'pause';
    if (playback.status === 'ended') return 'replay';
    return 'play';
  }

  return (
    <section className="contextual-library-screen">
      <header className="srs-header">
        <button className="icon-button" type="button" onClick={() => { stopAudio(); onBack(); }} aria-label="Volver a la biblioteca">‹</button>
        <div><p className="eyebrow">CONTENIDO GUARDADO</p><h1>Explicaciones</h1></div>
        <span className="word-result-count">{visible.length}</span>
      </header>
      <div className="contextual-library-body">
        <div className="contextual-library-tools">
          <input type="search" value={search} onChange={(event) => setSearch(event.currentTarget.value)} placeholder="Buscar explicación…" aria-label="Buscar explicaciones" />
          <label><span>Mostrar</span><select value={audioFilter} onChange={(event) => setAudioFilter(event.currentTarget.value as ContextualLibraryAudioFilter)}><option value="all">Todas</option><option value="with-audio">Con audio</option><option value="without-audio">Sin audio</option></select></label>
          <label><span>Orden</span><select value={sort} onChange={(event) => setSort(event.currentTarget.value as ContextualLibrarySort)}><option value="recent">Recientes</option><option value="most-played">Más escuchadas</option><option value="most-viewed">Más vistas</option><option value="last-viewed">Última consulta</option></select></label>
        </div>
        {loading ? <p className="empty-state">Cargando explicaciones…</p> : items.length === 0 ? <div className="empty-state"><strong>Todavía no hay explicaciones guardadas</strong><p>Selecciona un fragmento en una sesión y pulsa “Explicar”.</p></div> : visible.length === 0 ? <p className="empty-state">No hay explicaciones que coincidan con estos filtros.</p> : visible.map((item) => {
          const key = contextualExplanationKey(item.explanation.fragment, item.explanation.targetWord);
          const label = audioLabel(item);
          return <article className={`contextual-library-card${playback?.key === key ? ' is-active' : ''}`} key={key}>
            <button className="contextual-library-open" type="button" onClick={() => openItem(item)}>
              <span className="contextual-library-fragment" lang="zh-CN">{item.explanation.fragment}</span>
              <span className="contextual-library-meta">{item.explanation.targetWord ? `Palabra: ${item.explanation.targetWord}` : 'Fragmento completo'} · {new Date(item.explanation.generation.generatedAt).toLocaleDateString()} · {item.activity.audioPlayCount} escuchas · {item.activity.viewCount} vistas</span>
              <span className="contextual-library-summary">{item.explanation.naturalMeaningEs}</span>
            </button>
            {item.audio && <button className="icon-button icon-with-svg contextual-library-play" type="button" onClick={() => void toggleAudio(item)} aria-label={label} title={label}><UiIcon name={audioIcon(item)}/></button>}
          </article>;
        })}
      </div>
    </section>
  );
}
