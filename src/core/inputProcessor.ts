import { RussianAlphabet } from './models';

export type InputFeedback =
  | { kind: 'none' }
  | { kind: 'word_inserted'; word: string; keptCrossingsCount: number }
  | { kind: 'length_mismatch'; spoken: string; expectedLength: number };

export interface WordInputResult {
  /** Map of slotIndex -> new char (null means cleared). */
  updatedCells: Map<number, string | null>;
  nextCursorIndex: number;
  wordFilled: boolean;
  feedback: InputFeedback;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function findEditableTarget(
  start: number,
  wordLength: number,
  revealedIndices: Set<number>,
): number | null {
  for (let i = start; i < wordLength; i++) {
    if (!revealedIndices.has(i)) return i;
  }
  for (let i = 0; i < start; i++) {
    if (!revealedIndices.has(i)) return i;
  }
  return null;
}

function findNextCursor(
  fromIndex: number,
  wordLength: number,
  currentLetters: Array<string | null>,
  updates: Map<number, string | null>,
  revealedIndices: Set<number>,
  skipFilledCells: boolean,
): number {
  const effectiveAt = (idx: number): string | null =>
    updates.has(idx) ? (updates.get(idx) ?? null) : (currentLetters[idx] ?? null);

  if (skipFilledCells) {
    for (let i = fromIndex + 1; i < wordLength; i++) {
      if (!revealedIndices.has(i) && effectiveAt(i) === null) return i;
    }
    for (let i = 0; i < fromIndex; i++) {
      if (!revealedIndices.has(i) && effectiveAt(i) === null) return i;
    }
  }
  for (let i = fromIndex + 1; i < wordLength; i++) {
    if (!revealedIndices.has(i)) return i;
  }
  return fromIndex;
}

function isAllFilled(
  currentLetters: Array<string | null>,
  updates: Map<number, string | null>,
): boolean {
  if (currentLetters.length === 0) return false;
  for (let i = 0; i < currentLetters.length; i++) {
    const ch = updates.has(i) ? (updates.get(i) ?? null) : currentLetters[i];
    if (ch === null) return false;
  }
  return true;
}

/**
 * Pure word-level input processor designed for single-letter typing,
 * multi-character voice dictation / paste, crossing protection, and smart backspace.
 */
export const VoiceAndTextInputProcessor = {
  processCommitText(params: {
    rawText: string;
    wordLength: number;
    cursorIndex: number;
    currentLetters: Array<string | null>;
    revealedIndices: Set<number>;
    crossingIndices: Set<number>;
    strictYo: boolean;
    skipFilledCells: boolean;
    protectCrossingOnVoice: boolean;
  }): WordInputResult {
    const {
      rawText,
      wordLength,
      cursorIndex,
      currentLetters,
      revealedIndices,
      crossingIndices,
      strictYo,
      skipFilledCells,
      protectCrossingOnVoice,
    } = params;

    if (wordLength <= 0) {
      return {
        updatedCells: new Map(),
        nextCursorIndex: 0,
        wordFilled: false,
        feedback: { kind: 'none' },
      };
    }

    const safeCursor = clamp(cursorIndex, 0, wordLength - 1);
    const cleaned = RussianAlphabet.cleanLettersOnly(rawText, strictYo);

    if (cleaned.length === 0) {
      return {
        updatedCells: new Map(),
        nextCursorIndex: safeCursor,
        wordFilled: isAllFilled(currentLetters, new Map()),
        feedback: { kind: 'none' },
      };
    }

    // Case 1: Single Russian letter
    if (cleaned.length === 1) {
      const ch = cleaned[0];
      const targetIdx = findEditableTarget(safeCursor, wordLength, revealedIndices);
      if (targetIdx === null) {
        return {
          updatedCells: new Map(),
          nextCursorIndex: safeCursor,
          wordFilled: isAllFilled(currentLetters, new Map()),
          feedback: { kind: 'none' },
        };
      }
      const updates = new Map<number, string | null>([[targetIdx, ch]]);
      const nextCursor = findNextCursor(
        targetIdx,
        wordLength,
        currentLetters,
        updates,
        revealedIndices,
        skipFilledCells,
      );
      return {
        updatedCells: updates,
        nextCursorIndex: nextCursor,
        wordFilled: isAllFilled(currentLetters, updates),
        feedback: { kind: 'none' },
      };
    }

    // Case 2: Whole-word commit from Voice Dictation / Paste (exact length match)
    if (cleaned.length === wordLength) {
      const updates = new Map<number, string | null>();
      let keptCrossings = 0;
      for (let i = 0; i < wordLength; i++) {
        if (revealedIndices.has(i)) continue;
        const existing = currentLetters[i] ?? null;
        const incoming = cleaned[i];
        if (
          protectCrossingOnVoice &&
          crossingIndices.has(i) &&
          existing !== null &&
          !RussianAlphabet.charsEqual(existing, incoming, strictYo)
        ) {
          keptCrossings++;
          continue;
        }
        updates.set(i, incoming);
      }
      const filled = isAllFilled(currentLetters, updates);
      let nextCursor = wordLength - 1;
      if (!filled) {
        for (let idx = 0; idx < wordLength; idx++) {
          const v = updates.has(idx) ? (updates.get(idx) ?? null) : (currentLetters[idx] ?? null);
          if (v === null) {
            nextCursor = idx;
            break;
          }
        }
      }
      return {
        updatedCells: updates,
        nextCursorIndex: nextCursor,
        wordFilled: filled,
        feedback: { kind: 'word_inserted', word: cleaned, keptCrossingsCount: keptCrossings },
      };
    }

    // Case 3: Longer phrase/word — never corrupt grid
    if (cleaned.length > wordLength) {
      return {
        updatedCells: new Map(),
        nextCursorIndex: safeCursor,
        wordFilled: isAllFilled(currentLetters, new Map()),
        feedback: { kind: 'length_mismatch', spoken: cleaned, expectedLength: wordLength },
      };
    }

    // Case 4: Partial multi-letter chunk (2 .. wordLength - 1)
    let startIdx: number;
    if (safeCursor + cleaned.length <= wordLength) {
      startIdx = safeCursor;
    } else {
      let prefixEmpty = true;
      for (let i = 0; i < safeCursor; i++) {
        if ((currentLetters[i] ?? null) !== null) {
          prefixEmpty = false;
          break;
        }
      }
      if (prefixEmpty) {
        startIdx = 0;
      } else {
        return {
          updatedCells: new Map(),
          nextCursorIndex: safeCursor,
          wordFilled: isAllFilled(currentLetters, new Map()),
          feedback: { kind: 'length_mismatch', spoken: cleaned, expectedLength: wordLength },
        };
      }
    }

    const updates = new Map<number, string | null>();
    for (let offset = 0; offset < cleaned.length; offset++) {
      const idx = startIdx + offset;
      if (revealedIndices.has(idx)) continue;
      updates.set(idx, cleaned[offset]);
    }
    const lastWritten = clamp(startIdx + cleaned.length - 1, 0, wordLength - 1);
    const nextCursor = findNextCursor(
      lastWritten,
      wordLength,
      currentLetters,
      updates,
      revealedIndices,
      skipFilledCells,
    );
    return {
      updatedCells: updates,
      nextCursorIndex: nextCursor,
      wordFilled: isAllFilled(currentLetters, updates),
      feedback: { kind: 'none' },
    };
  },

  processBackspace(params: {
    wordLength: number;
    cursorIndex: number;
    currentLetters: Array<string | null>;
    revealedIndices: Set<number>;
  }): WordInputResult {
    const { wordLength, cursorIndex, currentLetters, revealedIndices } = params;
    if (wordLength <= 0) {
      return {
        updatedCells: new Map(),
        nextCursorIndex: 0,
        wordFilled: false,
        feedback: { kind: 'none' },
      };
    }
    const safeCursor = clamp(cursorIndex, 0, wordLength - 1);

    if (!revealedIndices.has(safeCursor) && (currentLetters[safeCursor] ?? null) !== null) {
      return {
        updatedCells: new Map([[safeCursor, null]]),
        nextCursorIndex: safeCursor,
        wordFilled: false,
        feedback: { kind: 'none' },
      };
    }

    let target = safeCursor - 1;
    while (target >= 0 && revealedIndices.has(target)) {
      target--;
    }
    if (target < 0) {
      return {
        updatedCells: new Map(),
        nextCursorIndex: safeCursor,
        wordFilled: false,
        feedback: { kind: 'none' },
      };
    }
    const updates =
      (currentLetters[target] ?? null) !== null
        ? new Map<number, string | null>([[target, null]])
        : new Map<number, string | null>();
    return {
      updatedCells: updates,
      nextCursorIndex: target,
      wordFilled: false,
      feedback: { kind: 'none' },
    };
  },
};
