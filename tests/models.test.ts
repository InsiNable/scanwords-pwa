import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ScanwordCodec } from '../src/core/codec';
import {
  CURRENT_SCHEMA_VERSION,
  isCellCharCorrect,
  RussianAlphabet,
  ScanwordBoard,
  type ScanwordPuzzle,
} from '../src/core/models';
import { ScanwordValidator } from '../src/core/validator';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const assetsDir = path.resolve(__dirname, '..', 'public', 'assets');

function basePuzzle(overrides: Partial<ScanwordPuzzle>): ScanwordPuzzle {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id: 'test_01',
    title: 'Тестовый',
    packId: 'custom',
    language: 'ru',
    difficulty: 'MEDIUM',
    license: 'GPL-3.0-or-later',
    attribution: '',
    width: 6,
    height: 5,
    clues: [],
    blocks: [],
    keyword: null,
    ...overrides,
  };
}

describe('ScanwordModels, Validator & Codec', () => {
  it('validates split clue cell, arrows, intersections and keyword', () => {
    const puzzle = basePuzzle({
      clues: [
        { id: 'c1', clueX: 0, clueY: 0, slotIndex: 0, text: 'Домашний питомец', arrow: 'RIGHT', answer: 'КОТ' },
        { id: 'c2', clueX: 0, clueY: 0, slotIndex: 1, text: 'Полосатое насекомое', arrow: 'DOWN', answer: 'ОСА' },
        { id: 'c3', clueX: 2, clueY: 1, slotIndex: 0, text: 'Ночная птица', arrow: 'RIGHT_DOWN', answer: 'СОВА' },
      ],
      keyword: {
        word: 'КОС',
        cells: [
          { x: 1, y: 0 },
          { x: 2, y: 0 },
          { x: 0, y: 2 },
        ],
      },
    });

    const result = ScanwordValidator.validate(puzzle);
    expect(result.errors).toEqual([]);
    expect(result.isValid).toBe(true);

    const board = ScanwordBoard.fromPuzzle(puzzle);
    expect(board.cellAt(0, 0)?.type).toBe('clue_split');
    const c10 = board.cellAt(1, 0);
    expect(c10?.type).toBe('letter');
    if (c10?.type === 'letter') {
      expect(c10.expectedChar).toBe('К');
      expect(c10.keywordNumber).toBe(1);
    }
  });

  it('detects letter mismatch on intersection', () => {
    const invalid = basePuzzle({
      id: 'bad_01',
      width: 5,
      height: 5,
      clues: [
        { id: 'c1', clueX: 0, clueY: 0, slotIndex: 0, text: 'Животное', arrow: 'RIGHT', answer: 'КОТ' },
        { id: 'c2', clueX: 1, clueY: 1, slotIndex: 0, text: 'Дерево', arrow: 'UP_RIGHT', answer: 'ДУБ' },
      ],
    });

    const result = ScanwordValidator.validate(invalid);
    expect(result.isValid).toBe(false);
    expect(result.errors.some((e) => e.includes('Конфликт букв'))).toBe(true);
  });

  it('codec roundtrip auto-detects single puzzle, pack and backup', () => {
    const puzzle = basePuzzle({
      id: 'rt_1',
      title: 'Раундтрип',
      width: 5,
      height: 4,
      clues: [
        { id: 'c1', clueX: 0, clueY: 0, slotIndex: 0, text: 'Хищник', arrow: 'RIGHT', answer: 'ВОЛК' },
      ],
    });

    const single = ScanwordCodec.decodeImportedDocument(ScanwordCodec.encodePuzzle(puzzle));
    expect(single.kind).toBe('single');
    if (single.kind === 'single') {
      expect(single.puzzle.id).toBe(puzzle.id);
      expect(single.puzzle.clues).toEqual(puzzle.clues);
    }

    const pack = {
      schemaVersion: 1,
      id: 'p1',
      title: 'Пак',
      description: 'Тест',
      difficulty: 'EASY' as const,
      sizeLabel: '',
      puzzles: [puzzle],
    };
    const decPack = ScanwordCodec.decodeImportedDocument(ScanwordCodec.encodePack(pack));
    expect(decPack.kind).toBe('pack');
    if (decPack.kind === 'pack') {
      expect(decPack.pack.puzzles).toHaveLength(1);
    }

    const backup = {
      schemaVersion: 1,
      exportedAtEpochMs: 1234,
      customPuzzles: [puzzle],
      progress: [],
    };
    const decBackup = ScanwordCodec.decodeImportedDocument(ScanwordCodec.encodeBackup(backup));
    expect(decBackup.kind).toBe('backup');
  });

  it('russian alphabet soft and strict yo comparison', () => {
    expect(RussianAlphabet.charsEqual('Ё', 'Е', false)).toBe(true);
    expect(RussianAlphabet.charsEqual('Ё', 'Е', true)).toBe(false);
    expect(RussianAlphabet.cleanLettersOnly(' Ёжик! ', false)).toBe('ЕЖИК');
    expect(RussianAlphabet.cleanLettersOnly(' Ёжик! ', true)).toBe('ЁЖИК');
  });

  it('decodes and validates all 4 starter packs (70 puzzles) with 0 errors', () => {
    const packsDir = path.join(assetsDir, 'packs');
    const packFiles = fs.readdirSync(packsDir).filter((f) => f.endsWith('.scw.json')).sort();
    expect(packFiles).toHaveLength(4);

    let totalPuzzles = 0;
    for (const file of packFiles) {
      const raw = fs.readFileSync(path.join(packsDir, file), 'utf8');
      const pack = ScanwordCodec.decodePack(raw);
      expect(pack.puzzles.length).toBeGreaterThan(0);
      for (const puzzle of pack.puzzles) {
        totalPuzzles++;
        const validation = ScanwordValidator.validate(puzzle);
        expect(validation.errors, `Pack ${file} puzzle ${puzzle.id}`).toEqual([]);

        // Verify every starter puzzle is 100% solvable in both soft and strict Ё modes
        const board = ScanwordBoard.fromPuzzle(puzzle);
        for (let y = 0; y < board.height; y++) {
          for (let x = 0; x < board.width; x++) {
            const cell = board.cellAt(x, y);
            if (cell?.type === 'letter') {
              for (const clue of board.cluesAtLetter(x, y)) {
                const idx =
                  clue.arrow === 'RIGHT' || clue.arrow === 'DOWN_RIGHT' || clue.arrow === 'UP_RIGHT'
                    ? x - (clue.clueX + (clue.arrow === 'RIGHT' ? 1 : 0))
                    : y - (clue.clueY + (clue.arrow === 'DOWN' ? 1 : 0));
                const clueCh = clue.answer[idx].toUpperCase();
                expect(
                  isCellCharCorrect(cell, clueCh, true),
                  `Strict Ё solvability failed in ${puzzle.id} at (${x},${y})`,
                ).toBe(true);
              }
            }
          }
        }
      }
    }
    expect(totalPuzzles).toBe(70);
  });

  it('rejects NaN, floating-point, and oversized dimensions/coordinates and sanitizes progress numbers', () => {
    const validClue = {
      id: 'c1',
      clueX: 0,
      clueY: 0,
      slotIndex: 0,
      text: 'Вопрос',
      arrow: 'RIGHT',
      answer: 'КОТ',
    };

    const nanWidth = ScanwordCodec.decodePuzzle(
      JSON.stringify({ id: 'bad_nan', width: 'abc', height: 5, clues: [validClue] }),
    );
    expect(ScanwordValidator.validate(nanWidth).isValid).toBe(false);

    const floatDims = ScanwordCodec.decodePuzzle(
      JSON.stringify({ id: 'bad_float', width: 6.5, height: 5.5, clues: [validClue] }),
    );
    expect(ScanwordValidator.validate(floatDims).isValid).toBe(false);

    const hugeDims = ScanwordCodec.decodePuzzle(
      JSON.stringify({ id: 'bad_huge', width: 100000, height: 100000, clues: [validClue] }),
    );
    expect(ScanwordValidator.validate(hugeDims).isValid).toBe(false);

    const floatCoord = ScanwordCodec.decodePuzzle(
      JSON.stringify({
        id: 'bad_coord',
        width: 6,
        height: 5,
        clues: [{ ...validClue, clueX: 0.5 }],
      }),
    );
    expect(ScanwordValidator.validate(floatCoord).isValid).toBe(false);

    const badBackup = ScanwordCodec.decodeBackup(
      JSON.stringify({
        schemaVersion: 1,
        customPuzzles: [],
        progress: [
          {
            puzzleId: 'p1',
            entries: {},
            revealedCells: [],
            elapsedSeconds: 'not_a_number',
            hintsUsed: -5,
            isSolved: false,
            solvedAtEpochMs: 'bad',
            updatedAtEpochMs: null,
          },
        ],
      }),
    );
    expect(badBackup.progress[0].elapsedSeconds).toBe(0);
    expect(badBackup.progress[0].hintsUsed).toBe(0);
    expect(badBackup.progress[0].solvedAtEpochMs).toBeNull();
    expect(badBackup.progress[0].updatedAtEpochMs).toBe(0);
  });
});
