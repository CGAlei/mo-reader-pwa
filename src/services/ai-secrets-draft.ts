import type { AiSecrets } from '../domain/enrichment';

const DRAFT_KEY = 'mo-reader-pwa:ai-secrets-draft:v1';

function normalize(input: unknown): AiSecrets | null {
  if (!input || typeof input !== 'object') return null;
  const value = input as Partial<AiSecrets>;
  const draft: AiSecrets = {
    openRouterApiKey: typeof value.openRouterApiKey === 'string' ? value.openRouterApiKey : '',
    azureSpeechApiKey: typeof value.azureSpeechApiKey === 'string' ? value.azureSpeechApiKey : '',
    elevenLabsApiKey: typeof value.elevenLabsApiKey === 'string' ? value.elevenLabsApiKey : '',
  };
  return draft.openRouterApiKey || draft.azureSpeechApiKey || draft.elevenLabsApiKey ? draft : null;
}

/**
 * Borrador de credenciales escrito pero todavía no guardado. Vive en
 * `sessionStorage`: sobrevive a una recarga en la misma pestaña y desaparece al
 * cerrarla. Evita perder lo pegado si el guardado falla.
 */
export function loadAiSecretsDraft(): AiSecrets | null {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    return raw ? normalize(JSON.parse(raw) as unknown) : null;
  } catch {
    return null;
  }
}

export function saveAiSecretsDraft(secrets: AiSecrets): void {
  try {
    const draft = normalize(secrets);
    if (draft) sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    else sessionStorage.removeItem(DRAFT_KEY);
  } catch { /* sessionStorage puede estar bloqueado */ }
}

export function clearAiSecretsDraft(): void {
  try {
    sessionStorage.removeItem(DRAFT_KEY);
  } catch { /* sessionStorage puede estar bloqueado */ }
}
