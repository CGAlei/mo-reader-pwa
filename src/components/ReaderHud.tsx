import { memo, useSyncExternalStore } from 'react';
import { firstMeanings, type HudTimelineEntry } from '../domain/hud';

/**
 * El HUD cambia con cada palabra del karaoke. Mantenerlo en un store externo
 * evita que `App` se reconcilie por palabra: solo este componente se vuelve a
 * pintar, que es barato y no compite con el raster del transcript.
 */
let currentEntry: HudTimelineEntry | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): HudTimelineEntry | null {
  return currentEntry;
}

export function setHudEntry(next: HudTimelineEntry | null): void {
  if ((currentEntry?.key ?? null) === (next?.key ?? null)) return;
  currentEntry = next;
  for (const listener of listeners) listener();
}

export const ReaderHud = memo(function ReaderHud() {
  const entry = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return (
    <div className={`reader-hud-slot${entry ? ' has-content' : ''}`} aria-live="polite">
      <aside className="reader-hud" title={entry?.entry.meaning}>
        <div
          className={`reader-hud-content${entry ? '' : ' is-fading'}`}
          aria-hidden={!entry}
          key={entry?.key ?? 'empty'}
        >
          <strong>{entry?.entry.hanzi ?? '\u00a0'}</strong>
          <span className="hud-pinyin">{entry?.entry.pinyin ?? '\u00a0'}</span>
          <span className="hud-meaning">{entry ? firstMeanings(entry.entry.meaning) : '\u00a0'}</span>
        </div>
      </aside>
    </div>
  );
});
