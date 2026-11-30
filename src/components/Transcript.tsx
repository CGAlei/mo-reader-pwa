import { Fragment, memo, useMemo, type MutableRefObject } from 'react';
import type { WordTiming } from '../domain/models';
import { getWordTones, isHanCharacter, toneClassName, type WordTones } from '../domain/tone-annotations';
import { wordHighlightClass } from '../domain/word-highlights';

const WORD_CHUNK_SIZE = 400;

interface TranscriptWindowRange {
  start: number;
  end: number;
  topSpacer: number;
  bottomSpacer: number;
}

interface TranscriptProps {
  words: readonly WordTiming[];
  renderedWordCount: number;
  window?: TranscriptWindowRange | null;
  savedWords: ReadonlySet<string>;
  tutorWords: ReadonlySet<string>;
  tutorAudioWords: ReadonlySet<string>;
  showSavedWords: boolean;
  showTones: boolean;
  lexiconPinyin?: ReadonlyMap<string, string>;
  selectionMode: boolean;
  selectionStart: number | null;
  selectionEnd: number | null;
  wordRefs: MutableRefObject<Array<HTMLButtonElement | null>>;
  onSingleTap(index: number): void;
  onDoubleTap(index: number): void;
  onPressStart(index: number, pointerId: number, clientX: number, clientY: number): void;
  onPressMove(pointerId: number, clientX: number, clientY: number): void;
  onPressEnd(pointerId: number): void;
}

interface TranscriptChunkProps extends Omit<TranscriptProps, 'renderedWordCount'> {
  start: number;
  end: number;
}

function toneContent(text: string, tones: WordTones | null) {
  if (!tones) return text;
  return [...text].map((char, index) => {
    if (!isHanCharacter(char)) return <Fragment key={index}>{char}</Fragment>;
    const className = toneClassName(tones[index] ?? null) ?? 'tone-empty';
    return (
      <span className={`tone-char ${className}`} key={index}>
        {char}
      </span>
    );
  });
}

const TranscriptChunk = memo(function TranscriptChunk({ words, start, end, savedWords, tutorWords, tutorAudioWords, showSavedWords, showTones, lexiconPinyin, selectionMode, selectionStart, selectionEnd, wordRefs, onSingleTap, onDoubleTap, onPressStart, onPressMove, onPressEnd }: TranscriptChunkProps) {
  const tones = useMemo(
    () => showTones
      ? words.slice(start, end).map((word) => getWordTones(word.text, lexiconPinyin?.get(word.text.trim())))
      : null,
    [end, lexiconPinyin, showTones, start, words],
  );

  return words.slice(start, end).map((word, offset) => {
    const index = start + offset;
    const selected = selectionStart !== null && selectionEnd !== null && index >= Math.min(selectionStart, selectionEnd) && index <= Math.max(selectionStart, selectionEnd);
    const text = word.text.trim();
    const className = wordHighlightClass({
      saved: showSavedWords && savedWords.has(text),
      tutor: showSavedWords && tutorWords.has(text),
      tutorAudio: showSavedWords && tutorAudioWords.has(text),
      selected,
    });
    return (
      <button
        className={className}
        key={`${word.start}-${index}`}
        ref={(node) => { wordRefs.current[index] = node; }}
        onClick={() => onSingleTap(index)}
        aria-pressed={selectionMode ? selected : undefined}
        onDoubleClick={() => { if (!selectionMode) onDoubleTap(index); }}
        onPointerDown={(event) => {
          if (selectionMode) return;
          if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          onPressStart(index, event.pointerId, event.clientX, event.clientY);
        }}
        onPointerMove={(event) => onPressMove(event.pointerId, event.clientX, event.clientY)}
        onPointerUp={(event) => onPressEnd(event.pointerId)}
        onPointerCancel={(event) => onPressEnd(event.pointerId)}
        onContextMenu={(event) => event.preventDefault()}
      >
        {toneContent(word.text, tones?.[offset] ?? null)}
      </button>
    );
  });
});

export const Transcript = memo(function Transcript({ words, renderedWordCount, window: windowRange, savedWords, tutorWords, tutorAudioWords, showSavedWords, showTones, lexiconPinyin, selectionMode, selectionStart, selectionEnd, wordRefs, onSingleTap, onDoubleTap, onPressStart, onPressMove, onPressEnd }: TranscriptProps) {
  const startAt = windowRange ? Math.max(0, windowRange.start) : 0;
  const endAt = windowRange ? Math.min(words.length, windowRange.end) : renderedWordCount;
  const chunks = [];
  for (let chunkStart = startAt; chunkStart < endAt; chunkStart += WORD_CHUNK_SIZE) {
    chunks.push(
      <TranscriptChunk
        key={chunkStart}
        words={words}
        start={chunkStart}
        end={Math.min(chunkStart + WORD_CHUNK_SIZE, endAt)}
        savedWords={savedWords}
        tutorWords={tutorWords}
        tutorAudioWords={tutorAudioWords}
        showSavedWords={showSavedWords}
        showTones={showTones}
        lexiconPinyin={lexiconPinyin}
        selectionMode={selectionMode}
        selectionStart={selectionStart}
        selectionEnd={selectionEnd}
        wordRefs={wordRefs}
        onSingleTap={onSingleTap}
        onDoubleTap={onDoubleTap}
        onPressStart={onPressStart}
        onPressMove={onPressMove}
        onPressEnd={onPressEnd}
      />,
    );
  }
  return (
    <>
      {windowRange && windowRange.topSpacer > 0 ? <div className="transcript-spacer" style={{ height: windowRange.topSpacer }} aria-hidden="true" /> : null}
      {chunks}
      {windowRange && windowRange.bottomSpacer > 0 ? <div className="transcript-spacer" style={{ height: windowRange.bottomSpacer }} aria-hidden="true" /> : null}
    </>
  );
});
