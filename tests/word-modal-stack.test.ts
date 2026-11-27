import { describe, expect, it } from 'vitest';
import { popWordModalStack, pushWordModalStack, WORD_MODAL_STACK_LIMIT } from '../src/domain/word-modal-stack';

describe('word modal stack', () => {
  it('pushes words in order from an empty stack', () => {
    expect(pushWordModalStack([], '体面')).toEqual(['体面']);
    expect(pushWordModalStack(['体面'], '有面子')).toEqual(['体面', '有面子']);
  });

  it('does not duplicate the current word', () => {
    expect(pushWordModalStack(['体面', '有面子'], '有面子')).toEqual(['体面', '有面子']);
  });

  it('ignores blank words and keeps the stack untouched', () => {
    expect(pushWordModalStack(['体面'], '   ')).toEqual(['体面']);
  });

  it('caps the stack and keeps the most recent words', () => {
    const stack = Array.from({ length: WORD_MODAL_STACK_LIMIT }, (_, index) => `词${index}`);
    const next = pushWordModalStack(stack, 'nueva');
    expect(next).toHaveLength(WORD_MODAL_STACK_LIMIT);
    expect(next.at(-1)).toBe('nueva');
    expect(next).not.toContain('词0');
  });

  it('pops to the previous word', () => {
    expect(popWordModalStack(['体面', '有面子', '有尊严'])).toEqual({ previous: '有面子', stack: ['体面', '有面子'] });
  });

  it('asks to close when there is no previous word', () => {
    expect(popWordModalStack(['体面'])).toEqual({ previous: null, stack: [] });
    expect(popWordModalStack([])).toEqual({ previous: null, stack: [] });
  });
});
