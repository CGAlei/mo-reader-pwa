import { memo, type RefObject, useEffect, useRef, useState } from 'react';

const DISPLAY_INTERVAL_MS = 125;

interface PlaybackTimelineProps {
  audioRef: RefObject<HTMLAudioElement | null>;
  duration: number;
  playing: boolean;
  position: number;
  onSeek(value: number): void;
}

function formatTime(value: number): string {
  if (!Number.isFinite(value)) return '00:00';
  const minutes = Math.floor(value / 60);
  const seconds = Math.floor(value % 60);
  return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
}

export const PlaybackTimeline = memo(function PlaybackTimeline({ audioRef, duration, playing, position, onSeek }: PlaybackTimelineProps) {
  const [displayTime, setDisplayTime] = useState(position);
  const frameRef = useRef<number | null>(null);
  const lastUpdateRef = useRef(0);

  useEffect(() => {
    setDisplayTime(position);
  }, [position]);

  useEffect(() => {
    if (!playing) {
      setDisplayTime(audioRef.current?.currentTime ?? position);
      return;
    }

    const tick = (now: number) => {
      const audio = audioRef.current;
      if (!audio || audio.paused) return;
      if (now - lastUpdateRef.current >= DISPLAY_INTERVAL_MS) {
        lastUpdateRef.current = now;
        setDisplayTime(audio.currentTime);
      }
      frameRef.current = window.requestAnimationFrame(tick);
    };

    frameRef.current = window.requestAnimationFrame(tick);
    return () => {
      if (frameRef.current !== null) window.cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    };
  }, [audioRef, playing, position]);

  const boundedTime = Math.min(displayTime, duration || 0);
  return (
    <div className="timeline-row">
      <span>{formatTime(displayTime)}</span>
      <input
        aria-label="Posición"
        type="range"
        min="0"
        max={duration || 0}
        step="0.01"
        value={boundedTime}
        onChange={(event) => {
          const value = Number(event.currentTarget.value);
          setDisplayTime(value);
          onSeek(value);
        }}
      />
      <span>{formatTime(duration)}</span>
    </div>
  );
});
