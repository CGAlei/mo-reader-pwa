import { describe, expect, it } from 'vitest';
import { isCommonReferenceWord, referenceSearchWarning } from '../src/domain/reference-policy';

describe('aviso de palabras comunes', () => {
  it('marca caracteres sueltos y palabras frecuentes', () => {
    expect(isCommonReferenceWord('的')).toBe(true);
    expect(isCommonReferenceWord('我')).toBe(true);
    expect(isCommonReferenceWord('这个')).toBe(true);
    expect(isCommonReferenceWord('因为')).toBe(true);
  });

  it('no marca palabras específicas', () => {
    expect(isCommonReferenceWord('啃老')).toBe(false);
    expect(isCommonReferenceWord('意识形态')).toBe(false);
    expect(isCommonReferenceWord('   ')).toBe(false);
  });

  it('devuelve un aviso solo para palabras comunes', () => {
    expect(referenceSearchWarning('的')).toMatch(/muy común/);
    expect(referenceSearchWarning('啃老')).toBeNull();
  });
});
