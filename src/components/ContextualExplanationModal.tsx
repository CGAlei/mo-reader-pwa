import { useEffect, useMemo, useRef, useState } from 'react';
import type { ContextualExplanation } from '../domain/contextual-explanation';
import type { ContextualAudioRecord } from '../domain/contextual-audio';
import type { WordTiming } from '../domain/models';
import { UiIcon } from './UiIcon';

interface ContextualExplanationModalProps {
  fragment: string;
  words: readonly WordTiming[];
  canGenerate: boolean;
  canSynthesizeAudio: boolean;
  onGenerate(targetWord: string | null): Promise<ContextualExplanation>;
  onLoadSaved(targetWord: string | null): Promise<ContextualExplanation | null>;
  onLoadAudio(explanation: ContextualExplanation): Promise<ContextualAudioRecord | null>;
  onGenerateAudio(explanation: ContextualExplanation, signal: AbortSignal): Promise<ContextualAudioRecord>;
  onAudioPlayed(explanation: ContextualExplanation): void;
  initialResult?: ContextualExplanation | null;
  readOnly?: boolean;
  onOpenSettings(): void;
  onClose(): void;
  modelLabel?: string;
}

const HANZI = /[\u3400-\u9fff]/;

export function ContextualExplanationModal({ fragment, words, canGenerate, canSynthesizeAudio, onGenerate, onLoadSaved, onLoadAudio, onGenerateAudio, onAudioPlayed, initialResult = null, readOnly = false, onOpenSettings, onClose, modelLabel = 'el modelo configurado' }: ContextualExplanationModalProps) {
  const candidates = useMemo(() => [...new Set(words.map((item) => item.text.trim()).filter((word) => word && HANZI.test(word)))], [words]);
  const [targetWord, setTargetWord] = useState<string | null>(null);
  const [result, setResult] = useState<ContextualExplanation | null>(initialResult);
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [error, setError] = useState('');
  const [audioRecord, setAudioRecord] = useState<ContextualAudioRecord | null>(null);
  const [audioStatus, setAudioStatus] = useState<'idle' | 'loading' | 'playing' | 'paused' | 'ended' | 'error'>('idle');
  const [audioError, setAudioError] = useState('');
  const [audioLookupPending, setAudioLookupPending] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const audioAbortRef = useRef<AbortController | null>(null);

  function stopAudio(): void {
    audioAbortRef.current?.abort();
    audioAbortRef.current = null;
    audioRef.current?.pause();
    audioRef.current = null;
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    audioUrlRef.current = null;
  }

  function close(): void {
    stopAudio();
    onClose();
  }

  useEffect(() => {
    if (initialResult || readOnly) return () => undefined;
    let cancelled = false;
    setError('');
    void onLoadSaved(targetWord).then((saved) => {
      if (!cancelled && saved) setResult(saved);
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [initialResult, onLoadSaved, readOnly, targetWord]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape' && status !== 'loading') close(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, status]);

  useEffect(() => {
    if (!result) { setAudioRecord(null); setAudioStatus('idle'); setAudioLookupPending(false); return () => undefined; }
    let cancelled = false;
    setAudioError('');
    setAudioLookupPending(true);
    void onLoadAudio(result).then((stored) => { if (!cancelled) setAudioRecord(stored); }).catch(() => undefined).finally(() => { if (!cancelled) setAudioLookupPending(false); });
    return () => { cancelled = true; };
  }, [onLoadAudio, result]);

  useEffect(() => () => stopAudio(), []);

  async function generate(): Promise<void> {
    setStatus('loading');
    setError('');
    try {
      setResult(await onGenerate(targetWord));
      setStatus('idle');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo explicar el fragmento.');
      setStatus('error');
    }
  }

  async function playRecord(record: ContextualAudioRecord): Promise<void> {
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    const url = URL.createObjectURL(record.audio);
    audioUrlRef.current = url;
    const audio = new Audio(url);
    audioRef.current = audio;
    audio.onplay = () => setAudioStatus('playing');
    audio.onpause = () => { if (!audio.ended) setAudioStatus('paused'); };
    audio.onended = () => setAudioStatus('ended');
    audio.onerror = () => { setAudioStatus('error'); setAudioError('El navegador no pudo reproducir el audio guardado.'); };
    try { await audio.play(); if (result) onAudioPlayed(result); }
    catch { setAudioStatus('idle'); setAudioError('El audio está listo. Pulsa Escuchar otra vez para reproducirlo.'); }
  }

  async function handleAudio(): Promise<void> {
    if (!result || audioStatus === 'loading' || audioLookupPending) return;
    setAudioError('');
    if (audioStatus === 'playing') { audioRef.current?.pause(); return; }
    if (audioStatus === 'paused' && audioRef.current) {
      try { await audioRef.current.play(); } catch { setAudioError('El navegador bloqueó la reanudación del audio.'); }
      return;
    }
    if (audioRecord) { await playRecord(audioRecord); return; }
    if (!canSynthesizeAudio) { onOpenSettings(); return; }
    const controller = new AbortController();
    audioAbortRef.current = controller;
    setAudioStatus('loading');
    try {
      const generated = await onGenerateAudio(result, controller.signal);
      audioAbortRef.current = null;
      setAudioRecord(generated);
      await playRecord(generated);
    } catch (reason) {
      audioAbortRef.current = null;
      if (controller.signal.aborted) return;
      setAudioStatus('error');
      setAudioError(reason instanceof Error ? reason.message : 'No se pudo generar el audio contextual.');
    }
  }

  const audioLabel = audioLookupPending ? 'Comprobando audio' : audioStatus === 'loading' ? 'Generando audio' : audioStatus === 'playing' ? 'Pausar audio' : audioStatus === 'paused' ? 'Continuar audio' : audioStatus === 'ended' ? 'Repetir audio' : audioRecord ? 'Escuchar explicación' : 'Generar audio';
  const audioIcon = audioLookupPending || audioStatus === 'loading' ? 'loading' : audioStatus === 'playing' ? 'pause' : audioStatus === 'ended' ? 'replay' : audioRecord ? 'play' : 'audio-generate';

  return (
    <div className="settings-backdrop" role="presentation" onClick={() => { if (status !== 'loading') close(); }}>
      <section className="contextual-explanation-modal" role="dialog" aria-modal="true" aria-labelledby="contextual-explanation-title" onClick={(event) => event.stopPropagation()}>
        <header><div><p className="eyebrow">COMPRENDER EN CONTEXTO</p><h2 id="contextual-explanation-title">Explicar fragmento</h2></div><div className="contextual-header-actions">{result && <button className="icon-button icon-with-svg contextual-audio-button" type="button" disabled={audioStatus === 'loading' || audioLookupPending} onClick={() => void handleAudio()} aria-label={audioLabel} title={audioLabel}><UiIcon name={audioIcon}/></button>}<button className="icon-button" type="button" disabled={status === 'loading'} onClick={close} aria-label="Cerrar explicación">×</button></div></header>
        <div className="contextual-explanation-body">
          <blockquote lang="zh-CN">{fragment}</blockquote>
          {!result && <>
            <section className="contextual-target-picker"><strong>¿Qué quieres comprender?</strong><button className={targetWord === null ? 'active' : ''} type="button" onClick={() => setTargetWord(null)}>Fragmento completo</button><div>{candidates.map((word) => <button className={targetWord === word ? 'active' : ''} type="button" key={word} onClick={() => setTargetWord(word)} lang="zh-CN">{word}</button>)}</div></section>
            {status === 'loading' ? <div className="contextual-loading" aria-busy="true"><span /><span /><span /><p>Consultando {modelLabel} en OpenRouter…</p></div> : <button className="contextual-generate" type="button" onClick={canGenerate ? () => void generate() : onOpenSettings}>{canGenerate ? targetWord ? `Explicar “${targetWord}”` : 'Explicar fragmento' : 'Configurar OpenRouter'}</button>}
            {status === 'error' && <p className="contextual-error" role="alert">{error}</p>}
          </>}
          {result && <article className="contextual-result">
            <section><h3>Sentido natural</h3><p>{result.naturalMeaningEs}</p></section>
            <section className="contextual-chinese"><h3>讲解</h3><p lang="zh-CN">{result.explanationZh}</p>{audioError && <p className="contextual-audio-error" role="alert">{audioError}</p>}</section>
            {result.targetAnalysis && <section><h3><span lang="zh-CN">{result.targetAnalysis.word}</span> en esta frase</h3><p><strong>Sentido:</strong> {result.targetAnalysis.contextualMeaningEs}</p><p><strong>Función:</strong> {result.targetAnalysis.roleEs}</p><p><strong>Aporte:</strong> {result.targetAnalysis.contributionEs}</p></section>}
            <section><h3>Conexiones importantes</h3><div className="contextual-cards">{result.connections.map((item) => <div key={item.expression}><strong lang="zh-CN">{item.expression}</strong><span>{item.explanationEs}</span></div>)}</div></section>
            <section><h3>Alternativas cercanas</h3><div className="contextual-cards">{result.contrasts.map((item) => <div key={item.alternative}><strong lang="zh-CN">{item.alternative}</strong><span>{item.differenceEs}</span></div>)}</div></section>
            <section className="contextual-boundary"><h3>Significado e interpretación</h3><p>{result.stableVsContextEs}</p></section>
            <footer><span>{result.generation.model}</span>{!readOnly && <button type="button" onClick={() => { stopAudio(); setAudioRecord(null); setAudioStatus('idle'); setAudioError(''); setResult(null); setStatus('idle'); }}>Nueva consulta</button>}</footer>
          </article>}
        </div>
      </section>
    </div>
  );
}
