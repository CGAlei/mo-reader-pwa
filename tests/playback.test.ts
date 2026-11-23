import { describe, expect, it } from 'vitest';
import { normalizePlaybackSpeed, PLAYBACK_SPEEDS } from '../src/domain/playback';

describe('velocidades de reproducción', () => {
  it('ofrece solo velocidades sin distorsión extrema', () => {
    expect(PLAYBACK_SPEEDS).toEqual([0.8, 0.9, 1]);
  });

  it('normaliza preferencias antiguas a la velocidad más cercana', () => {
    expect(normalizePlaybackSpeed(0.5)).toBe(0.8);
    expect(normalizePlaybackSpeed(0.75)).toBe(0.8);
    expect(normalizePlaybackSpeed(1)).toBe(1);
    expect(normalizePlaybackSpeed(1.25)).toBe(1);
    expect(normalizePlaybackSpeed(1.5)).toBe(1);
    expect(normalizePlaybackSpeed(2)).toBe(1);
  });

  it('usa 1× si la preferencia no es válida', () => {
    expect(normalizePlaybackSpeed(Number.NaN)).toBe(1);
    expect(normalizePlaybackSpeed(Number.POSITIVE_INFINITY)).toBe(1);
  });
});
