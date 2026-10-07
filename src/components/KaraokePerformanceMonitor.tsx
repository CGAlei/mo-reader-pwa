import { memo, useEffect, useState } from 'react';

interface KaraokePerformanceMonitorProps {
  playing: boolean;
  renderedWords: number;
}

interface FrameSample {
  fps: number;
  slowFrames: number;
}

function diagnosticsEnabled(): boolean {
  return new URLSearchParams(window.location.search).get('perf') === '1';
}

export const KaraokePerformanceMonitor = memo(function KaraokePerformanceMonitor({ playing, renderedWords }: KaraokePerformanceMonitorProps) {
  const [enabled] = useState(diagnosticsEnabled);
  const [sample, setSample] = useState<FrameSample>({ fps: 0, slowFrames: 0 });

  useEffect(() => {
    if (!enabled || !playing) return;
    let frame = 0;
    let frames = 0;
    let slowFrames = 0;
    let previous = performance.now();
    let sampleStarted = previous;

    const measure = (now: number) => {
      const elapsed = now - previous;
      if (elapsed > 25) slowFrames += 1;
      previous = now;
      frames += 1;
      if (now - sampleStarted >= 1_000) {
        setSample({ fps: Math.round(frames * 1_000 / (now - sampleStarted)), slowFrames });
        frames = 0;
        slowFrames = 0;
        sampleStarted = now;
      }
      frame = window.requestAnimationFrame(measure);
    };

    frame = window.requestAnimationFrame(measure);
    return () => window.cancelAnimationFrame(frame);
  }, [enabled, playing]);

  if (!enabled) return null;
  return <output className="performance-monitor" aria-live="off">{sample.fps} FPS · {sample.slowFrames} lentos · {renderedWords} unidades de karaoke</output>;
});
