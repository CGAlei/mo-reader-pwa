/**
 * Velocidades pensadas para escucha de aprendizaje. Evitamos 0.5/0.75 por la
 * distorsión de voz y 1.5/2 por pérdida de comprensión.
 */
export const PLAYBACK_SPEEDS = [0.8, 0.9, 1] as const;

export type PlaybackSpeed = (typeof PLAYBACK_SPEEDS)[number];

/** Convierte una preferencia antigua (0.5, 0.75, 1.25…) en la más cercana. */
export function normalizePlaybackSpeed(value: number): PlaybackSpeed {
  if (!Number.isFinite(value)) return 1;
  return PLAYBACK_SPEEDS.reduce(
    (closest, candidate) => Math.abs(candidate - value) < Math.abs(closest - value) ? candidate : closest,
    1 as PlaybackSpeed,
  );
}
