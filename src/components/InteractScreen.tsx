import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { annotateDiff, diffText, isPunctuationOnly, maxVocabularyLength, tokenizeWithLayers, vocabularyWordsIn } from '../domain/interact-diff';
import {
  INTERACT_MAX_INPUT_CHARS,
  INTERACT_REASON_LABELS,
  INTERACT_ROLE_HINTS,
  INTERACT_ROLE_LABELS,
  INTERACT_SEVERITY_HINTS,
  INTERACT_SEVERITY_LABELS,
  interactThreadTitle,
  type InteractCorrection,
  type InteractReplyRole,
  type InteractSeverity,
  type InteractThread,
  type InteractUsage,
  type InteractTurn,
  type InteractVariant,
} from '../domain/interact';
import type { AiSecrets, AiSettings, WordRecord } from '../domain/enrichment';
import type { DictionaryIndex } from '../domain/models';
import { correctInteractSentence, replyInteract } from '../services/interact-ai';
import { deleteInteractReasonsForTurn, deleteInteractThread, getActiveThreadId, listInteractReasonLog, listInteractThreads, loadInteractThread, pruneInteractReasonLog, pruneOrphanInteractReasons, recordInteractReasons, saveInteractThread, setActiveThreadId, type InteractReasonLogEntry } from '../services/interact-storage';
import { TEXT_MODELS, getTextModel } from '../domain/text-models';
import { AiCollapsibleText } from './AiCollapsibleText';
import { UiIcon } from './UiIcon';

interface InteractScreenProps {
  records: WordRecord[];
  dictionary: DictionaryIndex;
  dueWords: ReadonlySet<string>;
  settings: AiSettings;
  secrets: AiSecrets;
  onBack(): void;
  onOpenWord(hanzi: string): void;
  onOpenSettings(): void;
}

const SEVERITIES: InteractSeverity[] = ['soft', 'normal', 'forensic'];
const ROLES: InteractReplyRole[] = ['chat', 'teacher', 'examiner'];

const EXAMPLES = [
  '我昨天去公园，天气很好，我们吃饭。',
  '我想学习中文，因为我很喜欢中国电影。',
  '解释“仇人”里的“仇”字，用有条理的逻辑推断。',
];

function errorMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : 'No se pudo completar el turno.';
}

function nowIso(): string {
  return new Date().toISOString();
}

function patchTurn(thread: InteractThread, turnId: string, patch: Partial<InteractTurn>): InteractThread {
  return {
    ...thread,
    updatedAt: nowIso(),
    turns: thread.turns.map((turn) => turn.id === turnId ? { ...turn, ...patch } : turn),
  };
}

function relativeDate(value: string): string {
  const elapsed = Math.max(0, Date.now() - Date.parse(value));
  const minutes = Math.floor(elapsed / 60_000);
  if (minutes < 1) return 'ahora';
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `hace ${hours} h`;
  const days = Math.floor(hours / 24);
  return days === 1 ? 'ayer' : `hace ${days} días`;
}

function variantFor(correction: InteractCorrection, selectedId: string | undefined): InteractVariant {
  return correction.variants.find((variant) => variant.id === selectedId) ?? correction.variants[0];
}

function editSymbol(edit: { op: string }): string {
  return edit.op === 'insert' ? '+' : edit.op === 'delete' ? '−' : '~';
}

function shorten(value: string, max = 32): string {
  const chars = Array.from(value);
  return chars.length > max ? `${chars.slice(0, max).join('')}…` : value;
}

const TOKEN_FORMAT = new Intl.NumberFormat('es', { notation: 'compact', maximumFractionDigits: 1 });
const COST_FORMAT = new Intl.NumberFormat('es', { style: 'currency', currency: 'USD', minimumFractionDigits: 4, maximumFractionDigits: 6 });

function usageLabel(usage: InteractUsage | undefined): string {
  if (!usage) return '';
  const tokens = usage.totalTokens ?? (usage.promptTokens ?? 0) + (usage.completionTokens ?? 0);
  const parts: string[] = [];
  if (tokens > 0) parts.push(`${TOKEN_FORMAT.format(tokens)} tk`);
  if (usage.costUsd !== undefined) parts.push(`${COST_FORMAT.format(usage.costUsd)}${usage.estimated ? ' est.' : ''}`);
  return parts.join(' · ');
}

export function InteractScreen({ records, dictionary, dueWords, settings, secrets, onBack, onOpenWord, onOpenSettings }: InteractScreenProps) {
  const [threads, setThreads] = useState<InteractThread[]>([]);
  const [thread, setThread] = useState<InteractThread | null>(null);
  const threadRef = useRef<InteractThread | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyQuery, setHistoryQuery] = useState('');
  const [input, setInput] = useState('');
  const [severity, setSeverity] = useState<InteractSeverity>('normal');
  const [role, setRole] = useState<InteractReplyRole>('chat');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [reasonLog, setReasonLog] = useState<InteractReasonLogEntry[]>([]);
  const [translations, setTranslations] = useState<Set<string>>(() => new Set());
  const [selectedVariants, setSelectedVariants] = useState<Record<string, string>>({});
  const [openWhy, setOpenWhy] = useState<Set<string>>(() => new Set());
  const [linkedEdit, setLinkedEdit] = useState<string | null>(null);
  const [regenTurnId, setRegenTurnId] = useState<string | null>(null);
  const [regenScope, setRegenScope] = useState<'all' | 'reply'>('all');
  const [regenCorrectionModel, setRegenCorrectionModel] = useState('');
  const [regenReplyModel, setRegenReplyModel] = useState('');
  const [regenError, setRegenError] = useState('');
  const [regeneratingTurnId, setRegeneratingTurnId] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const historyButtonRef = useRef<HTMLButtonElement>(null);
  const historySearchRef = useRef<HTMLInputElement>(null);
  const wasHistoryOpenRef = useRef(false);
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  const hasApiKey = Boolean(secrets.openRouterApiKey.trim());

  const knownWords = useMemo(
    () => new Set(records.filter((record) => record.collectionStatus === 'active').map((record) => record.word.trim()).filter(Boolean)),
    [records],
  );
  const vocabularyLength = useMemo(() => maxVocabularyLength(knownWords), [knownWords]);
  const dictionaryWords = useMemo(() => new Set(dictionary.keys()), [dictionary]);
  const dictionaryLength = useMemo(() => maxVocabularyLength(dictionaryWords), [dictionaryWords]);

  const patterns = useMemo(() => {
    const since = Date.now() - 30 * 86_400_000;
    const seen = new Set<string>();
    const counts = new Map<string, number>();
    for (const entry of reasonLog) {
      if (Date.parse(entry.createdAt) < since) continue;
      const key = `${entry.turnId}:${entry.kind}:${entry.title}`;
      if (seen.has(key)) continue;
      seen.add(key);
      counts.set(entry.kind, (counts.get(entry.kind) ?? 0) + 1);
    }
    return [...counts.entries()]
      .filter(([, count]) => count >= 3)
      .sort((left, right) => right[1] - left[1])
      .slice(0, 2)
      .map(([kind, count]) => ({ label: INTERACT_REASON_LABELS[kind as keyof typeof INTERACT_REASON_LABELS] ?? 'Patrón', count }));
  }, [reasonLog]);

  const visibleThreads = useMemo(() => {
    const query = historyQuery.trim().toLowerCase();
    if (!query) return threads;
    return threads.filter((item) => item.title.toLowerCase().includes(query) || (item.lastMessage ?? '').toLowerCase().includes(query));
  }, [threads, historyQuery]);
  const currentIndex = threads.findIndex((item) => item.id === thread?.id);
  const historyUsage = useMemo(() => threads.reduce((total, item) => ({
    tokens: total.tokens + (item.tokens ?? 0),
    costUsd: total.costUsd + (item.costUsd ?? 0),
    estimated: total.estimated || item.estimatedCost === true,
  }), { tokens: 0, costUsd: 0, estimated: false }), [threads]);

  function commit(next: InteractThread) {
    threadRef.current = next;
    setThread(next);
    setActiveThreadId(next.id);
    saveChainRef.current = saveChainRef.current
      .then(() => saveInteractThread(next))
      .catch((reason: unknown) => {
        console.warn('[Mo Reader] No se pudo guardar Interact.', reason);
        setNotice(reason instanceof Error ? `No se pudo guardar la conversación: ${reason.message}` : 'No se pudo guardar la conversación.');
      });
  }

  function refreshThreads() {
    void listInteractThreads().then(setThreads).catch((reason: unknown) => {
      setNotice(reason instanceof Error ? reason.message : 'No se pudieron leer las conversaciones guardadas.');
    });
  }

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const list = await listInteractThreads();
        if (cancelled) return;
        setThreads(list);
        const activeId = getActiveThreadId();
        const target = list.find((item) => item.id === activeId) ?? list[0];
        if (!target || (target.turnCount ?? target.turns.length) === 0) return;
        const full = await loadInteractThread(target.id);
        if (cancelled || !full) return;
        threadRef.current = full;
        setThread(full);
        setSeverity(full.severity);
        setRole(full.role);
        setActiveThreadId(full.id);
      } catch (reason) {
        if (!cancelled) setNotice(reason instanceof Error ? reason.message : 'No se pudieron leer las conversaciones guardadas.');
      }
    })();
    void pruneOrphanInteractReasons().then(() => pruneInteractReasonLog(90)).then(() => listInteractReasonLog()).then(setReasonLog).catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end', behavior: busy ? 'smooth' : 'auto' });
  }, [thread?.updatedAt, thread?.turns.length, busy]);

  useEffect(() => {
    if (historyOpen) {
      wasHistoryOpenRef.current = true;
      historySearchRef.current?.focus();
    } else if (wasHistoryOpenRef.current) {
      wasHistoryOpenRef.current = false;
      historyButtonRef.current?.focus();
    }
  }, [historyOpen]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = Boolean(target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable));
      if (event.key === 'Escape') {
        if (regenTurnId) { event.preventDefault(); closeRegenerate(); return; }
        if (historyOpen) { event.preventDefault(); setHistoryOpen(false); return; }
      }
      if (typing) return;
      if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        event.preventDefault();
        moveThread(event.key === 'ArrowUp' ? -1 : 1);
        return;
      }
      if (!historyOpen) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const items = Array.from(document.querySelectorAll<HTMLButtonElement>('.interact-history-item'));
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        if (index >= 0) {
          event.preventDefault();
          const next = Math.min(Math.max(index + (event.key === 'ArrowDown' ? 1 : -1), 0), items.length - 1);
          items[next]?.focus();
        }
        return;
      }
      if (event.key === 'Home') { event.preventDefault(); void goThread(0); }
      if (event.key === 'End') { event.preventDefault(); void goThread(threads.length - 1); }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [historyOpen, threads, currentIndex, regenTurnId, busy]);

  function resetConversation() {
    threadRef.current = null;
    setThread(null);
    setInput('');
    setNotice('');
    setHistoryOpen(false);
    setHistoryQuery('');
    setSelectedVariants({});
    setOpenWhy(new Set());
    setLinkedEdit(null);
    setActiveThreadId(null);
  }

  async function openThread(meta: InteractThread) {
    setHistoryOpen(false);
    setNotice('');
    try {
      const next = (meta.turnCount ?? meta.turns.length) > 0 ? await loadInteractThread(meta.id) : meta;
      if (!next) {
        setNotice('No se pudo abrir la conversación guardada.');
        return;
      }
      threadRef.current = next;
      setThread(next);
      setSeverity(next.severity);
      setRole(next.role);
      setSelectedVariants({});
      setOpenWhy(new Set());
      setActiveThreadId(next.id);
    } catch (reason) {
      setNotice(errorMessage(reason));
    }
  }

  async function goThread(index: number) {
    if (!threads.length) return;
    const target = threads[Math.min(Math.max(index, 0), threads.length - 1)];
    if (target) await openThread(target);
  }

  function moveThread(delta: number) {
    const base = currentIndex >= 0 ? currentIndex : 0;
    void goThread(base + delta);
  }

  async function removeThread(id: string) {
    if (typeof window !== 'undefined' && !window.confirm('¿Borrar esta conversación?')) return;
    try {
      await deleteInteractThread(id);
      if (threadRef.current?.id === id) resetConversation();
      refreshThreads();
    } catch (reason) {
      setNotice(errorMessage(reason));
    }
  }

  async function runTurn(base: InteractThread, turnId: string, text: string, turnSeverity: InteractSeverity, turnRole: InteractReplyRole, history: Array<{ input: string; reply: string }>) {
    setBusy(true);
    setNotice('');
    try {
      const corrected = await correctInteractSentence(text, turnSeverity, settings, secrets);
      const correction = corrected.value;
      if (threadRef.current?.id === base.id) {
        commit(patchTurn(threadRef.current, turnId, {
          correction,
          status: 'ready',
          generation: { ...(threadRef.current.turns.find((turn) => turn.id === turnId)?.generation ?? {}), correctionModel: corrected.model, correctionUsage: corrected.usage },
        }));
      }
      const variant = variantFor(correction, undefined);
      void recordInteractReasons(base.id, turnId, variant.edits.map((edit) => ({
        kind: edit.kind,
        title: edit.why || INTERACT_REASON_LABELS[edit.kind],
        detail: edit.why,
        original: edit.original,
        suggestion: edit.replacement,
      })))
        .then(() => listInteractReasonLog().then(setReasonLog))
        .catch(() => undefined);

      const replied = await replyInteract(text, variant.text, history, turnRole, settings, secrets);
      if (threadRef.current?.id === base.id) {
        commit(patchTurn(threadRef.current, turnId, {
          reply: replied.value,
          generation: { ...(threadRef.current.turns.find((turn) => turn.id === turnId)?.generation ?? {}), replyModel: replied.model, replyVariantId: variant.id, replyUsage: replied.usage },
        }));
      }
    } catch (reason) {
      if (threadRef.current?.id === base.id) {
        commit(patchTurn(threadRef.current, turnId, { status: 'error', error: errorMessage(reason) }));
      }
    } finally {
      setBusy(false);
      refreshThreads();
    }
  }

  function send() {
    const text = input.trim();
    if (!text || busy || !hasApiKey) return;

    const createdAt = nowIso();
    const turn: InteractTurn = {
      id: crypto.randomUUID(),
      createdAt,
      input: text,
      severity,
      status: 'pending',
    };
    const base: InteractThread = threadRef.current
      ? { ...threadRef.current, severity, role, updatedAt: createdAt, turns: [...threadRef.current.turns, turn] }
      : {
        version: 1,
        id: crypto.randomUUID(),
        title: interactThreadTitle(text),
        createdAt,
        updatedAt: createdAt,
        severity,
        role,
        turns: [turn],
      };
    const history = base.turns
      .filter((item) => item.reply && item.id !== turn.id)
      .map((item) => ({ input: item.input, reply: item.reply?.zh ?? '' }))
      .filter((item) => item.reply);

    commit(base);
    setInput('');
    void runTurn(base, turn.id, text, severity, role, history);
  }

  function retry(turn: InteractTurn) {
    const current = threadRef.current;
    if (!current || busy) return;
    if (turn.correction) {
      void retryReply(turn, turn.correction);
      return;
    }
    const history = current.turns
      .filter((item) => item.reply && item.id !== turn.id)
      .map((item) => ({ input: item.input, reply: item.reply?.zh ?? '' }))
      .filter((item) => item.reply);
    const next = patchTurn(current, turn.id, { status: 'pending', error: undefined, correction: undefined, reply: undefined });
    commit(next);
    void runTurn(next, turn.id, turn.input, turn.severity, current.role, history);
  }

  // Si la corrección ya llegó y solo falló la respuesta, no se vuelve a pagar
  // la corrección: se reintenta únicamente el rol conversacional.
  async function retryReply(turn: InteractTurn, correction: InteractCorrection) {
    const current = threadRef.current;
    if (!current) return;
    const variant = variantFor(correction, selectedVariants[turn.id]);
    const history = current.turns
      .filter((item) => item.reply && item.id !== turn.id)
      .map((item) => ({ input: item.input, reply: item.reply?.zh ?? '' }))
      .filter((item) => item.reply);
    commit(patchTurn(current, turn.id, { status: 'pending', error: undefined, reply: undefined }));
    setBusy(true);
    setNotice('');
    try {
      const replied = await replyInteract(turn.input, variant.text, history, current.role, settings, secrets);
      if (threadRef.current?.id === current.id) {
        commit(patchTurn(threadRef.current, turn.id, {
          reply: replied.value,
          status: 'ready',
          generation: { ...(threadRef.current.turns.find((item) => item.id === turn.id)?.generation ?? turn.generation ?? {}), replyModel: replied.model, replyVariantId: variant.id, replyUsage: replied.usage },
        }));
      }
    } catch (reason) {
      if (threadRef.current?.id === current.id) {
        commit(patchTurn(threadRef.current, turn.id, { status: 'error', error: errorMessage(reason) }));
      }
    } finally {
      setBusy(false);
      refreshThreads();
    }
  }

  function modelLabel(id: string | undefined): string {
    if (!id) return '';
    return getTextModel(id)?.label.split(' · ')[0] ?? id;
  }

  function openRegenerate(turn: InteractTurn, scope: 'all' | 'reply' = 'all') {
    if (busy) return;
    const fallbackCorrection = settings.openRouterContextModel || settings.openRouterWordModel || TEXT_MODELS[0].id;
    const fallbackReply = settings.openRouterWordModel || settings.openRouterContextModel || TEXT_MODELS[0].id;
    setRegenTurnId(turn.id);
    setRegenScope(scope);
    setRegenCorrectionModel(turn.generation?.correctionModel || fallbackCorrection);
    setRegenReplyModel(turn.generation?.replyModel || fallbackReply);
    setRegenError('');
  }

  function closeRegenerate() {
    if (busy) return;
    setRegenTurnId(null);
    setRegenError('');
  }

  async function regenerate() {
    const current = threadRef.current;
    const turn = current?.turns.find((item) => item.id === regenTurnId);
    if (!current || !turn || busy) return;
    const scope = regenScope;
    const correctionModel = regenCorrectionModel;
    const replyModel = regenReplyModel;
    // La dureza y el rol visibles mandan: si cambiaste a Forense o a Examinador,
    // la regeneración usa eso y actualiza el turno.
    const turnSeverity = severity;
    const turnRole = role;
    if (!replyModel || (scope === 'all' && !correctionModel)) return;

    setBusy(true);
    setRegeneratingTurnId(turn.id);
    setRegenError('');
    setNotice('');
    try {
      let correction = turn.correction;
      let correctionModelUsed = turn.generation?.correctionModel;
      let correctionUsageUsed = turn.generation?.correctionUsage;
      if (scope === 'all' || !correction) {
        const corrected = await correctInteractSentence(turn.input, turnSeverity, settings, secrets, { model: correctionModel });
        if (threadRef.current?.id !== current.id) return;
        correction = corrected.value;
        correctionModelUsed = corrected.model;
        correctionUsageUsed = corrected.usage;
      }
      if (!correction) throw new Error('No hay una corrección para generar la respuesta.');

      const variantId = scope === 'reply' ? selectedVariants[turn.id] : undefined;
      const variant = variantFor(correction, variantId);
      const history = current.turns
        .filter((item) => item.reply && item.id !== turn.id)
        .map((item) => ({ input: item.input, reply: item.reply?.zh ?? '' }))
        .filter((item) => item.reply);
      const replied = await replyInteract(turn.input, variant.text, history, turnRole, settings, secrets, { model: replyModel });
      if (threadRef.current?.id !== current.id) return;

      // Se reemplaza recién cuando ambos roles terminaron: si algo falla, el
      // resultado anterior queda intacto.
      const base = threadRef.current.role === turnRole ? threadRef.current : { ...threadRef.current, role: turnRole };
      commit(patchTurn(base, turn.id, {
        correction,
        reply: replied.value,
        severity: scope === 'all' || !turn.correction ? turnSeverity : turn.severity,
        status: 'ready',
        error: undefined,
        generation: {
          ...(turn.generation ?? {}),
          correctionModel: correctionModelUsed,
          replyModel: replied.model,
          replyVariantId: variant.id,
          correctionUsage: correctionUsageUsed,
          replyUsage: replied.usage,
          regeneratedAt: nowIso(),
        },
      }));

      if (scope === 'all' || !turn.correction) {
        const first = variantFor(correction, undefined);
        setSelectedVariants((values) => ({ ...values, [turn.id]: first.id }));
        await deleteInteractReasonsForTurn(turn.id).catch(() => undefined);
        await recordInteractReasons(current.id, turn.id, first.edits.map((edit) => ({
          kind: edit.kind,
          title: edit.why || INTERACT_REASON_LABELS[edit.kind],
          detail: edit.why,
          original: edit.original,
          suggestion: edit.replacement,
        }))).catch(() => undefined);
        void listInteractReasonLog().then(setReasonLog).catch(() => undefined);
      }
      setRegenTurnId(null);
    } catch (reason) {
      setRegenError(errorMessage(reason));
    } finally {
      setBusy(false);
      setRegeneratingTurnId(null);
      refreshThreads();
    }
  }

  function toggleTranslation(turnId: string) {
    setTranslations((current) => {
      const next = new Set(current);
      if (next.has(turnId)) next.delete(turnId);
      else next.add(turnId);
      return next;
    });
  }

  function toggleWhy(turnId: string) {
    setOpenWhy((current) => {
      const next = new Set(current);
      if (next.has(turnId)) next.delete(turnId);
      else next.add(turnId);
      return next;
    });
  }

  function selectVariant(turnId: string, variantId: string) {
    setSelectedVariants((current) => ({ ...current, [turnId]: variantId }));
    setLinkedEdit(null);
  }

  function renderChinese(text: string, keyPrefix: string): ReactNode {
    const tokens = tokenizeWithLayers(text, knownWords, dictionaryWords, vocabularyLength, dictionaryLength);
    return tokens.map((token, index) => {
      if (!token.inDictionary && !token.known) return <span key={`${keyPrefix}:${index}`}>{token.text}</span>;
      const saved = token.known;
      return (
        <button
          key={`${keyPrefix}:${index}`}
          type="button"
          lang="zh-CN"
          className={`interact-word${saved ? '' : ' is-dictionary'}${saved && dueWords.has(token.text) ? ' is-due' : ''}`}
          onClick={() => onOpenWord(token.text)}
          title={saved ? 'Palabra de tu colección' : 'Palabra del diccionario'}
        >{token.text}</button>
      );
    });
  }

  function renderCorrection(turn: InteractTurn, correction: InteractCorrection) {
    const turnId = turn.id;
    const input = turn.input;
    const severityLevel = turn.severity;
    const variant = variantFor(correction, selectedVariants[turnId]);
    const annotated = annotateDiff(diffText(input, variant.text), variant.edits);
    const used = new Set<number>();
    for (const segment of annotated) {
      if (segment.kind !== 'equal' && segment.editIndex !== null) used.add(segment.editIndex);
    }
    const visibleEdits = variant.edits
      .map((edit, index) => ({ edit, index }))
      .filter(({ index }) => used.has(index))
      // Un punto o una coma no son una corrección que valga la pena explicar.
      .filter(({ edit }) => !(isPunctuationOnly(edit.original) && isPunctuationOnly(edit.replacement)));
    const meaningfulChanges = annotated.some((segment) => segment.kind !== 'equal' && !isPunctuationOnly(segment.text));
    const fixCount = visibleEdits.filter(({ edit }) => edit.editClass === 'fix').length;
    const styleCount = visibleEdits.length - fixCount;
    const whyOpen = openWhy.has(turnId);
    const variantId = variant.id;

    return (
      <div className="interact-bubble interact-bubble-correction">
        <div className="interact-role-row">
          <span className="interact-role">Corrección</span>
          <span className="interact-severity-chip">{INTERACT_SEVERITY_LABELS[severityLevel]}</span>
          <div className="interact-card-actions">
            <button type="button" className="interact-icon-button" onClick={() => openRegenerate(turn)} disabled={busy} aria-label="Regenerar turno" title="Regenerar turno"><UiIcon name="replay"/></button>
            <button type="button" className="interact-icon-button" onClick={() => void navigator.clipboard?.writeText(variant.text).catch(() => undefined)} aria-label="Copiar oración corregida" title="Copiar oración corregida"><UiIcon name="copy"/></button>
          </div>
        </div>

        {correction.variants.length > 1 && (
          <div className="interact-variants" role="group" aria-label="Estilo de la corrección">
            {correction.variants.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={item.id === variantId}
                className={item.id === variantId ? 'active' : ''}
                onClick={() => selectVariant(turnId, item.id)}
              >{item.label}</button>
            ))}
          </div>
        )}

        {variant.unresolved?.length ? (
          <p className="interact-warning" role="status">Esta variante todavía conserva: {variant.unresolved.join(' · ')}</p>
        ) : null}

        <div className="interact-corrected" lang="zh-CN">
          {annotated.map((segment, index) => {
            if (segment.kind === 'delete') return null;
            if (segment.kind === 'insert') {
              if (isPunctuationOnly(segment.text)) return <span key={`${turnId}:seg:${index}`}>{segment.text}</span>;
              if (segment.editIndex === null) {
                return <mark key={`${turnId}:seg:${index}`} className="interact-mark is-unexplained">{segment.text}</mark>;
              }
              const key = `${turnId}:${segment.editIndex}`;
              return (
                <mark
                  key={`${turnId}:seg:${index}`}
                  className={`interact-mark kind-${segment.reasonKind ?? 'other'} ${segment.editClass === 'style' ? 'is-style' : 'is-fix'}${linkedEdit === key ? ' is-linked' : ''}`}
                  onMouseEnter={() => setLinkedEdit(key)}
                  onMouseLeave={() => setLinkedEdit(null)}
                  onClick={() => { setLinkedEdit(key); if (!whyOpen) toggleWhy(turnId); }}
                >{segment.text}</mark>
              );
            }
            return <span key={`${turnId}:seg:${index}`}>{segment.text}</span>;
          })}
        </div>

        {variant.pinyin && <p className="interact-pinyin">{variant.pinyin}</p>}

        {visibleEdits.length === 0 ? (
          <p className="interact-ok">{meaningfulChanges ? 'Hay cambios sin explicación del modelo.' : 'Sin cambios: la variante es igual a tu texto.'}</p>
        ) : (
          <div className={`interact-why${whyOpen ? ' is-open' : ''}`}>
            <button type="button" className="interact-why-toggle" aria-expanded={whyOpen} onClick={() => toggleWhy(turnId)}>
              <span>{fixCount} corrección{fixCount === 1 ? '' : 'es'}{styleCount > 0 ? ` · ${styleCount} estilo${styleCount === 1 ? '' : 's'}` : ''}</span>
              <span className="interact-why-action">{whyOpen ? 'Ocultar' : 'Por qué'}</span>
            </button>
            <div className="interact-why-body">
              <ul className="interact-why-list">
                {visibleEdits.map(({ edit, index }) => {
                  const key = `${turnId}:${index}`;
                  return (
                    <li
                      key={key}
                      className={linkedEdit === key ? 'is-linked' : ''}
                      onMouseEnter={() => setLinkedEdit(key)}
                      onMouseLeave={() => setLinkedEdit(null)}
                    >
                      <span className={`interact-kind kind-${edit.kind}`}>{INTERACT_REASON_LABELS[edit.kind]}</span>
                      <span className="interact-edit" lang="zh-CN">
                        <b aria-hidden="true">{editSymbol(edit)}</b>
                        {edit.op === 'replace'
                          ? <><del title={edit.original}>{shorten(edit.original)}</del><span aria-hidden="true">›</span><ins title={edit.replacement}>{shorten(edit.replacement)}</ins></>
                          : <span title={edit.op === 'insert' ? edit.replacement : edit.original}>{shorten(edit.op === 'insert' ? edit.replacement : edit.original)}</span>}
                      </span>
                      <span className="interact-why-text">{edit.why}</span>
                      <span className={`interact-edit-class ${edit.editClass}`}>{edit.editClass === 'style' ? 'estilo' : 'corrección'}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        )}
      </div>
    );
  }

  const activeThread = thread;
  const lastTurn = activeThread?.turns[activeThread.turns.length - 1];
  const drafting = busy && lastTurn?.status === 'pending' && !lastTurn.correction;

  return (
    <section className="interact-screen" aria-labelledby="interact-title">
      <header className="interact-header">
        <button className="icon-button" type="button" onClick={onBack} aria-label="Volver">‹</button>
        <div className="interact-heading">
          <p className="eyebrow">INTERACT</p>
          <h1 id="interact-title">Escribir y conversar</h1>
        </div>
        <div className="interact-header-actions">
          <button ref={historyButtonRef} className="icon-button icon-with-svg" type="button" onClick={() => setHistoryOpen((open) => { if (!open) refreshThreads(); return !open; })} aria-label="Conversaciones guardadas" aria-expanded={historyOpen} aria-controls="interact-history"><UiIcon name="layers"/></button>
          <button className="icon-button icon-with-svg" type="button" onClick={resetConversation} aria-label="Nueva conversación"><UiIcon name="chat"/></button>
          <button className="icon-button icon-with-svg" type="button" onClick={onOpenSettings} aria-label="Configurar IA"><UiIcon name="settings"/></button>
        </div>
      </header>

      {historyOpen && (
        <div className="interact-history" id="interact-history" role="dialog" aria-labelledby="interact-history-title">
          <div className="interact-history-head">
            <strong id="interact-history-title">Conversaciones{threads.length ? ` · ${threads.length}` : ''}</strong>
            <div className="interact-history-tools">
              <button type="button" onClick={() => void goThread(0)} disabled={!threads.length} title="Más reciente (Home)">Reciente</button>
              <button type="button" onClick={() => void goThread(threads.length - 1)} disabled={!threads.length} title="Más antigua (End)">Antigua</button>
              <button type="button" onClick={() => { resetConversation(); setHistoryOpen(false); }}>Nueva</button>
            </div>
          </div>
          <input
            ref={historySearchRef}
            className="interact-history-search"
            type="search"
            value={historyQuery}
            onChange={(event) => setHistoryQuery(event.currentTarget.value)}
            placeholder="Buscar por título o último mensaje"
            aria-label="Buscar conversación"
          />
          {historyUsage.tokens > 0 && (
            <p className="interact-history-usage">Uso: {TOKEN_FORMAT.format(historyUsage.tokens)} tk · {COST_FORMAT.format(historyUsage.costUsd)}{historyUsage.estimated ? ' est.' : ''}</p>
          )}
          {visibleThreads.length === 0 ? (
            <p className="interact-history-empty">{threads.length === 0 ? 'Todavía no hay conversaciones guardadas.' : 'Sin resultados para esa búsqueda.'}</p>
          ) : (
            <ul>
              {visibleThreads.map((item) => (
                <li key={item.id}>
                  <button type="button" className={`interact-history-item${item.id === activeThread?.id ? ' active' : ''}`} aria-current={item.id === activeThread?.id ? 'true' : undefined} onClick={() => void openThread(item)}>
                    <strong lang="zh-CN">{item.title}</strong>
                    <small>{item.turnCount ?? item.turns.length} turno{(item.turnCount ?? item.turns.length) === 1 ? '' : 's'} · {relativeDate(item.updatedAt)}{item.tokens ? ` · ${TOKEN_FORMAT.format(item.tokens)} tk` : ''}{item.costUsd ? ` · ${COST_FORMAT.format(item.costUsd)}` : ''}</small>
                    {item.lastMessage && <span className="interact-history-preview" lang="zh-CN">{item.lastMessage}</span>}
                  </button>
                  <button type="button" className="interact-history-delete" onClick={() => void removeThread(item.id)} aria-label={`Borrar ${item.title}`}>×</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {!hasApiKey && (
        <div className="interact-setup" role="status">
          <span>Interact necesita la API key de OpenRouter para corregir y conversar.</span>
          <button type="button" onClick={onOpenSettings}>Abrir IA y voz</button>
        </div>
      )}

      <p className="sr-only" aria-live="polite">{busy ? 'Generando…' : lastTurn?.status === 'ready' ? 'Turno listo' : ''}</p>

      {patterns.length > 0 && (
        <div className="interact-patterns" role="status">
          <span>Patrón repetido (30 días)</span>
          {patterns.map((pattern) => <span className="interact-pattern" key={pattern.label}>{pattern.label} · {pattern.count}</span>)}
        </div>
      )}

      <div className="interact-messages">
        {!activeThread && (
          <div className="interact-empty">
            <span className="welcome-icon" lang="zh-CN">说</span>
            <h2>Escribí una oración en chino</h2>
            <p>Vas a ver hasta cuatro formas de decirla y, sobre el texto, qué se agregó o cambió. La conversación responde según el rol que elijas.</p>
            <div className="interact-examples">
              {EXAMPLES.map((example) => (
                <button type="button" key={example} lang="zh-CN" onClick={() => setInput(example)}>{example}</button>
              ))}
            </div>
          </div>
        )}

        {activeThread?.turns.map((turn) => {
          const translationOpen = translations.has(turn.id);
          const words = turn.reply ? vocabularyWordsIn(turn.reply.zh, knownWords, vocabularyLength) : [];
          return (
            <article className="interact-turn" key={turn.id}>
              <div className="interact-bubble interact-bubble-user">
                <span className="interact-role">Vos</span>
                <p lang="zh-CN">{turn.input}</p>
              </div>

              {regeneratingTurnId === turn.id && (
                <p className="interact-generation is-busy" role="status">Regenerando…</p>
              )}

              {turn.correction ? renderCorrection(turn, turn.correction) : turn.status === 'pending' ? (
                <div className="interact-bubble interact-bubble-correction is-loading" role="status">
                  <span className="interact-role">Corrección</span>
                  <p>{drafting ? 'Analizando la oración…' : 'Esperando la respuesta…'}</p>
                </div>
              ) : null}

              {turn.reply ? (
                <div className="interact-bubble interact-bubble-reply">
                  <div className="interact-role-row">
                    <span className="interact-role">Conversación</span>
                    <button type="button" className="interact-translate" aria-pressed={translationOpen} onClick={() => toggleTranslation(turn.id)}>ES</button>
                  </div>
                  <AiCollapsibleText lines={4} className="interact-reply-zh">
                    <span lang="zh-CN">{renderChinese(turn.reply.zh, `${turn.id}:reply`)}</span>
                  </AiCollapsibleText>
                  {words.length > 0 && (
                    <div className="interact-word-chips" aria-label="Palabras de tu biblioteca en esta respuesta">
                      {words.slice(0, 8).map((word) => (
                        <button key={word} type="button" lang="zh-CN" onClick={() => onOpenWord(word)}>{word}</button>
                      ))}
                    </div>
                  )}
                  {translationOpen && turn.reply.es && (
                    <AiCollapsibleText lines={3} className="interact-reply-es">
                      <span>{turn.reply.es}</span>
                    </AiCollapsibleText>
                  )}
                  {translationOpen && !turn.reply.es && <p className="interact-note">Sin traducción disponible.</p>}
                </div>
              ) : turn.correction && busy && turn.id === lastTurn?.id ? (
                <div className="interact-bubble interact-bubble-reply is-loading" role="status">
                  <span className="interact-role">Conversación</span>
                  <p>Pensando la respuesta…</p>
                </div>
              ) : null}

              {turn.status === 'error' && (
                <div className="interact-bubble interact-bubble-error" role="alert">
                  <span className="interact-role">Error</span>
                  <p>{turn.error ?? 'No se pudo completar el turno.'}</p>
                  <button type="button" onClick={() => retry(turn)} disabled={busy}>Reintentar</button>
                  <button type="button" onClick={() => openRegenerate(turn)} disabled={busy}>Regenerar</button>
                </div>
              )}

              {turn.generation && (turn.generation.correctionModel || turn.generation.replyModel) && (
                <p className="interact-generation">
                  {turn.generation.correctionModel && <span title={`Corrección: ${getTextModel(turn.generation.correctionModel)?.label ?? turn.generation.correctionModel}`}>C: {modelLabel(turn.generation.correctionModel)}{usageLabel(turn.generation.correctionUsage) ? ` · ${usageLabel(turn.generation.correctionUsage)}` : ''}</span>}
                  {turn.generation.replyModel && <span title={`Respuesta: ${getTextModel(turn.generation.replyModel)?.label ?? turn.generation.replyModel}`}>R: {modelLabel(turn.generation.replyModel)}{usageLabel(turn.generation.replyUsage) ? ` · ${usageLabel(turn.generation.replyUsage)}` : ''}</span>}
                  {turn.generation.regeneratedAt && <span>regenerado</span>}
                </p>
              )}
            </article>
          );
        })}
        <div ref={bottomRef} />
      </div>

      <div className="interact-controls">
        <div className="interact-chip-row" role="group" aria-label="Dureza de la corrección">
          <span className="interact-chip-label">Corrección</span>
          {SEVERITIES.map((option) => (
            <button
              key={option}
              type="button"
              className={severity === option ? 'active' : ''}
              aria-pressed={severity === option}
              title={INTERACT_SEVERITY_HINTS[option]}
              onClick={() => {
                setSeverity(option);
                if (threadRef.current) commit({ ...threadRef.current, severity: option });
              }}
            >{INTERACT_SEVERITY_LABELS[option]}</button>
          ))}
        </div>
        <div className="interact-chip-row" role="group" aria-label="Rol de la respuesta">
          <span className="interact-chip-label">Respuesta</span>
          {ROLES.map((option) => (
            <button
              key={option}
              type="button"
              className={role === option ? 'active' : ''}
              aria-pressed={role === option}
              title={INTERACT_ROLE_HINTS[option]}
              onClick={() => {
                setRole(option);
                if (threadRef.current) commit({ ...threadRef.current, role: option });
              }}
            >{INTERACT_ROLE_LABELS[option]}</button>
          ))}
        </div>
        <form className="interact-composer" onSubmit={(event) => { event.preventDefault(); send(); }}>
          <textarea
            value={input}
            rows={2}
            maxLength={INTERACT_MAX_INPUT_CHARS}
            placeholder={hasApiKey ? 'Escribí en chino y Enter para enviar…' : 'Configurá OpenRouter para empezar'}
            aria-label="Oración en chino"
            lang="zh-CN"
            onChange={(event) => setInput(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                send();
              }
            }}
          />
          <div className="interact-composer-bar">
            <span className={`interact-counter${input.length > INTERACT_MAX_INPUT_CHARS - 40 ? ' is-near' : ''}`}>{input.length}/{INTERACT_MAX_INPUT_CHARS}</span>
            <button type="submit" className="primary-action interact-send" disabled={busy || !input.trim() || !hasApiKey}>{busy ? '…' : 'Enviar'}</button>
          </div>
        </form>
        {notice && <p className="interact-notice" role="alert">{notice}</p>}
      </div>

      {regenTurnId && (
        <div className="interact-regen-backdrop" role="presentation" onClick={closeRegenerate}>
          <section className="interact-regen" role="dialog" aria-modal="true" aria-labelledby="interact-regen-title" onClick={(event) => event.stopPropagation()}>
            <header className="interact-regen-head">
              <div><p className="eyebrow">REGENERAR</p><h2 id="interact-regen-title">Turno</h2></div>
              <button type="button" className="interact-regen-close" onClick={closeRegenerate} disabled={busy} aria-label="Cerrar">×</button>
            </header>

            <label>Modelo de corrección
              <select
                autoFocus
                value={regenCorrectionModel}
                disabled={busy || regenScope === 'reply'}
                onChange={(event) => setRegenCorrectionModel(event.currentTarget.value)}
              >
                {TEXT_MODELS.map((model) => <option key={model.id} value={model.id}>{model.label}</option>)}
              </select>
              <small>{getTextModel(regenCorrectionModel)?.note ?? ''}</small>
            </label>

            <label>Modelo de respuesta
              <select value={regenReplyModel} disabled={busy} onChange={(event) => setRegenReplyModel(event.currentTarget.value)}>
                {TEXT_MODELS.map((model) => <option key={model.id} value={model.id}>{model.label}</option>)}
              </select>
              <small>{getTextModel(regenReplyModel)?.note ?? ''}</small>
            </label>

            <div className="interact-regen-scope" role="radiogroup" aria-label="Alcance de la regeneración">
              <button type="button" role="radio" aria-checked={regenScope === 'all'} className={regenScope === 'all' ? 'active' : ''} onClick={() => setRegenScope('all')} disabled={busy}>Corrección + respuesta</button>
              <button type="button" role="radio" aria-checked={regenScope === 'reply'} className={regenScope === 'reply' ? 'active' : ''} onClick={() => setRegenScope('reply')} disabled={busy}>Solo respuesta</button>
            </div>

            <p className="interact-regen-context">Dureza: <strong>{INTERACT_SEVERITY_LABELS[severity]}</strong> · Rol: <strong>{INTERACT_ROLE_LABELS[role]}</strong></p>
            <p className="interact-regen-note">Un modelo elegido a mano no usa respaldo. Si falla, se conserva el resultado anterior.</p>
            {regenError && <p className="interact-regen-error" role="alert">{regenError}</p>}

            <div className="interact-regen-actions">
              <button type="button" onClick={closeRegenerate} disabled={busy}>Cancelar</button>
              <button type="button" className="primary-action" onClick={() => void regenerate()} disabled={busy || !regenReplyModel || (regenScope === 'all' && !regenCorrectionModel)}>{busy ? 'Regenerando…' : 'Regenerar'}</button>
            </div>
          </section>
        </div>
      )}
    </section>
  );
}
