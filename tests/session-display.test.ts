import { describe, expect, it } from 'vitest';
import { isDerivedSessionName, sessionDisplayName } from '../src/domain/session-display';

describe('nombre visible de sesión', () => {
  it('reconoce el sufijo chino de derivada y lo quita para la lista', () => {
    expect(isDerivedSessionName('体感经济·续作（衍生）')).toBe(true);
    expect(sessionDisplayName('体感经济·续作（衍生）')).toBe('体感经济·续作');
  });

  it('no confunde títulos normales que contienen la palabra derivar', () => {
    expect(isDerivedSessionName('如何衍生想法')).toBe(false);
    expect(sessionDisplayName('如何衍生想法')).toBe('如何衍生想法');
  });

  it('tolera espacios finales y paréntesis ASCII', () => {
    expect(isDerivedSessionName('Título (衍生)  ')).toBe(true);
    expect(sessionDisplayName('Título (衍生)  ')).toBe('Título');
  });
});
