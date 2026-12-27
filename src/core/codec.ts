import {
  ARROW_META,
  type ArrowDirection,
  type ClueEntry,
  CURRENT_SCHEMA_VERSION,
  DIFFICULTY_META,
  type GridPoint,
  type KeywordSpec,
  type PuzzleDifficulty,
  type PuzzleProgressSnapshot,
  type ScanwordPack,
  type ScanwordPuzzle,
  type UserBackupBundle,
} from './models';

export type ImportedDocument =
  | { kind: 'single'; puzzle: ScanwordPuzzle }
  | { kind: 'pack'; pack: ScanwordPack }
  | { kind: 'backup'; backup: UserBackupBundle };

function asRecord(val: unknown, label: string): Record<string, unknown> {
  if (!val || typeof val !== 'object' || Array.isArray(val)) {
    throw new Error(`Некорректный JSON-объект: ${label}`);
  }
  return val as Record<string, unknown>;
}

function normalizePoint(raw: unknown): GridPoint {
  const o = asRecord(raw, 'GridPoint');
  return { x: Number(o.x), y: Number(o.y) };
}

function normalizeDifficulty(raw: unknown): PuzzleDifficulty {
  if (typeof raw === 'string' && raw in DIFFICULTY_META) {
    return raw as PuzzleDifficulty;
  }
  return 'MEDIUM';
}

function normalizeArrow(raw: unknown): ArrowDirection {
  if (typeof raw === 'string' && raw in ARROW_META) {
    return raw as ArrowDirection;
  }
  throw new Error(`Неизвестное направление стрелки: ${String(raw)}`);
}

function normalizeClue(raw: unknown): ClueEntry {
  const o = asRecord(raw, 'ClueEntry');
  return {
    id: String(o.id ?? ''),
    clueX: Number(o.clueX),
    clueY: Number(o.clueY),
    slotIndex: o.slotIndex != null ? Number(o.slotIndex) : 0,
    text: String(o.text ?? ''),
    arrow: normalizeArrow(o.arrow),
    answer: String(o.answer ?? ''),
  };
}

function normalizeKeyword(raw: unknown): KeywordSpec | null {
  if (raw == null) return null;
  const o = asRecord(raw, 'KeywordSpec');
  const cellsRaw = Array.isArray(o.cells) ? o.cells : [];
  return {
    word: String(o.word ?? ''),
    cells: cellsRaw.map(normalizePoint),
  };
}

export function normalizePuzzle(raw: unknown): ScanwordPuzzle {
  const o = asRecord(raw, 'ScanwordPuzzle');
  const cluesRaw = Array.isArray(o.clues) ? o.clues : [];
  const blocksRaw = Array.isArray(o.blocks) ? o.blocks : [];
  return {
    schemaVersion: o.schemaVersion != null ? Number(o.schemaVersion) : CURRENT_SCHEMA_VERSION,
    id: String(o.id ?? ''),
    title: String(o.title ?? 'Сканворд'),
    packId: typeof o.packId === 'string' ? o.packId : 'custom',
    language: typeof o.language === 'string' ? o.language : 'ru',
    difficulty: normalizeDifficulty(o.difficulty),
    license: typeof o.license === 'string' ? o.license : 'GPL-3.0-or-later',
    attribution: typeof o.attribution === 'string' ? o.attribution : '',
    width: Number(o.width),
    height: Number(o.height),
    seed: o.seed != null ? Number(o.seed) : null,
    clues: cluesRaw.map(normalizeClue),
    blocks: blocksRaw.map(normalizePoint),
    keyword: normalizeKeyword(o.keyword),
  };
}

export function normalizePack(raw: unknown): ScanwordPack {
  const o = asRecord(raw, 'ScanwordPack');
  const puzzlesRaw = Array.isArray(o.puzzles) ? o.puzzles : [];
  return {
    schemaVersion: o.schemaVersion != null ? Number(o.schemaVersion) : CURRENT_SCHEMA_VERSION,
    id: String(o.id ?? ''),
    title: String(o.title ?? 'Сборник'),
    description: typeof o.description === 'string' ? o.description : '',
    difficulty: normalizeDifficulty(o.difficulty),
    sizeLabel: typeof o.sizeLabel === 'string' ? o.sizeLabel : '',
    puzzles: puzzlesRaw.map(normalizePuzzle),
  };
}

function toNonNegInt(raw: unknown, fallback = 0): number {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

export function normalizeProgressSnapshot(raw: unknown): PuzzleProgressSnapshot {
  const o = asRecord(raw, 'PuzzleProgressSnapshot');
  const entriesObj: Record<string, string> = {};
  if (o.entries && typeof o.entries === 'object' && !Array.isArray(o.entries)) {
    for (const [k, v] of Object.entries(o.entries as Record<string, unknown>)) {
      if (typeof v === 'string' && v.length > 0) entriesObj[k] = v[0];
    }
  }
  const revealed = Array.isArray(o.revealedCells)
    ? o.revealedCells.filter((x): x is string => typeof x === 'string')
    : [];
  let solvedAtEpochMs: number | null = null;
  if (o.solvedAtEpochMs != null) {
    const n = Number(o.solvedAtEpochMs);
    if (Number.isFinite(n) && n > 0) solvedAtEpochMs = Math.floor(n);
  }
  return {
    puzzleId: String(o.puzzleId ?? ''),
    entries: entriesObj,
    revealedCells: revealed,
    elapsedSeconds: toNonNegInt(o.elapsedSeconds, 0),
    hintsUsed: toNonNegInt(o.hintsUsed, 0),
    isSolved: Boolean(o.isSolved),
    solvedAtEpochMs,
    updatedAtEpochMs: toNonNegInt(o.updatedAtEpochMs, 0),
  };
}

export function normalizeBackup(raw: unknown): UserBackupBundle {
  const o = asRecord(raw, 'UserBackupBundle');
  const customPuzzles = Array.isArray(o.customPuzzles)
    ? o.customPuzzles.map(normalizePuzzle)
    : [];
  const progress = Array.isArray(o.progress)
    ? o.progress.map(normalizeProgressSnapshot)
    : [];
  return {
    schemaVersion: o.schemaVersion != null ? Number(o.schemaVersion) : 1,
    exportedAtEpochMs: o.exportedAtEpochMs != null ? Number(o.exportedAtEpochMs) : Date.now(),
    customPuzzles,
    progress,
  };
}

export const ScanwordCodec = {
  encodePuzzle(puzzle: ScanwordPuzzle, pretty = true): string {
    return JSON.stringify(puzzle, null, pretty ? 2 : undefined);
  },

  decodePuzzle(raw: string): ScanwordPuzzle {
    return normalizePuzzle(JSON.parse(raw));
  },

  encodePack(pack: ScanwordPack, pretty = false): string {
    return JSON.stringify(pack, null, pretty ? 2 : undefined);
  },

  decodePack(raw: string): ScanwordPack {
    return normalizePack(JSON.parse(raw));
  },

  encodeBackup(backup: UserBackupBundle): string {
    return JSON.stringify(backup, null, 2);
  },

  decodeBackup(raw: string): UserBackupBundle {
    return normalizeBackup(JSON.parse(raw));
  },

  /**
   * Auto-detects whether an imported JSON file is a single .scw.json puzzle,
   * a pack of puzzles, or a user backup bundle.
   */
  decodeImportedDocument(raw: string): ImportedDocument {
    const parsed = asRecord(JSON.parse(raw), 'ImportedDocument');
    if ('puzzles' in parsed) {
      return { kind: 'pack', pack: normalizePack(parsed) };
    }
    if ('progress' in parsed || 'customPuzzles' in parsed) {
      return { kind: 'backup', backup: normalizeBackup(parsed) };
    }
    if ('clues' in parsed) {
      return { kind: 'single', puzzle: normalizePuzzle(parsed) };
    }
    throw new Error(
      'Неизвестный формат JSON: ожидается файл сканворда (.scw.json), сборника или резервной копии.',
    );
  },
};
