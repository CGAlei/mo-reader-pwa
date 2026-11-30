import { isRecord, nonEmptyString } from './guards';

export const INTERACT_THREAD_VERSION = 1;
export const INTERACT_MAX_INPUT_CHARS = 280;
export const INTERACT_MAX_EDITS = 14;
export const INTERACT_MAX_VARIANTS = 4;

export type InteractSeverity = 'soft' | 'normal' | 'forensic';

export const INTERACT_SEVERITY_LABELS: Record<InteractSeverity, string> = {
  soft: 'Suave',
  normal: 'Normal',
  forensic: 'Forense',
};

export const INTERACT_SEVERITY_HINTS: Record<InteractSeverity, string> = {
  soft: 'Corrige solo lo que impide entender.',
  normal: 'Corrige gramática y naturalidad sin reescribir todo.',
  forensic: 'Analiza gramática, aspecto, registro y colocaciones.',
};

export function isInteractSeverity(value: unknown): value is InteractSeverity {
  return value === 'soft' || value === 'normal' || value === 'forensic';
}

export type InteractReplyRole = 'chat' | 'teacher' | 'examiner';

export const INTERACT_ROLE_LABELS: Record<InteractReplyRole, string> = {
  chat: 'Charla',
  teacher: 'Profesor',
  examiner: 'Práctica',
};

export const INTERACT_ROLE_HINTS: Record<InteractReplyRole, string> = {
  chat: 'Responde y mantiene el hilo.',
  teacher: 'Explica con precisión y da un ejemplo.',
  examiner: 'Responde y mantiene el hilo, sin consignas no pedidas.',
};

export function isInteractReplyRole(value: unknown): value is InteractReplyRole {
  return value === 'chat' || value === 'teacher' || value === 'examiner';
}

export type InteractIntent = 'practice' | 'question' | 'instruction';

export type InteractReasonKind =
  | 'missing'
  | 'wrong_word'
  | 'word_order'
  | 'structure'
  | 'aspect'
  | 'classifier'
  | 'particle'
  | 'collocation'
  | 'register'
  | 'redundant'
  | 'other';

export const INTERACT_REASON_LABELS: Record<InteractReasonKind, string> = {
  missing: 'Falta',
  wrong_word: 'Palabra',
  word_order: 'Orden',
  structure: 'Estructura',
  aspect: 'Aspecto',
  classifier: 'Clasificador',
  particle: 'Partícula',
  collocation: 'Colocación',
  register: 'Registro',
  redundant: 'Sobra',
  other: 'Detalle',
};

const REASON_KINDS = new Set<string>(Object.keys(INTERACT_REASON_LABELS));

export type InteractEditOp = 'insert' | 'delete' | 'replace';
export type InteractEditClass = 'fix' | 'style';

export interface InteractEdit {
  op: InteractEditOp;
  original: string;
  replacement: string;
  kind: InteractReasonKind;
  editClass: InteractEditClass;
  why: string;
}

/** Problema detectado antes de escribir las variantes. */
export interface InteractIssue {
  kind: InteractReasonKind;
  fragment: string;
  why: string;
  issueClass: InteractEditClass;
}

/** Forma plana que consume el registro de patrones repetidos. */
export interface InteractReason {
  kind: InteractReasonKind;
  title: string;
  detail: string;
  original: string;
  suggestion: string;
}

export interface InteractVariant {
  id: string;
  label: string;
  text: string;
  pinyin: string;
  edits: InteractEdit[];
  /** Fragmentos con error que esta variante todavía conserva. */
  unresolved?: string[];
}

export interface InteractCorrection {
  version: 2;
  intent: InteractIntent;
  issues: InteractIssue[];
  variants: InteractVariant[];
}

export interface InteractReply {
  zh: string;
  es: string;
}

export type InteractTurnStatus = 'pending' | 'ready' | 'error';

export interface InteractUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  costUsd?: number;
  /** El costo se calculó con la tabla local porque OpenRouter no lo informó. */
  estimated?: boolean;
}

export interface InteractGeneration {
  correctionModel?: string;
  replyModel?: string;
  replyVariantId?: string;
  regeneratedAt?: string;
  correctionUsage?: InteractUsage;
  replyUsage?: InteractUsage;
}

export interface InteractTurn {
  id: string;
  createdAt: string;
  input: string;
  severity: InteractSeverity;
  status: InteractTurnStatus;
  correction?: InteractCorrection;
  reply?: InteractReply;
  error?: string;
  /** Qué modelos generaron la corrección y la respuesta, y si hubo regeneración. */
  generation?: InteractGeneration;
}

export interface InteractThread {
  version: 1;
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  severity: InteractSeverity;
  role: InteractReplyRole;
  turns: InteractTurn[];
  /** Metadatos para el historial, sin cargar los turnos. */
  turnCount?: number;
  lastMessage?: string;
  tokens?: number;
  costUsd?: number;
  estimatedCost?: boolean;
}

export function interactThreadTitle(input: string): string {
  const clean = input.replace(/\s+/g, ' ').trim();
  if (!clean) return 'Conversación';
  return clean.length > 18 ? `${clean.slice(0, 18)}…` : clean;
}

const VARIANT_LABELS: Record<string, string> = {
  clear: '简洁自然',
  formal: '书面正式',
  academic: '学术严谨',
  spoken: '口语随意',
};

const VARIANT_ORDER = ['clear', 'formal', 'academic', 'spoken'];

function normalizeVariantId(value: unknown, index: number): string {
  if (typeof value === 'string' && VARIANT_ORDER.includes(value)) return value;
  return VARIANT_ORDER[index] ?? `variant-${index + 1}`;
}

function editFrom(input: unknown): InteractEdit | null {
  if (!isRecord(input)) return null;
  const op = input.op;
  if (op !== 'insert' && op !== 'delete' && op !== 'replace') return null;
  const original = nonEmptyString(input.original)?.slice(0, 120) ?? '';
  const replacement = nonEmptyString(input.replacement)?.slice(0, 120) ?? '';
  if (!original && !replacement) return null;
  if (op === 'insert' && !replacement) return null;
  if (op === 'delete' && !original) return null;
  if (op === 'replace' && (!original || !replacement)) return null;
  if (op === 'replace' && original === replacement) return null;
  const kind = typeof input.kind === 'string' && REASON_KINDS.has(input.kind) ? input.kind as InteractReasonKind : 'other';
  const editClass: InteractEditClass = input.class === 'style' || input.editClass === 'style' ? 'style' : 'fix';
  const why = nonEmptyString(input.why) ?? nonEmptyString(input.detail) ?? '';
  return {
    op,
    original,
    replacement,
    kind,
    editClass,
    why: why.slice(0, 160),
  };
}

function variantFrom(input: unknown, index: number): InteractVariant | null {
  if (!isRecord(input)) return null;
  const text = nonEmptyString(input.text) ?? nonEmptyString(input.corrected);
  if (!text) return null;
  const id = normalizeVariantId(input.id, index);
  const edits = Array.isArray(input.edits)
    ? input.edits.map(editFrom).filter((edit): edit is InteractEdit => edit !== null).slice(0, INTERACT_MAX_EDITS)
    : [];
  return {
    id,
    label: VARIANT_LABELS[id] ?? nonEmptyString(input.label)?.slice(0, 24) ?? `Variante ${index + 1}`,
    text: text.slice(0, 600),
    pinyin: nonEmptyString(input.pinyin)?.slice(0, 600) ?? '',
    edits,
  };
}

function variantKey(text: string): string {
  return text.replace(/[\s，。！？、；：""''（）()《》…—]/g, '');
}

function dedupeVariants(variants: InteractVariant[]): InteractVariant[] {
  const seen = new Set<string>();
  const result: InteractVariant[] = [];
  for (const variant of variants) {
    const key = variantKey(variant.text);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(variant);
  }
  return result;
}

function issueFrom(input: unknown): InteractIssue | null {
  if (!isRecord(input)) return null;
  const why = nonEmptyString(input.why)?.slice(0, 160) ?? '';
  const fragment = nonEmptyString(input.fragment)?.slice(0, 80) ?? '';
  if (!fragment && !why) return null;
  const kind = typeof input.kind === 'string' && REASON_KINDS.has(input.kind) ? input.kind as InteractReasonKind : 'other';
  const issueClass: InteractEditClass = input.class === 'style' || input.editClass === 'style' ? 'style' : 'fix';
  return { kind, fragment, why, issueClass };
}

function normalizedIncludes(haystack: string, needle: string): boolean {
  const cleanNeedle = variantKey(needle);
  if (!cleanNeedle) return false;
  return variantKey(haystack).includes(cleanNeedle);
}

function unresolvedIssues(variant: InteractVariant, issues: readonly InteractIssue[]): string[] {
  return issues
    .filter((issue) => issue.issueClass === 'fix' && Array.from(variantKey(issue.fragment)).length >= 2)
    .filter((issue) => normalizedIncludes(variant.text, issue.fragment))
    .map((issue) => issue.fragment);
}

function fixFragmentsOf(variants: readonly InteractVariant[], issues: readonly InteractIssue[]): string[] {
  const fragments: string[] = [];
  const add = (value: string) => {
    const key = variantKey(value);
    if (key.length >= 2 && !fragments.includes(key)) fragments.push(key);
  };
  for (const issue of issues) if (issue.issueClass === 'fix') add(issue.fragment);
  for (const variant of variants) for (const edit of variant.edits) if (edit.editClass === 'fix') add(edit.original);
  return fragments;
}

function matchesFixFragment(fragment: string, fixFragments: readonly string[]): boolean {
  const key = variantKey(fragment);
  if (key.length < 2) return false;
  return fixFragments.some((fix) => {
    if (key === fix) return true;
    if (key.length >= 3 && fix.includes(key)) return true;
    if (fix.length >= 3 && key.includes(fix)) return true;
    return false;
  });
}

/**
 * Un mismo error no puede ser "fix" en una variante y "style" en otra. Si
 * cualquier variante lo clasifica como corrección, se propaga a todas.
 */
function unifyEditClasses(variants: readonly InteractVariant[], issues: readonly InteractIssue[]): { variants: InteractVariant[]; issues: InteractIssue[] } {
  const fixFragments = fixFragmentsOf(variants, issues);
  return {
    variants: variants.map((variant) => ({
      ...variant,
      edits: variant.edits.map((edit) => edit.editClass === 'fix' || matchesFixFragment(edit.original, fixFragments)
        ? { ...edit, editClass: 'fix' as const }
        : edit),
    })),
    issues: issues.map((issue) => issue.issueClass === 'fix' || matchesFixFragment(issue.fragment, fixFragments)
      ? { ...issue, issueClass: 'fix' as const }
      : issue),
  };
}

export function parseInteractCorrection(input: unknown, source?: string): InteractCorrection {
  if (!isRecord(input)) throw new Error('La corrección llegó incompleta.');
  const intent: InteractIntent = input.intent === 'question' || input.intent === 'instruction' ? input.intent : 'practice';
  const sourceKey = source ? variantKey(source) : '';
  const rawIssues = (Array.isArray(input.issues) ? input.issues : [])
    .map(issueFrom)
    .filter((issue): issue is InteractIssue => issue !== null)
    // Un problema de corrección que no existe en el texto original es una invención.
    // Los de estilo pueden referirse a la variante propuesta, no al original.
    .filter((issue) => !sourceKey || issue.issueClass === 'style' || !issue.fragment || sourceKey.includes(variantKey(issue.fragment)))
    .slice(0, 8);
  const rawVariants = Array.isArray(input.variants) ? input.variants : [];
  const parsed = dedupeVariants(rawVariants
    .map(variantFrom)
    .filter((variant): variant is InteractVariant => variant !== null))
    .slice(0, INTERACT_MAX_VARIANTS);
  if (parsed.length === 0) throw new Error('La corrección no incluyó ninguna variante válida.');

  const unified = unifyEditClasses(parsed, rawIssues);
  const withUnresolved = unified.variants.map((variant) => {
    const unresolved = unresolvedIssues(variant, unified.issues);
    return unresolved.length ? { ...variant, unresolved } : variant;
  });
  // Se descartan las variantes que todavía conservan un error diagnosticado.
  const complete = withUnresolved.filter((variant) => !variant.unresolved);
  const variants = complete.length > 0 ? complete : withUnresolved;
  return { version: 2, intent, issues: unified.issues, variants };
}

function legacyCorrection(input: Record<string, unknown>): InteractCorrection | null {
  const corrected = nonEmptyString(input.corrected);
  if (!corrected) return null;
  const reasons = Array.isArray(input.reasons) ? input.reasons : [];
  const edits: InteractEdit[] = [];
  for (const reason of reasons) {
    if (!isRecord(reason)) continue;
    const original = nonEmptyString(reason.original)?.slice(0, 120) ?? '';
    const replacement = nonEmptyString(reason.suggestion)?.slice(0, 120) ?? '';
    const op: InteractEditOp | null = original && replacement ? 'replace' : replacement ? 'insert' : original ? 'delete' : null;
    if (!op) continue;
    if (op === 'replace' && original === replacement) continue;
    edits.push({
      op,
      original,
      replacement,
      kind: typeof reason.kind === 'string' && REASON_KINDS.has(reason.kind) ? reason.kind as InteractReasonKind : 'other',
      editClass: 'fix',
      why: nonEmptyString(reason.detail)?.slice(0, 160) ?? '',
    });
  }
  return {
    version: 2,
    intent: 'practice',
    issues: [],
    variants: [{
      id: 'clear',
      label: '简洁自然',
      text: corrected.slice(0, 600),
      pinyin: nonEmptyString(input.pinyin)?.slice(0, 600) ?? '',
      edits: edits.slice(0, INTERACT_MAX_EDITS),
    }],
  };
}

/** Acepta correcciones nuevas (v2) y las antiguas de una sola versión. */
export function normalizeInteractCorrection(input: unknown): InteractCorrection | null {
  if (!isRecord(input)) return null;
  if (Array.isArray(input.variants)) {
    try {
      return parseInteractCorrection(input);
    } catch {
      return null;
    }
  }
  return legacyCorrection(input);
}

export function parseInteractReply(input: unknown): InteractReply {
  if (!isRecord(input)) throw new Error('La respuesta llegó incompleta.');
  const zh = nonEmptyString(input.zh);
  if (!zh) throw new Error('La respuesta no incluyó texto en chino.');
  return {
    zh: zh.slice(0, 500),
    es: nonEmptyString(input.es)?.slice(0, 500) ?? '',
  };
}

export function isInteractTurn(value: unknown): value is InteractTurn {
  return isRecord(value)
    && typeof value.id === 'string'
    && typeof value.createdAt === 'string'
    && typeof value.input === 'string'
    && isInteractSeverity(value.severity)
    && (value.status === 'pending' || value.status === 'ready' || value.status === 'error');
}

function generationFrom(input: unknown): InteractGeneration | undefined {
  if (!isRecord(input)) return undefined;
  const generation: InteractGeneration = {
    ...(nonEmptyString(input.correctionModel) ? { correctionModel: nonEmptyString(input.correctionModel)!.slice(0, 120) } : {}),
    ...(nonEmptyString(input.replyModel) ? { replyModel: nonEmptyString(input.replyModel)!.slice(0, 120) } : {}),
    ...(nonEmptyString(input.replyVariantId) ? { replyVariantId: nonEmptyString(input.replyVariantId)!.slice(0, 40) } : {}),
    ...(nonEmptyString(input.regeneratedAt) ? { regeneratedAt: nonEmptyString(input.regeneratedAt)!.slice(0, 40) } : {}),
    ...(usageFrom(input.correctionUsage) ? { correctionUsage: usageFrom(input.correctionUsage) } : {}),
    ...(usageFrom(input.replyUsage) ? { replyUsage: usageFrom(input.replyUsage) } : {}),
  };
  return Object.keys(generation).length ? generation : undefined;
}

function usageFrom(input: unknown): InteractUsage | undefined {
  if (!isRecord(input)) return undefined;
  const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : undefined;
  const promptTokens = number(input.promptTokens);
  const completionTokens = number(input.completionTokens);
  const totalTokens = number(input.totalTokens) ?? (promptTokens !== undefined || completionTokens !== undefined ? (promptTokens ?? 0) + (completionTokens ?? 0) : undefined);
  const costUsd = typeof input.costUsd === 'number' && Number.isFinite(input.costUsd) ? Math.max(0, input.costUsd) : undefined;
  const usage: InteractUsage = {
    ...(promptTokens !== undefined ? { promptTokens } : {}),
    ...(completionTokens !== undefined ? { completionTokens } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
    ...(costUsd !== undefined ? { costUsd } : {}),
    ...(input.estimated === true ? { estimated: true } : {}),
  };
  return Object.keys(usage).length ? usage : undefined;
}

export function normalizeInteractTurn(value: unknown): InteractTurn | null {
  if (!isInteractTurn(value)) return null;
  const correction = value.correction ? normalizeInteractCorrection(value.correction) : null;
  return {
    ...value,
    status: value.status === 'pending' ? 'error' : value.status,
    error: value.status === 'pending' ? 'El turno quedó incompleto. Reintentá.' : value.error,
    correction: correction ?? undefined,
    generation: generationFrom(value.generation),
  };
}

export function normalizeInteractThread(input: unknown): InteractThread | null {
  if (!isRecord(input) || typeof input.id !== 'string') return null;
  const turns = Array.isArray(input.turns)
    ? input.turns.map(normalizeInteractTurn).filter((turn): turn is InteractTurn => turn !== null).slice(-200)
    : [];
  const createdAt = nonEmptyString(input.createdAt) ?? new Date().toISOString();
  return {
    version: 1,
    id: input.id,
    title: nonEmptyString(input.title) ?? 'Conversación',
    createdAt,
    updatedAt: nonEmptyString(input.updatedAt) ?? createdAt,
    severity: isInteractSeverity(input.severity) ? input.severity : 'normal',
    role: isInteractReplyRole(input.role) ? input.role : 'chat',
    turns,
    ...(typeof input.turnCount === 'number' && Number.isFinite(input.turnCount) ? { turnCount: Math.max(0, Math.trunc(input.turnCount)) } : {}),
    ...(typeof input.lastMessage === 'string' ? { lastMessage: input.lastMessage.slice(0, 160) } : {}),
  };
}
