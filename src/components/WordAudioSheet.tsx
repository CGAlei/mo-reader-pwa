import { useEffect, useState } from 'react';
import { buildWordAudioGroups, type WordAudioGroup, type WordAudioItem } from '../domain/word-audio';
import type { WordRecord } from '../domain/enrichment';
import { loadCollocationAudioKeys, loadCollocationSet } from '../services/collocations-storage';
import { loadAllTutorExplanations, loadTutorAudioKeys } from '../services/tutor-storage';

interface WordAudioSheetProps {
  record: WordRecord;
  activeAudio: { word: string; type: 'insight' | 'collocation' | 'tutor'; key: string } | null;
  onPlayInsight(word: string): void;
  onPlayCollocation(key: string, word: string): void;
  onPlayTutor(key: string, word: string): void;
  onClose(): void;
}

export function WordAudioSheet({ record, activeAudio, onPlayInsight, onPlayCollocation, onPlayTutor, onClose }: WordAudioSheetProps) {
  const [groups, setGroups] = useState<WordAudioGroup[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setGroups(null);
    setError('');
    void (async () => {
      try {
        const [collocationSet, collocationAudioKeys, tutorRecords, tutorAudioKeys] = await Promise.all([
          loadCollocationSet(record.word),
          loadCollocationAudioKeys(),
          loadAllTutorExplanations(),
          loadTutorAudioKeys(),
        ]);
        if (cancelled) return;
        setGroups(buildWordAudioGroups({
          word: record.word,
          insightDetail: record.pinyin,
          hasInsightAudio: record.hasAudio,
          collocations: collocationSet?.items ?? [],
          collocationAudioKeys,
          tutorExplanations: tutorRecords.filter((tutor) => tutor.targetWord === record.word),
          tutorAudioKeys,
        }));
      } catch (reason) {
        if (!cancelled) setError(reason instanceof Error ? reason.message : 'No se pudo cargar el audio.');
      }
    })();
    return () => { cancelled = true; };
  }, [record.hasAudio, record.pinyin, record.word]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const play = (item: WordAudioItem): void => {
    if (item.type === 'insight') onPlayInsight(record.word);
    else if (item.type === 'collocation') onPlayCollocation(item.key, record.word);
    else onPlayTutor(item.key, record.word);
  };

  return (
    <div className="word-action-backdrop" role="presentation" onPointerDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="word-action-sheet word-audio-sheet" role="dialog" aria-modal="true" aria-labelledby="word-audio-title">
        <header>
          <div><strong id="word-audio-title" lang="zh-CN">{record.word}</strong><span>{record.pinyin || 'Escuchar'}</span></div>
          <button type="button" onClick={onClose} aria-label="Cerrar audio">×</button>
        </header>
        <div className="word-audio-body">
          {error ? <p className="word-audio-empty" role="alert">{error}</p> : !groups ? <p className="word-audio-empty">Cargando audio…</p> : groups.map((group) => (
            <div className="word-audio-group" key={group.type}>
              <p className="word-audio-group-label">{group.label}{group.available && <span>{group.items.length}</span>}</p>
              {group.available ? group.items.map((item) => {
                const active = activeAudio?.type === item.type && activeAudio.key === item.key;
                return (
                  <button className={active ? 'word-audio-item active' : 'word-audio-item'} type="button" key={item.id} onClick={() => play(item)} aria-label={`${active ? 'Pausar' : 'Reproducir'} ${item.text}`}>
                    <span className="word-audio-item-main"><strong lang="zh-CN">{item.text}</strong>{item.detail && <small>{item.detail}</small>}</span>
                    <span className="word-audio-item-icon" aria-hidden="true">{active ? 'Ⅱ' : '▶'}</span>
                  </button>
                );
              }) : <p className="word-audio-disabled">Sin audio</p>}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}