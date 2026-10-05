import { describe, expect, it } from 'vitest';
import { nextSmoothScrollPosition } from '../src/domain/scroll-motion';

describe('nextSmoothScrollPosition', () => {
  it('approaches the target without overshooting it', () => {
    const next = nextSmoothScrollPosition(100, 300, 16);
    expect(next).toBeGreaterThan(100);
    expect(next).toBeLessThan(300);
  });

  it('works in the reverse direction', () => {
    const next = nextSmoothScrollPosition(300, 100, 16);
    expect(next).toBeLessThan(300);
    expect(next).toBeGreaterThan(100);
  });

  it('does not move when no time elapsed', () => {
    expect(nextSmoothScrollPosition(100, 300, 0)).toBe(100);
  });
});
