import {
  type ClueEntry,
  type GridPoint,
  type KeywordSpec,
  RussianAlphabet,
} from './models';
import { SeededRandom } from './prng';

/** Deterministic 32-bit FNV-1a hash for stable per-puzzle / per-clue shuffling. */
export function hashString(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export interface ShuffledKeywordSlot {
  originalIndex: number;
  point: GridPoint;
  expectedChar: string;
}

/**
 * Returns a deterministic shuffled permutation of [0..n-1] for the puzzle's keyword
 * guaranteed not to match the original spelling order when n >= 2 (and distinct letters exist).
 */
export function getShuffledKeywordOrder(
  puzzleId: string,
  word: string,
): number[] {
  const n = word.length;
  const indices = Array.from({ length: n }, (_, i) => i);
  if (n <= 1) return indices;

  const upper = word.toUpperCase();
  const uniqueChars = new Set(upper.split('')).size;
  const rng = new SeededRandom(hashString(`${puzzleId}:keyword-order`));

  for (let attempt = 0; attempt < 12; attempt++) {
    const perm = [...indices];
    rng.shuffle(perm);
    const isIdentity = perm.every((v, idx) => v === idx);
    const spellsSame = perm.map((idx) => upper[idx]).join('') === upper;
    if (!isIdentity && (uniqueChars <= 1 || !spellsSame)) {
      return perm;
    }
  }

  // Fallback guaranteed non-identity rotation
  return [...indices.slice(1), indices[0]];
}

export function getShuffledKeywordSlots(
  puzzleId: string,
  keyword: KeywordSpec,
): ShuffledKeywordSlot[] {
  const cleanedWord = RussianAlphabet.cleanLettersOnly(keyword.word, true);
  const order = getShuffledKeywordOrder(puzzleId, cleanedWord);
  return order.map((origIdx) => ({
    originalIndex: origIdx,
    point: keyword.cells[origIdx],
    expectedChar: cleanedWord[origIdx] ?? '',
  }));
}

export function checkKeywordAttempt(
  attempt: string,
  expectedWord: string,
  strictYo: boolean,
): boolean {
  const cleanAttempt = RussianAlphabet.cleanLettersOnly(attempt, strictYo);
  const cleanExpected = RussianAlphabet.cleanLettersOnly(expectedWord, strictYo);
  if (cleanAttempt.length !== cleanExpected.length || cleanExpected.length === 0) return false;
  return cleanAttempt === cleanExpected;
}

/**
 * Builds a deterministic compact letter pool for the "lazy keyboard":
 * all unique letters needed by the active clue's answer + 2..4 random Russian distractors,
 * deterministically shuffled per (puzzleId, clue.id) so keys never jump around mid-word.
 */
export function buildLazyLetterPool(
  puzzleId: string,
  clue: ClueEntry,
  strictYo: boolean,
): string[] {
  const normalizedAnswer = RussianAlphabet.cleanLettersOnly(clue.answer, strictYo);
  const poolSet = new Set<string>();
  for (let i = 0; i < normalizedAnswer.length; i++) {
    poolSet.add(normalizedAnswer[i]);
  }

  const alphabet = strictYo ? RussianAlphabet.LETTERS_WITH_YO : RussianAlphabet.LETTERS_NO_YO;
  const distractorsPool: string[] = [];
  for (let i = 0; i < alphabet.length; i++) {
    const ch = alphabet[i];
    if (!poolSet.has(ch)) distractorsPool.push(ch);
  }

  const rng = new SeededRandom(hashString(`${puzzleId}:${clue.id}:lazy-kb:${strictYo ? 1 : 0}`));
  rng.shuffle(distractorsPool);

  // Target 9..14 keys: at least 2 distractors, and at least 9 total keys for compact 2-row balance
  const desiredTotal = Math.min(14, Math.max(9, poolSet.size + (poolSet.size <= 7 ? 3 : 2)));
  const neededDistractors = Math.max(0, desiredTotal - poolSet.size);
  for (let i = 0; i < neededDistractors && i < distractorsPool.length; i++) {
    poolSet.add(distractorsPool[i]);
  }

  const result = Array.from(poolSet);
  rng.shuffle(result);
  return result;
}
