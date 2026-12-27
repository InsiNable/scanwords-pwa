import { describe, expect, it } from 'vitest';
import { VoiceAndTextInputProcessor } from '../src/core/inputProcessor';

describe('VoiceAndTextInputProcessor', () => {
  it('voice dictation of full word with punctuation and trailing space fills entire slot', () => {
    const result = VoiceAndTextInputProcessor.processCommitText({
      rawText: 'Космонавт. ',
      wordLength: 9,
      cursorIndex: 3,
      currentLetters: new Array(9).fill(null),
      revealedIndices: new Set(),
      crossingIndices: new Set(),
      strictYo: false,
      skipFilledCells: true,
      protectCrossingOnVoice: false,
    });
    expect(result.wordFilled).toBe(true);
    expect(result.updatedCells.size).toBe(9);
    expect(result.updatedCells.get(0)).toBe('К');
    expect(result.updatedCells.get(8)).toBe('Т');
    expect(result.feedback.kind).toBe('word_inserted');
  });

  it('voice dictation with too long phrase does not corrupt existing letters', () => {
    const result = VoiceAndTextInputProcessor.processCommitText({
      rawText: 'кошка бежит',
      wordLength: 3,
      cursorIndex: 1,
      currentLetters: ['К', null, 'Т'],
      revealedIndices: new Set(),
      crossingIndices: new Set(),
      strictYo: false,
      skipFilledCells: true,
      protectCrossingOnVoice: true,
    });
    expect(result.updatedCells.size).toBe(0);
    expect(result.wordFilled).toBe(false);
    expect(result.feedback).toEqual({
      kind: 'length_mismatch',
      spoken: 'КОШКАБЕЖИТ',
      expectedLength: 3,
    });
  });

  it('voice dictation respects revealed cells and protected crossing conflicts', () => {
    const result = VoiceAndTextInputProcessor.processCommitText({
      rawText: 'ёжик',
      wordLength: 4,
      cursorIndex: 0,
      currentLetters: [null, 'А', null, null],
      revealedIndices: new Set([3]),
      crossingIndices: new Set([1]),
      strictYo: false,
      skipFilledCells: true,
      protectCrossingOnVoice: true,
    });
    expect(result.updatedCells.get(0)).toBe('Е');
    expect(result.updatedCells.has(1)).toBe(false);
    expect(result.updatedCells.get(2)).toBe('И');
    expect(result.updatedCells.has(3)).toBe(false);
    expect(result.feedback).toEqual({
      kind: 'word_inserted',
      word: 'ЕЖИК',
      keptCrossingsCount: 1,
    });
  });

  it('single letter typing skips already filled cells when configured', () => {
    const result = VoiceAndTextInputProcessor.processCommitText({
      rawText: 'к',
      wordLength: 3,
      cursorIndex: 0,
      currentLetters: [null, 'О', null],
      revealedIndices: new Set(),
      crossingIndices: new Set([1]),
      strictYo: true,
      skipFilledCells: true,
      protectCrossingOnVoice: false,
    });
    expect(Array.from(result.updatedCells.entries())).toEqual([[0, 'К']]);
    expect(result.nextCursorIndex).toBe(2);
  });

  it('backspace clears current cell or steps back over revealed cells', () => {
    const r1 = VoiceAndTextInputProcessor.processBackspace({
      wordLength: 4,
      cursorIndex: 2,
      currentLetters: ['Л', 'Е', 'С', null],
      revealedIndices: new Set([1]),
    });
    expect(Array.from(r1.updatedCells.entries())).toEqual([[2, null]]);
    expect(r1.nextCursorIndex).toBe(2);

    const r2 = VoiceAndTextInputProcessor.processBackspace({
      wordLength: 4,
      cursorIndex: 2,
      currentLetters: ['Л', 'Е', null, null],
      revealedIndices: new Set([1]),
    });
    expect(Array.from(r2.updatedCells.entries())).toEqual([[0, null]]);
    expect(r2.nextCursorIndex).toBe(0);
  });
});
