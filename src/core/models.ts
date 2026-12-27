export interface GridPoint {
  x: number;
  y: number;
}

export type ArrowDirection =
  | 'RIGHT'
  | 'DOWN'
  | 'RIGHT_DOWN'
  | 'DOWN_RIGHT'
  | 'UP_RIGHT'
  | 'LEFT_DOWN';

export interface ArrowMeta {
  startDx: number;
  startDy: number;
  stepDx: number;
  stepDy: number;
  symbol: string;
  labelRu: string;
  isHorizontal: boolean;
  isVertical: boolean;
}

export const ARROW_META: Record<ArrowDirection, ArrowMeta> = {
  RIGHT: {
    startDx: 1,
    startDy: 0,
    stepDx: 1,
    stepDy: 0,
    symbol: '→',
    labelRu: 'вправо',
    isHorizontal: true,
    isVertical: false,
  },
  DOWN: {
    startDx: 0,
    startDy: 1,
    stepDx: 0,
    stepDy: 1,
    symbol: '↓',
    labelRu: 'вниз',
    isHorizontal: false,
    isVertical: true,
  },
  RIGHT_DOWN: {
    startDx: 1,
    startDy: 0,
    stepDx: 0,
    stepDy: 1,
    symbol: '↱',
    labelRu: 'справа вниз',
    isHorizontal: false,
    isVertical: true,
  },
  DOWN_RIGHT: {
    startDx: 0,
    startDy: 1,
    stepDx: 1,
    stepDy: 0,
    symbol: '↳',
    labelRu: 'снизу вправо',
    isHorizontal: true,
    isVertical: false,
  },
  UP_RIGHT: {
    startDx: 0,
    startDy: -1,
    stepDx: 1,
    stepDy: 0,
    symbol: '⮑',
    labelRu: 'сверху вправо',
    isHorizontal: true,
    isVertical: false,
  },
  LEFT_DOWN: {
    startDx: -1,
    startDy: 0,
    stepDx: 0,
    stepDy: 1,
    symbol: '⮐',
    labelRu: 'слева вниз',
    isHorizontal: false,
    isVertical: true,
  },
};

export type PuzzleDifficulty = 'EASY' | 'MEDIUM' | 'HARD';

export const DIFFICULTY_LIST: PuzzleDifficulty[] = ['EASY', 'MEDIUM', 'HARD'];

export const DIFFICULTY_META: Record<PuzzleDifficulty, { tier: number; labelRu: string }> = {
  EASY: { tier: 1, labelRu: 'Лёгкий' },
  MEDIUM: { tier: 2, labelRu: 'Средний' },
  HARD: { tier: 3, labelRu: 'Сложный' },
};

export type PuzzleSize = 'MINI' | 'CLASSIC' | 'LARGE' | 'GIANT';

export const SIZE_LIST: PuzzleSize[] = ['MINI', 'CLASSIC', 'LARGE', 'GIANT'];

export const SIZE_META: Record<PuzzleSize, { width: number; height: number; labelRu: string }> = {
  MINI: { width: 9, height: 11, labelRu: 'Мини (9×11)' },
  CLASSIC: { width: 13, height: 17, labelRu: 'Классика (13×17)' },
  LARGE: { width: 16, height: 22, labelRu: 'Большой (16×22)' },
  GIANT: { width: 20, height: 26, labelRu: 'Гигант (20×26)' },
};

export interface ClueEntry {
  id: string;
  clueX: number;
  clueY: number;
  /** 0 = single clue or top half of split cell; 1 = bottom half of split cell. */
  slotIndex: number;
  text: string;
  arrow: ArrowDirection;
  answer: string;
}

export function getClueLetterCoords(clue: ClueEntry): GridPoint[] {
  const meta = ARROW_META[clue.arrow];
  const sx = clue.clueX + meta.startDx;
  const sy = clue.clueY + meta.startDy;
  const coords: GridPoint[] = new Array(clue.answer.length);
  for (let i = 0; i < clue.answer.length; i++) {
    coords[i] = { x: sx + i * meta.stepDx, y: sy + i * meta.stepDy };
  }
  return coords;
}

export function getClueStartPoint(clue: ClueEntry): GridPoint {
  const meta = ARROW_META[clue.arrow];
  return { x: clue.clueX + meta.startDx, y: clue.clueY + meta.startDy };
}

export interface KeywordSpec {
  word: string;
  cells: GridPoint[];
}

export const CURRENT_SCHEMA_VERSION = 1;

export interface ScanwordPuzzle {
  schemaVersion: number;
  id: string;
  title: string;
  packId: string;
  language: string;
  difficulty: PuzzleDifficulty;
  license: string;
  attribution: string;
  width: number;
  height: number;
  seed?: number | null;
  clues: ClueEntry[];
  blocks: GridPoint[];
  keyword?: KeywordSpec | null;
}

export interface ScanwordPack {
  schemaVersion: number;
  id: string;
  title: string;
  description: string;
  difficulty: PuzzleDifficulty;
  sizeLabel: string;
  puzzles: ScanwordPuzzle[];
}

export interface PuzzleProgressSnapshot {
  puzzleId: string;
  /** Map of "x,y" -> single uppercase Russian character */
  entries: Record<string, string>;
  /** Array of "x,y" coordinates revealed via hints */
  revealedCells: string[];
  elapsedSeconds: number;
  hintsUsed: number;
  isSolved: boolean;
  solvedAtEpochMs: number | null;
  updatedAtEpochMs: number;
}

export interface UserBackupBundle {
  schemaVersion: number;
  exportedAtEpochMs: number;
  customPuzzles: ScanwordPuzzle[];
  progress: PuzzleProgressSnapshot[];
}

export interface LetterCell {
  type: 'letter';
  x: number;
  y: number;
  expectedChar: string;
  /** True when crossing clues (or keyword) mix Е and Ё in this shared cell. */
  allowSoftYo?: boolean;
  keywordNumber: number | null;
  clueIds: string[];
}

export function isCellCharCorrect(
  cell: LetterCell,
  entered: string,
  strictYo: boolean,
): boolean {
  return RussianAlphabet.charsEqual(
    entered,
    cell.expectedChar,
    strictYo && !cell.allowSoftYo,
  );
}

export interface ClueSingleCell {
  type: 'clue_single';
  x: number;
  y: number;
  clue: ClueEntry;
}

export interface ClueSplitCell {
  type: 'clue_split';
  x: number;
  y: number;
  topClue: ClueEntry;
  bottomClue: ClueEntry;
}

export interface BlockCell {
  type: 'block';
  x: number;
  y: number;
}

export type GridCell = LetterCell | ClueSingleCell | ClueSplitCell | BlockCell;

export class ScanwordBoard {
  readonly puzzle: ScanwordPuzzle;
  private readonly grid: GridCell[][];
  readonly cluesById: Map<string, ClueEntry>;
  readonly letterCount: number;

  constructor(
    puzzle: ScanwordPuzzle,
    grid: GridCell[][],
    cluesById: Map<string, ClueEntry>,
    letterCount: number,
  ) {
    this.puzzle = puzzle;
    this.grid = grid;
    this.cluesById = cluesById;
    this.letterCount = letterCount;
  }

  get width(): number {
    return this.puzzle.width;
  }

  get height(): number {
    return this.puzzle.height;
  }

  cellAt(x: number, y: number): GridCell | null {
    if (x < 0 || x >= this.width || y < 0 || y >= this.height) return null;
    return this.grid[y][x];
  }

  cluesAtLetter(x: number, y: number): ClueEntry[] {
    const cell = this.cellAt(x, y);
    if (!cell || cell.type !== 'letter') return [];
    const result: ClueEntry[] = [];
    for (const id of cell.clueIds) {
      const c = this.cluesById.get(id);
      if (c) result.push(c);
    }
    return result;
  }

  static fromPuzzle(puzzle: ScanwordPuzzle): ScanwordBoard {
    const clueMap = new Map<string, ClueEntry>();
    const cluesByCell = new Map<string, ClueEntry[]>();
    for (const clue of puzzle.clues) {
      clueMap.set(clue.id, clue);
      const key = RussianAlphabet.cellKey(clue.clueX, clue.clueY);
      const arr = cluesByCell.get(key);
      if (arr) arr.push(clue);
      else cluesByCell.set(key, [clue]);
    }

    const expectedLetters = new Map<string, string>();
    const softYoConflictKeys = new Set<string>();
    const letterClueIds = new Map<string, string[]>();

    for (const clue of puzzle.clues) {
      const coords = getClueLetterCoords(clue);
      for (let i = 0; i < coords.length; i++) {
        const pt = coords[i];
        if (pt.x >= 0 && pt.x < puzzle.width && pt.y >= 0 && pt.y < puzzle.height) {
          const key = RussianAlphabet.cellKey(pt.x, pt.y);
          const ch = clue.answer[i].toUpperCase();
          const prev = expectedLetters.get(key);
          if (!prev) {
            expectedLetters.set(key, ch);
          } else if (prev !== ch && RussianAlphabet.charsEqual(prev, ch, false)) {
            softYoConflictKeys.add(key);
          }
          const ids = letterClueIds.get(key);
          if (ids) ids.push(clue.id);
          else letterClueIds.set(key, [clue.id]);
        }
      }
    }

    const keywordIndexByKey = new Map<string, number>();
    if (puzzle.keyword) {
      const cleanedKw = RussianAlphabet.cleanLettersOnly(puzzle.keyword.word, true);
      puzzle.keyword.cells.forEach((pt, idx) => {
        const key = RussianAlphabet.cellKey(pt.x, pt.y);
        keywordIndexByKey.set(key, idx + 1);
        const kwChar = cleanedKw[idx];
        const prev = expectedLetters.get(key);
        if (prev && kwChar && prev !== kwChar && RussianAlphabet.charsEqual(prev, kwChar, false)) {
          softYoConflictKeys.add(key);
        }
      });
    }

    let letters = 0;
    const grid: GridCell[][] = new Array(puzzle.height);
    for (let y = 0; y < puzzle.height; y++) {
      const row: GridCell[] = new Array(puzzle.width);
      for (let x = 0; x < puzzle.width; x++) {
        const key = RussianAlphabet.cellKey(x, y);
        const cellClues = cluesByCell.get(key);
        if (cellClues && cellClues.length === 1) {
          row[x] = { type: 'clue_single', x, y, clue: cellClues[0] };
        } else if (cellClues && cellClues.length >= 2) {
          const sorted = [...cellClues].sort((a, b) => a.slotIndex - b.slotIndex);
          row[x] = { type: 'clue_split', x, y, topClue: sorted[0], bottomClue: sorted[1] };
        } else if (expectedLetters.has(key)) {
          letters++;
          row[x] = {
            type: 'letter',
            x,
            y,
            expectedChar: expectedLetters.get(key)!,
            allowSoftYo: softYoConflictKeys.has(key),
            keywordNumber: keywordIndexByKey.get(key) ?? null,
            clueIds: letterClueIds.get(key) ?? [],
          };
        } else {
          row[x] = { type: 'block', x, y };
        }
      }
      grid[y] = row;
    }

    return new ScanwordBoard(puzzle, grid, clueMap, letters);
  }
}

export const RussianAlphabet = {
  LETTERS_NO_YO: 'АБВГДЕЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ',
  LETTERS_WITH_YO: 'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ',

  isRussianLetter(ch: string): boolean {
    if (!ch) return false;
    const u = ch.toUpperCase();
    const code = u.charCodeAt(0);
    return (code >= 0x0410 && code <= 0x042f) || code === 0x0401;
  },

  normalizeChar(ch: string, strictYo: boolean): string {
    const u = ch.toUpperCase();
    return !strictYo && u === 'Ё' ? 'Е' : u;
  },

  charsEqual(a: string, b: string, strictYo: boolean): boolean {
    return this.normalizeChar(a, strictYo) === this.normalizeChar(b, strictYo);
  },

  cleanLettersOnly(raw: string, strictYo = true): string {
    let out = '';
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (this.isRussianLetter(ch)) {
        out += this.normalizeChar(ch, strictYo);
      }
    }
    return out;
  },

  cellKey(x: number, y: number): string {
    return `${x},${y}`;
  },

  parseCellKey(key: string): GridPoint | null {
    const parts = key.split(',');
    if (parts.length !== 2) return null;
    const x = Number.parseInt(parts[0], 10);
    const y = Number.parseInt(parts[1], 10);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return { x, y };
  },
};
