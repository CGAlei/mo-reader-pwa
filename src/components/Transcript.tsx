import { Fragment, memo, useMemo, type MutableRefObject } from 'react';
import type { WordTiming } from '../domain/models';
import { getWordTones, isHanCharacter, toneClassName, type WordTones } from '../domain/tone-annotations';
import { wordHighlightClass } from '../domain/word-highlights';
import type { TranscriptBlock } from '../domain/transcript-blocks';

interface TranscriptProps {
  words: readonly WordTiming[];
  blocks: readonly TranscriptBlock[];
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
  blockRefs: MutableRefObject<Array<HTMLDivElement | null>>;
  onSingleTap(index: number): void;
  onDoubleTap(index: number): void;
  onPressStart(index: number, pointerId: number, clientX: number, clientY: number): void;
  onPressMove(pointerId: number, clientX: number, clientY: number): void;
  onPressEnd(pointerId: number): void;
}

interface TranscriptBlockProps extends Omit<TranscriptProps, 'blocks'> {
  block: TranscriptBlock;
  blockIndex: number;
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

const TranscriptBlockView = memo(function TranscriptBlockView({ words, block, blockIndex, savedWords, tutorWords, tutorAudioWords, showSavedWords, showTones, lexiconPinyin, selectionMode, selectionStart, selectionEnd, wordRefs, blockRefs, onSingleTap, onDoubleTap, onPressStart, onPressMove, onPressEnd }: TranscriptBlockProps) {
  const tones = useMemo(
    () => showTones
      ? words.slice(block.start, block.end).map((word) => getWordTones(word.text, lexiconPinyin?.get(word.text.trim())))
      : null,
    [block.end, block.start, lexiconPinyin, showTones, words],
  );

  return (
    <div
      className="transcript-block"
      data-block-index={blockIndex}
      ref={(node) => { blockRefs.current[blockIndex] = node; }}
    >
      {words.slice(block.start, block.end).map((word, offset) => {
        const index = block.start + offset;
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
      })}
    </div>
  );
});

export const Transcript = memo(function Transcript({ words, blocks, savedWords, tutorWords, tutorAudioWords, showSavedWords, showTones, lexiconPinyin, selectionMode, selectionStart, selectionEnd, wordRefs, blockRefs, onSingleTap, onDoubleTap, onPressStart, onPressMove, onPressEnd }: TranscriptProps) {
  return blocks.map((block, blockIndex) => (
    <TranscriptBlockView
      key={`${block.start}-${block.end}`}
      words={words}
      block={block}
      blockIndex={blockIndex}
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
      blockRefs={blockRefs}
      onSingleTap={onSingleTap}
      onDoubleTap={onDoubleTap}
      onPressStart={onPressStart}
      onPressMove={onPressMove}
      onPressEnd={onPressEnd}
    />
  ));
});
