import { describe, expect, it } from 'vitest';
import { assertGeneratedSessionDraftStored, type GeneratedSessionDraft } from '../src/services/generated-session-drafts';

function draft(audio?: Blob): GeneratedSessionDraft {
  return {
    version: 1,
    prompt: 'prompt seguro',
    requestedName: 'sesión segura',
    text: '中文内容',
    model: 'modelo',
    voiceId: audio ? 'voz-1' : undefined,
    audio,
    stage: audio ? 'audio-persisted' : 'text-approved',
    updatedAt: '2026-10-02T20:00:00.000Z',
  };
}

describe('assertGeneratedSessionDraftStored', () => {
  it('acepta un MP3 completo releído sin cambios', () => {
    const expected = draft(new Blob([new Uint8Array(512)], { type: 'audio/mpeg' }));
    expect(() => assertGeneratedSessionDraftStored(expected, { ...expected })).not.toThrow();
  });

  it('detiene el flujo si falta el borrador', () => {
    expect(() => assertGeneratedSessionDraftStored(draft(), null)).toThrow(/no confirmó el borrador/i);
  });

  it('detiene el flujo si el MP3 quedó truncado', () => {
    const expected = draft(new Blob([new Uint8Array(512)], { type: 'audio/mpeg' }));
    expect(() => assertGeneratedSessionDraftStored(expected, { ...expected, audio: new Blob([new Uint8Array(300)], { type: 'audio/mpeg' }) })).toThrow(/MP3 completo/i);
  });

  it('detiene el flujo si la voz almacenada no coincide', () => {
    const expected = draft(new Blob([new Uint8Array(512)], { type: 'audio/mpeg' }));
    expect(() => assertGeneratedSessionDraftStored(expected, { ...expected, voiceId: 'otra-voz' })).toThrow(/voz/i);
  });
});
