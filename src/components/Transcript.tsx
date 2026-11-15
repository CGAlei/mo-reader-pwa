import { memo, type MutableRefObject } from 'react';
import type { WordTiming } from '../domain/models';
import { wordHighlightClass } from '../domain/word-highlights';

const WORD_CHUNK_SIZE = 400;

interface TranscriptProps {
  words: readonly WordTiming[];
  renderedWordCount: number;
  savedWords: ReadonlySet<string>;
  tutorWords: ReadonlySet<string>;
  tutorAudioWords: ReadonlySet<string>;
  showSavedWords: boolean;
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

const TranscriptChunk = memo(function TranscriptChunk({ words, start, end, savedWords, tutorWords, tutorAudioWords, showSavedWords, selectionMode, selectionStart, selectionEnd, wordRefs, onSingleTap, onDoubleTap, onPressStart, onPressMove, onPressEnd }: TranscriptChunkProps) {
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
        {word.text}
      </button>
    );
  });
});

export const Transcript = memo(function Transcript({ words, renderedWordCount, savedWords, tutorWords, tutorAudioWords, showSavedWords, selectionMode, selectionStart, selectionEnd, wordRefs, onSingleTap, onDoubleTap, onPressStart, onPressMove, onPressEnd }: TranscriptProps) {
  const chunks = [];
  for (let start = 0; start < renderedWordCount; start += WORD_CHUNK_SIZE) {
    chunks.push(
      <TranscriptChunk
        key={start}
        words={words}
        start={start}
        end={Math.min(start + WORD_CHUNK_SIZE, renderedWordCount)}
        savedWords={savedWords}
        tutorWords={tutorWords}
        tutorAudioWords={tutorAudioWords}
        showSavedWords={showSavedWords}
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
  return chunks;
});
