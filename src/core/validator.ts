import {
  ARROW_META,
  type ClueEntry,
  getClueLetterCoords,
  getClueStartPoint,
  RussianAlphabet,
  type ScanwordPuzzle,
} from './models';

export const MAX_GRID_DIMENSION = 64;

export interface ValidationResult {
  errors: string[];
  readonly isValid: boolean;
}

export const ScanwordValidator = {
  validate(puzzle: ScanwordPuzzle, allowSoftYoIntersections = true): ValidationResult {
    const errors: string[] = [];

    if (
      !Number.isInteger(puzzle.width) ||
      !Number.isInteger(puzzle.height) ||
      puzzle.width < 3 ||
      puzzle.height < 3 ||
      puzzle.width > MAX_GRID_DIMENSION ||
      puzzle.height > MAX_GRID_DIMENSION
    ) {
      errors.push(`Некорректный размер сетки: ${String(puzzle.width)}x${String(puzzle.height)}`);
      return { errors, isValid: false };
    }
    if (puzzle.clues.length === 0) {
      errors.push('Сканворд не содержит ни одного вопроса');
      return { errors, isValid: false };
    }

    if (Array.isArray(puzzle.blocks)) {
      for (const blk of puzzle.blocks) {
        if (
          !blk ||
          !Number.isInteger(blk.x) ||
          !Number.isInteger(blk.y) ||
          blk.x < 0 ||
          blk.x >= puzzle.width ||
          blk.y < 0 ||
          blk.y >= puzzle.height
        ) {
          errors.push(`Некорректная координата блока: (${String(blk?.x)}, ${String(blk?.y)})`);
          break;
        }
      }
    }

    const seenIds = new Set<string>();
    const clueCells = new Map<string, ClueEntry[]>();

    for (const clue of puzzle.clues) {
      if (seenIds.has(clue.id)) {
        errors.push(`Повторяющийся ID вопроса: ${clue.id}`);
      } else {
        seenIds.add(clue.id);
      }
      if (!clue.text || clue.text.trim().length === 0) {
        errors.push(`Пустой текст вопроса у ${clue.id}`);
      }
      if (clue.answer.length < 2) {
        errors.push(`Слишком короткий ответ у ${clue.id}: '${clue.answer}'`);
      }
      for (let i = 0; i < clue.answer.length; i++) {
        if (!RussianAlphabet.isRussianLetter(clue.answer[i])) {
          errors.push(`Недопустимые символы в ответе '${clue.answer}' (${clue.id})`);
          break;
        }
      }
      if (!Number.isInteger(clue.slotIndex) || (clue.slotIndex !== 0 && clue.slotIndex !== 1)) {
        errors.push(`Некорректный slotIndex у ${clue.id}: ${String(clue.slotIndex)}`);
      }
      if (
        !Number.isInteger(clue.clueX) ||
        !Number.isInteger(clue.clueY) ||
        clue.clueX < 0 ||
        clue.clueX >= puzzle.width ||
        clue.clueY < 0 ||
        clue.clueY >= puzzle.height
      ) {
        errors.push(`Клетка вопроса ${clue.id} вне поля: (${String(clue.clueX)}, ${String(clue.clueY)})`);
        continue;
      }
      const key = RussianAlphabet.cellKey(clue.clueX, clue.clueY);
      const list = clueCells.get(key);
      if (list) list.push(clue);
      else clueCells.set(key, [clue]);
    }

    for (const [key, list] of clueCells.entries()) {
      if (list.length > 2) {
        errors.push(`Больше 2 вопросов в одной клетке (${key})`);
      }
      if (list.length === 2) {
        const slots = new Set(list.map((c) => c.slotIndex));
        if (!slots.has(0) || !slots.has(1)) {
          errors.push(`У сдвоенной клетки (${key}) должны быть slotIndex 0 и 1`);
        }
      }
    }

    const expectedLetters = new Map<string, { char: string; clueId: string }>();
    const normalizedAnswers = new Set<string>();

    for (const clue of puzzle.clues) {
      const normAnswer = RussianAlphabet.cleanLettersOnly(clue.answer, false);
      if (normalizedAnswers.has(normAnswer)) {
        errors.push(`Дубликат ответа в сканворде: ${clue.answer}`);
      } else {
        normalizedAnswers.add(normAnswer);
      }

      const coords = !Number.isInteger(clue.clueX) || !Number.isInteger(clue.clueY)
        ? []
        : getClueLetterCoords(clue);
      for (let i = 0; i < coords.length; i++) {
        const pt = coords[i];
        if (pt.x < 0 || pt.x >= puzzle.width || pt.y < 0 || pt.y >= puzzle.height) {
          errors.push(
            `Слово '${clue.answer}' (${clue.id}) выходит за границы поля в (${pt.x}, ${pt.y})`,
          );
        } else {
          const key = RussianAlphabet.cellKey(pt.x, pt.y);
          if (clueCells.has(key)) {
            errors.push(
              `Слово '${clue.answer}' (${clue.id}) наезжает на клетку вопроса (${pt.x}, ${pt.y})`,
            );
          }
          const ch = clue.answer[i].toUpperCase();
          const prev = expectedLetters.get(key);
          if (!prev) {
            expectedLetters.set(key, { char: ch, clueId: clue.id });
          } else if (!RussianAlphabet.charsEqual(prev.char, ch, !allowSoftYoIntersections)) {
            errors.push(
              `Конфликт букв в (${pt.x}, ${pt.y}): '${prev.char}' (${prev.clueId}) != '${ch}' (${clue.id})`,
            );
          }
        }
      }
    }

    const horizontalStarts = new Set<string>();
    const verticalStarts = new Set<string>();
    for (const clue of puzzle.clues) {
      if (!Number.isInteger(clue.clueX) || !Number.isInteger(clue.clueY)) continue;
      const start = getClueStartPoint(clue);
      const startKey = RussianAlphabet.cellKey(start.x, start.y);
      if (ARROW_META[clue.arrow].isHorizontal) {
        if (horizontalStarts.has(startKey)) {
          errors.push(`Два горизонтальных слова начинаются в одной клетке (${start.x}, ${start.y})`);
        } else {
          horizontalStarts.add(startKey);
        }
      } else {
        if (verticalStarts.has(startKey)) {
          errors.push(`Два вертикальных слова начинаются в одной клетке (${start.x}, ${start.y})`);
        } else {
          verticalStarts.add(startKey);
        }
      }
    }

    if (puzzle.keyword) {
      const kw = puzzle.keyword;
      const cleanedKw = RussianAlphabet.cleanLettersOnly(kw.word, true);
      if (cleanedKw.length !== kw.cells.length) {
        errors.push(
          `Длина ключевого слова '${kw.word}' (${cleanedKw.length}) != количеству клеток (${kw.cells.length})`,
        );
      } else {
        const uniqueKeys = new Set<string>();
        kw.cells.forEach((pt, idx) => {
          if (!pt || !Number.isInteger(pt.x) || !Number.isInteger(pt.y)) {
            errors.push(`Некорректная координата клетки ключевого слова #${idx}`);
            return;
          }
          const key = RussianAlphabet.cellKey(pt.x, pt.y);
          if (uniqueKeys.has(key)) {
            errors.push(`Повторяющаяся клетка ключевого слова (${pt.x}, ${pt.y})`);
          } else {
            uniqueKeys.add(key);
          }
          const expected = expectedLetters.get(key)?.char;
          if (!expected) {
            errors.push(`Клетка ключевого слова (${pt.x}, ${pt.y}) не является буквенной`);
          } else if (
            !RussianAlphabet.charsEqual(expected, cleanedKw[idx], !allowSoftYoIntersections)
          ) {
            errors.push(
              `Буква ключевого слова #${idx} '${cleanedKw[idx]}' не совпадает с сеткой '${expected}'`,
            );
          }
        });
      }
    }

    return { errors, isValid: errors.length === 0 };
  },
};
