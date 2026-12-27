import { describe, expect, it } from 'vitest';
import {
  GameController,
  type ProgressPersistencePort,
  resolveClickDirectionPriority,
} from '../src/core/gameController';
import {
  buildLazyLetterPool,
  checkKeywordAttempt,
  getShuffledKeywordOrder,
  getShuffledKeywordSlots,
} from '../src/core/keywordChallenge';
import {
  CURRENT_SCHEMA_VERSION,
  type PuzzleProgressSnapshot,
  type ScanwordPuzzle,
} from '../src/core/models';
import { DEFAULT_SETTINGS } from '../src/data/settingsStore';

function createMiniPuzzle(): ScanwordPuzzle {
  // Cell (1,1) is start of both horizontal "КОТ" (RIGHT from 0,1) and vertical "КОС" (DOWN from 1,0)
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id: 'feat_test_1',
    title: 'Тест фич',
    packId: 'test',
    language: 'ru',
    difficulty: 'EASY',
    license: 'GPL-3.0-or-later',
    attribution: '',
    width: 5,
    height: 5,
    clues: [
      { id: 'c_h', clueX: 0, clueY: 1, slotIndex: 0, text: 'Питомец', arrow: 'RIGHT', answer: 'КОТ' },
      { id: 'c_v', clueX: 1, clueY: 0, slotIndex: 0, text: 'Птица', arrow: 'DOWN', answer: 'КОС' },
    ],
    blocks: [],
    keyword: {
      word: 'СОК',
      cells: [
        { x: 1, y: 3 }, // С
        { x: 2, y: 1 }, // О
        { x: 1, y: 1 }, // К
      ],
    },
  };
}

function memoryPort(): ProgressPersistencePort {
  const store = new Map<string, PuzzleProgressSnapshot>();
  return {
    async loadProgress(id) {
      return store.get(id) ?? null;
    },
    async saveProgress(_puzzle, _total, snap) {
      store.set(snap.puzzleId, snap);
    },
  };
}

describe('Directional click priority in crossing cells', () => {
  const puzzle = createMiniPuzzle();
  const horiz = puzzle.clues[0];
  const vert = puzzle.clues[1];

  it('resolves right sector to horizontal and bottom sector to vertical on start crossing', () => {
    expect(resolveClickDirectionPriority(1, 1, horiz, vert, 0.85, 0.5)).toBe('horiz');
    expect(resolveClickDirectionPriority(1, 1, horiz, vert, 0.5, 0.85)).toBe('vert');
    expect(resolveClickDirectionPriority(1, 1, horiz, vert, 0.5, 0.5)).toBeNull();
    // Clicking left/top on a start cell (no continuation there) returns null
    expect(resolveClickDirectionPriority(1, 1, horiz, vert, 0.1, 0.5)).toBeNull();
    expect(resolveClickDirectionPriority(1, 1, horiz, vert, 0.5, 0.1)).toBeNull();
  });

  it('first click selects clicked edge direction; second click on same cell toggles', async () => {
    const ctrl = new GameController(memoryPort(), () => DEFAULT_SETTINGS);
    await ctrl.openPuzzle(puzzle);
    // Move cursor away to (2,1) first so (1,1) is a fresh first click
    ctrl.onCellTap(2, 1, 0.5, 0.5);
    expect(ctrl.state.activeClueId).toBe('c_h');

    // First click on (1,1) near bottom edge -> immediately picks vertical 'c_v'!
    ctrl.onCellTap(1, 1, 0.5, 0.86);
    expect(ctrl.state.activeClueId).toBe('c_v');

    // Second click on same cell (1,1) -> toggles back to 'c_h'
    ctrl.onCellTap(1, 1, 0.5, 0.5);
    expect(ctrl.state.activeClueId).toBe('c_h');

    // Move away to (1,2) (vert only), then first click right edge of (1,1) -> immediately picks 'c_h'
    ctrl.onCellTap(1, 2, 0.5, 0.5);
    expect(ctrl.state.activeClueId).toBe('c_v');
    ctrl.onCellTap(1, 1, 0.88, 0.5);
    expect(ctrl.state.activeClueId).toBe('c_h');

    ctrl.closePuzzle();
  });
});

describe('Shuffled keyword challenge & final assembly', () => {
  it('always scrambles keyword deterministically away from spelling order', () => {
    for (const word of ['РАДУГА', 'КОСМОС', 'САМОЛЁТ', 'СОК', 'АБ']) {
      const order1 = getShuffledKeywordOrder('puz_123', word);
      const order2 = getShuffledKeywordOrder('puz_123', word);
      expect(order1).toEqual(order2);
      const spelled = order1.map((i) => word[i]).join('');
      expect(spelled).not.toBe(word);
    }
  });

  it('requires assembling shuffled keyword after solving grid before marking puzzle solved', async () => {
    const puzzle = createMiniPuzzle();
    const ctrl = new GameController(memoryPort(), () => DEFAULT_SETTINGS);
    await ctrl.openPuzzle(puzzle);

    const slots = getShuffledKeywordSlots(puzzle.id, puzzle.keyword!);
    expect(slots).toHaveLength(3);

    // Solve horizontal КОТ and vertical КОС
    ctrl.selectClue(puzzle.clues[0]);
    ctrl.onCommitText('КОТ');
    ctrl.selectClue(puzzle.clues[1]);
    ctrl.onCommitText('КОС');

    expect(ctrl.state.isGridSolved).toBe(true);
    expect(ctrl.state.keywordChallengePending).toBe(true);
    expect(ctrl.state.keywordModalAutoOpen).toBe(true);
    expect(ctrl.state.isSolved).toBe(false);

    // Wrong anagram rejected
    expect(ctrl.submitKeywordAttempt('КОС')).toBe(false);
    expect(ctrl.state.isSolved).toBe(false);

    // Correct keyword completes puzzle!
    expect(ctrl.submitKeywordAttempt('СОК')).toBe(true);
    expect(ctrl.state.keywordSolved).toBe(true);
    expect(ctrl.state.keywordChallengePending).toBe(false);
    expect(ctrl.state.isSolved).toBe(true);
    expect(ctrl.state.solvedJustNow).toBe(true);

    ctrl.closePuzzle();
  });

  it('clears stale full-grid error banner as soon as the grid becomes solved', async () => {
    const puzzle = createMiniPuzzle();
    const ctrl = new GameController(memoryPort(), () => DEFAULT_SETTINGS);
    await ctrl.openPuzzle(puzzle);

    ctrl.selectClue(puzzle.clues[0]);
    ctrl.onCommitText('КОТ');
    ctrl.selectClue(puzzle.clues[1]);
    // Fill remaining vertical cells letter-by-letter, with one wrong letter at the bottom
    ctrl.onCommitText('О');
    ctrl.onCommitText('З');
    expect(ctrl.state.isGridSolved).toBe(false);
    expect(ctrl.state.feedbackBanner).toContain('Все клетки заполнены');

    // Fix the last letter -> grid solved, stale error banner immediately cleared
    ctrl.onCellTap(1, 3, 0.5, 0.5);
    ctrl.onCommitText('С');
    expect(ctrl.state.isGridSolved).toBe(true);
    expect(ctrl.state.feedbackBanner).toBeNull();
    expect(ctrl.state.keywordModalAutoOpen).toBe(true);

    ctrl.closePuzzle();
  });

  it('respects soft/strict Yo in keyword assembly', () => {
    expect(checkKeywordAttempt('САМОЛЕТ', 'САМОЛЁТ', false)).toBe(true);
    expect(checkKeywordAttempt('САМОЛЕТ', 'САМОЛЁТ', true)).toBe(false);
    expect(checkKeywordAttempt('САМОЛЁТ', 'САМОЛЁТ', true)).toBe(true);
  });
});

describe('Lazy letter-pool keyboard', () => {
  it('contains every unique letter of the answer plus deterministic distractors', () => {
    const clue = {
      id: 'c1',
      clueX: 0,
      clueY: 0,
      slotIndex: 0,
      text: 'Лесной зверёк',
      arrow: 'RIGHT' as const,
      answer: 'ЁЖИК',
    };

    const softPool1 = buildLazyLetterPool('p1', clue, false);
    const softPool2 = buildLazyLetterPool('p1', clue, false);
    expect(softPool1).toEqual(softPool2);
    expect(softPool1.length).toBeGreaterThanOrEqual(9);
    expect(softPool1.length).toBeLessThanOrEqual(14);
    for (const ch of ['Е', 'Ж', 'И', 'К']) {
      expect(softPool1).toContain(ch);
    }

    const strictPool = buildLazyLetterPool('p1', clue, true);
    expect(strictPool).toContain('Ё');
  });
});

describe('Regression: Undo after hints, strict Ё crossings, and solved puzzle lock', () => {
  it('undoing revealed letter/word restores editability and hint count cleanly', async () => {
    const puzzle: ScanwordPuzzle = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      id: 'undo_hint_reg',
      title: 'Тест Undo подсказки',
      packId: 'test',
      language: 'ru',
      difficulty: 'EASY',
      license: 'GPL-3.0-or-later',
      attribution: '',
      width: 5,
      height: 3,
      clues: [
        { id: 'c1', clueX: 0, clueY: 1, slotIndex: 0, text: 'Питомец', arrow: 'RIGHT', answer: 'КОТ' },
      ],
      blocks: [],
      keyword: null,
    };
    const ctrl = new GameController(memoryPort(), () => DEFAULT_SETTINGS);
    await ctrl.openPuzzle(puzzle);

    ctrl.revealActiveWord();
    expect(ctrl.state.entries.size).toBe(3);
    expect(ctrl.state.revealedKeys.size).toBe(3);
    expect(ctrl.state.hintsUsed).toBe(1);

    // Repeating reveal on already-revealed word does not inflate hintsUsed
    ctrl.revealActiveWord();
    expect(ctrl.state.hintsUsed).toBe(1);

    // Undo restores empty entries, empty revealedKeys, and hintsUsed = 0
    ctrl.undo();
    expect(ctrl.state.entries.size).toBe(0);
    expect(ctrl.state.revealedKeys.size).toBe(0);
    expect(ctrl.state.hintsUsed).toBe(0);

    // Typing and voice dictation work normally in undone cells
    ctrl.onCommitText('К');
    expect(ctrl.state.entries.get('1,1')).toBe('К');
    ctrl.onCommitText('КОТ');
    expect(ctrl.state.isSolved).toBe(true);

    // Completed puzzle is protected from stray Backspace / edits until explicit resetPuzzle()
    ctrl.onBackspace();
    expect(ctrl.state.isSolved).toBe(true);
    expect(ctrl.state.entries.size).toBe(3);

    ctrl.resetPuzzle();
    expect(ctrl.state.isSolved).toBe(false);
    expect(ctrl.state.entries.size).toBe(0);

    ctrl.closePuzzle();
  });

  it('strictYo enforces Ё on pure cells while allowing Е/Ё on shared newspaper crossings', async () => {
    // Horizontal at y=1: "ЁЛКА" (x=1..4 -> Ё at (1,1))
    // Vertical at x=1:   "ЕНОТ" (y=1..4 -> Е at (1,1), Н at (1,2), О at (1,3), Т at (1,4))
    // Horizontal at y=3: "ОЗЁРА" (x=1..5 -> О at (1,3), З at (2,3), Ё at (3,3) pure Ё!)
    const puzzle: ScanwordPuzzle = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      id: 'strict_yo_cross',
      title: 'Строгая Ё',
      packId: 'test',
      language: 'ru',
      difficulty: 'MEDIUM',
      license: 'GPL-3.0-or-later',
      attribution: '',
      width: 6,
      height: 5,
      clues: [
        { id: 'c1', clueX: 0, clueY: 1, slotIndex: 0, text: 'Дерево', arrow: 'RIGHT', answer: 'ЁЛКА' },
        { id: 'c2', clueX: 1, clueY: 0, slotIndex: 0, text: 'Зверь', arrow: 'DOWN', answer: 'ЕНОТ' },
        { id: 'c3', clueX: 0, clueY: 3, slotIndex: 0, text: 'Водоёмы', arrow: 'RIGHT', answer: 'ОЗЁРА' },
      ],
      blocks: [],
      keyword: null,
    };

    const strictSettings = { ...DEFAULT_SETTINGS, strictYo: true, autoCheckErrors: true };
    const ctrl = new GameController(memoryPort(), () => strictSettings);
    await ctrl.openPuzzle(puzzle);

    // Pure Ё cell at (3,3) in "ОЗЁРА" rejects 'Е' under strictYo: true
    ctrl.selectClue(puzzle.clues[2]);
    ctrl.onCommitText('ОЗЕРА');
    expect(ctrl.state.errorKeys.has('3,3')).toBe(true);

    // Typing 'ОЗЁРА' clears the error on pure Ё cell (3,3)
    ctrl.onCommitText('ОЗЁРА');
    expect(ctrl.state.errorKeys.has('3,3')).toBe(false);

    // Shared Е/Ё crossing at (1,1) accepts 'Е' from "ЕНОТ" without error and solves the puzzle!
    ctrl.selectClue(puzzle.clues[0]);
    ctrl.onCommitText('ЁЛКА');
    ctrl.selectClue(puzzle.clues[1]);
    ctrl.onCommitText('ЕНОТ');
    expect(ctrl.state.errorKeys.size).toBe(0);
    expect(ctrl.state.isSolved).toBe(true);

    ctrl.closePuzzle();
  });
});
