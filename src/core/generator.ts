import { type LexiconEntry, type LexiconIndex, WILDCARD } from './lexiconIndex';
import {
  type ArrowDirection,
  type ClueEntry,
  CURRENT_SCHEMA_VERSION,
  DIFFICULTY_META,
  type GridPoint,
  type KeywordSpec,
  type PuzzleDifficulty,
  type PuzzleSize,
  RussianAlphabet,
  type ScanwordPuzzle,
  SIZE_META,
} from './models';
import { SeededRandom } from './prng';
import { ScanwordValidator } from './validator';

export interface GenerationConfig {
  size: PuzzleSize;
  difficulty: PuzzleDifficulty;
  allowSplitClues: boolean;
  includeKeyword: boolean;
  seed: number;
  timeBudgetMs: number;
  title?: string;
  id?: string;
  packId?: string;
}

export interface GenerationMetrics {
  elapsedMs: number;
  wordCount: number;
  letterCells: number;
  clueCells: number;
  splitClueCells: number;
  blockCells: number;
  densityPercent: number;
}

export interface GenerationOutcome {
  puzzle: ScanwordPuzzle;
  metrics: GenerationMetrics;
}

interface PlacedWord {
  entry: LexiconEntry;
  clueCell: GridPoint;
  arrow: ArrowDirection;
  startX: number;
  startY: number;
  isHorizontal: boolean;
}

interface CandidatePlacement {
  entry: LexiconEntry;
  clueCell: GridPoint;
  arrow: ArrowDirection;
  startX: number;
  startY: number;
  isHorizontal: boolean;
  crossings: number;
  score: number;
}

interface TierPlan {
  preferredTier: number;
  fallbackTier: number | null;
  emergencyTier: number | null;
}

class MutableBoard {
  readonly width: number;
  readonly height: number;
  readonly letters: string[][];
  readonly hasHoriz: Uint8Array[];
  readonly hasVert: Uint8Array[];
  readonly noLetter: Uint8Array[];
  readonly clueCount: Uint8Array[];
  readonly placedWords: PlacedWord[] = [];
  readonly usedNormWords = new Set<string>();
  readonly letterPoints: GridPoint[] = [];
  readonly tierCounts = new Int32Array(4);

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.letters = Array.from({ length: height }, () => new Array<string>(width).fill(''));
    this.hasHoriz = Array.from({ length: height }, () => new Uint8Array(width));
    this.hasVert = Array.from({ length: height }, () => new Uint8Array(width));
    this.noLetter = Array.from({ length: height }, () => new Uint8Array(width));
    this.clueCount = Array.from({ length: height }, () => new Uint8Array(width));
  }

  inBounds(x: number, y: number): boolean {
    return x >= 0 && x < this.width && y >= 0 && y < this.height;
  }

  isLetter(x: number, y: number): boolean {
    return this.inBounds(x, y) && this.letters[y][x] !== '';
  }

  canHostClue(x: number, y: number, maxCluesPerCell: number): boolean {
    return this.inBounds(x, y) && this.letters[y][x] === '' && this.clueCount[y][x] < maxCluesPerCell;
  }

  place(p: PlacedWord): void {
    const word = p.entry.normWord;
    const dx = p.isHorizontal ? 1 : 0;
    const dy = p.isHorizontal ? 0 : 1;

    const bx = p.startX - dx;
    const by = p.startY - dy;
    if (this.inBounds(bx, by)) this.noLetter[by][bx] = 1;
    const ax = p.startX + word.length * dx;
    const ay = p.startY + word.length * dy;
    if (this.inBounds(ax, ay)) this.noLetter[ay][ax] = 1;

    this.clueCount[p.clueCell.y][p.clueCell.x]++;
    this.noLetter[p.clueCell.y][p.clueCell.x] = 1;

    for (let i = 0; i < word.length; i++) {
      const cx = p.startX + i * dx;
      const cy = p.startY + i * dy;
      if (this.letters[cy][cx] === '') {
        this.letters[cy][cx] = word[i];
        this.letterPoints.push({ x: cx, y: cy });
      }
      if (p.isHorizontal) this.hasHoriz[cy][cx] = 1;
      else this.hasVert[cy][cx] = 1;
    }

    this.placedWords.push(p);
    this.usedNormWords.add(word);
    const t = Math.max(1, Math.min(3, p.entry.tier));
    this.tierCounts[t]++;
  }
}

const ARROW_SPLIT_ORDER: Record<ArrowDirection, number> = {
  UP_RIGHT: 0,
  RIGHT: 1,
  LEFT_DOWN: 2,
  RIGHT_DOWN: 3,
  DOWN_RIGHT: 4,
  DOWN: 5,
};

export const MEDIUM_TARGET_TIER2_RATIO = 0.65;
export const HARD_TARGET_TIER3_RATIO = 0.74;

/**
 * Offline Russian Scanword generator using Constructive Interleaving Growth.
 * 1:1 port of ScanwordGenerator.kt.
 */
export class ScanwordGenerator {
  private readonly lexicon: LexiconIndex;

  constructor(lexicon: LexiconIndex) {
    this.lexicon = lexicon;
  }

  private planTiersForNextWord(
    board: MutableBoard,
    difficulty: PuzzleDifficulty,
    rng: SeededRandom,
  ): TierPlan {
    if (difficulty === 'EASY') {
      return { preferredTier: 1, fallbackTier: null, emergencyTier: null };
    }
    if (difficulty === 'MEDIUM') {
      const total = board.placedWords.length;
      const preferTier2 =
        total === 0
          ? rng.nextFloat() < MEDIUM_TARGET_TIER2_RATIO
          : board.tierCounts[2] / total < MEDIUM_TARGET_TIER2_RATIO;
      return preferTier2
        ? { preferredTier: 2, fallbackTier: 1, emergencyTier: null }
        : { preferredTier: 1, fallbackTier: 2, emergencyTier: null };
    }
    // HARD: unites Tier 3 + Tier 2 with ~70% target preference for Tier 3, 0% Tier 1
    const total23 = board.tierCounts[2] + board.tierCounts[3];
    const preferTier3 =
      total23 === 0
        ? rng.nextFloat() < HARD_TARGET_TIER3_RATIO
        : board.tierCounts[3] / total23 < HARD_TARGET_TIER3_RATIO;
    return preferTier3
      ? { preferredTier: 3, fallbackTier: 2, emergencyTier: null }
      : { preferredTier: 2, fallbackTier: 3, emergencyTier: null };
  }

  generate(config: GenerationConfig): GenerationOutcome {
    const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const startMs = now();
    const deadlineMs = startMs + config.timeBudgetMs;
    const masterRng = new SeededRandom(config.seed);

    const minAttempts =
      config.size === 'MINI'
        ? 16
        : config.size === 'CLASSIC'
          ? 12
          : config.size === 'LARGE'
            ? 8
            : 6;
    const maxAttempts =
      config.size === 'MINI'
        ? 40
        : config.size === 'CLASSIC'
          ? 28
          : config.size === 'LARGE'
            ? 18
            : 12;

    const dims = SIZE_META[config.size];
    let bestOutcome: GenerationOutcome | null = null;
    let bestQuality = -Infinity;
    let attempt = 0;

    while (attempt < maxAttempts && (attempt < minAttempts || now() < deadlineMs)) {
      attempt++;
      const attemptRng = new SeededRandom(masterRng.nextSeed());
      const board = this.buildSingleBoard(
        dims.width,
        dims.height,
        config.difficulty,
        config.allowSplitClues,
        attemptRng,
      );

      const outcome = this.assembleOutcome(config, board, attemptRng, startMs);
      if (!outcome) continue;

      const m = outcome.metrics;
      const activeCells = m.letterCells + m.clueCells;
      const quality = activeCells * 4 + m.letterCells * 3 + m.wordCount * 6 + m.splitClueCells * 5;
      if (quality > bestQuality) {
        bestQuality = quality;
        bestOutcome = outcome;
      }
    }

    if (!bestOutcome) {
      throw new Error(`Не удалось сгенерировать сканворд (${config.size}, ${config.difficulty})`);
    }
    return bestOutcome;
  }

  private buildSingleBoard(
    width: number,
    height: number,
    difficulty: PuzzleDifficulty,
    allowSplitClues: boolean,
    rng: SeededRandom,
  ): MutableBoard {
    const board = new MutableBoard(width, height);
    const maxCluesPerCell = allowSplitClues ? 2 : 1;

    // Reserve Row 0 and Col 0 as outer clue frame
    for (let x = 0; x < width; x++) board.noLetter[0][x] = 1;
    for (let y = 0; y < height; y++) board.noLetter[y][0] = 1;

    const seedLen = Math.max(3, Math.min(width - 2, rng.nextRange(5, 8)));
    const seedPattern = new Array<string>(seedLen).fill(WILDCARD);
    const seedPlan = this.planTiersForNextWord(board, difficulty, rng);
    const seedEntry =
      this.lexicon.findSteeredCandidates(
        seedPattern,
        seedPlan.preferredTier,
        seedPlan.fallbackTier,
        1,
        board.usedNormWords,
        rng,
        20,
      )[0] ?? this.lexicon.findCandidates(seedPattern, 3, board.usedNormWords, rng, 10)[0];

    const seedY = rng.nextRange(1, Math.min(3, height - 2));
    board.place({
      entry: seedEntry,
      clueCell: { x: 0, y: seedY },
      arrow: 'RIGHT',
      startX: 1,
      startY: seedY,
      isHorizontal: true,
    });

    const maxWordsGoal = Math.floor((width * height) / 3);
    let stagnation = 0;

    while (board.placedWords.length < maxWordsGoal && stagnation < 3) {
      const tierPlan = this.planTiersForNextWord(board, difficulty, rng);
      const best = this.findBestCrossingPlacement(board, tierPlan, maxCluesPerCell, rng, false);
      if (best) {
        board.place({
          entry: best.entry,
          clueCell: best.clueCell,
          arrow: best.arrow,
          startX: best.startX,
          startY: best.startY,
          isHorizontal: best.isHorizontal,
        });
        stagnation = 0;
      } else {
        const bridge = this.findPocketSeedPlacement(board, tierPlan, maxCluesPerCell, rng);
        if (bridge) {
          board.place({
            entry: bridge.entry,
            clueCell: bridge.clueCell,
            arrow: bridge.arrow,
            startX: bridge.startX,
            startY: bridge.startY,
            isHorizontal: bridge.isHorizontal,
          });
          stagnation = 0;
        } else {
          stagnation++;
        }
      }
    }

    let polishGuard = 0;
    while (polishGuard++ < 30) {
      const polishPlan = this.planTiersForNextWord(board, difficulty, rng);
      const extra = this.findBestCrossingPlacement(board, polishPlan, maxCluesPerCell, rng, true);
      if (!extra) break;
      board.place({
        entry: extra.entry,
        clueCell: extra.clueCell,
        arrow: extra.arrow,
        startX: extra.startX,
        startY: extra.startY,
        isHorizontal: extra.isHorizontal,
      });
    }

    return board;
  }

  private findBestCrossingPlacement(
    board: MutableBoard,
    tierPlan: TierPlan,
    maxCluesPerCell: number,
    rng: SeededRandom,
    preferShortFill: boolean,
  ): CandidatePlacement | null {
    const anchors: Array<{ pt: GridPoint; isHorizontal: boolean }> = [];
    for (let i = 0; i < board.letterPoints.length; i++) {
      const pt = board.letterPoints[i];
      if (!board.hasHoriz[pt.y][pt.x]) anchors.push({ pt, isHorizontal: true });
      if (!board.hasVert[pt.y][pt.x]) anchors.push({ pt, isHorizontal: false });
    }
    if (anchors.length === 0) return null;
    rng.shuffle(anchors);

    const maxAnchorsToInspect = preferShortFill ? anchors.length : Math.min(anchors.length, 64);
    const maxWordLen = preferShortFill ? 6 : 9;

    const topPool: CandidatePlacement[] = [];

    for (let i = 0; i < maxAnchorsToInspect; i++) {
      const { pt: anchor, isHorizontal } = anchors[i];
      const dx = isHorizontal ? 1 : 0;
      const dy = isHorizontal ? 0 : 1;

      const maxBack = this.computeReach(board, anchor.x, anchor.y, -dx, -dy, isHorizontal, maxWordLen - 1);
      const maxFwd = this.computeReach(board, anchor.x, anchor.y, dx, dy, isHorizontal, maxWordLen - 1);

      for (let back = 0; back <= maxBack; back++) {
        const sx = anchor.x - back * dx;
        const sy = anchor.y - back * dy;
        if (board.isLetter(sx - dx, sy - dy)) continue;

        const clueChoice = this.pickBestClueCell(board, sx, sy, isHorizontal, maxCluesPerCell, rng);
        if (!clueChoice) continue;

        const minFwd = Math.max(0, 3 - 1 - back);
        const upperFwd = Math.min(maxFwd, maxWordLen - 1 - back);
        if (minFwd > upperFwd) continue;

        for (let fwd = minFwd; fwd <= upperFwd; fwd++) {
          const len = back + 1 + fwd;
          const ex = sx + (len - 1) * dx;
          const ey = sy + (len - 1) * dy;
          if (board.isLetter(ex + dx, ey + dy)) continue;

          const pattern = new Array<string>(len);
          let crossings = 0;
          let valid = true;
          for (let k = 0; k < len; k++) {
            const cx = sx + k * dx;
            const cy = sy + k * dy;
            if (board.noLetter[cy][cx]) {
              valid = false;
              break;
            }
            const ch = board.letters[cy][cx];
            if (ch !== '') {
              if ((isHorizontal && board.hasHoriz[cy][cx]) || (!isHorizontal && board.hasVert[cy][cx])) {
                valid = false;
                break;
              }
              pattern[k] = ch;
              crossings++;
            } else {
              if (isHorizontal) {
                if (board.isLetter(cx, cy - 1) || board.isLetter(cx, cy + 1)) {
                  valid = false;
                  break;
                }
              } else {
                if (board.isLetter(cx - 1, cy) || board.isLetter(cx + 1, cy)) {
                  valid = false;
                  break;
                }
              }
              pattern[k] = WILDCARD;
            }
          }
          if (!valid || crossings === 0 || crossings === len) continue;

          const candidates = this.lexicon.findSteeredCandidates(
            pattern,
            tierPlan.preferredTier,
            tierPlan.fallbackTier,
            tierPlan.emergencyTier,
            board.usedNormWords,
            rng,
            6,
          );
          if (candidates.length === 0) continue;

          const chosen = candidates[0];
          const { clueCell, arrow } = clueChoice;
          const isReusingClue = board.clueCount[clueCell.y][clueCell.x] === 1;
          const isBorderClue = clueCell.x === 0 || clueCell.y === 0;
          const isStraightArrow = arrow === 'RIGHT' || arrow === 'DOWN';
          const tierBonus =
            chosen.tier === tierPlan.preferredTier
              ? 14
              : chosen.tier === tierPlan.fallbackTier
                ? 4
                : -12;

          const score =
            crossings * 32 +
            len * 4 +
            (isReusingClue ? 18 : 0) +
            (isBorderClue ? 10 : 0) +
            (isStraightArrow ? 4 : 0) +
            tierBonus +
            rng.nextInt(5);

          const placement: CandidatePlacement = {
            entry: chosen,
            clueCell,
            arrow,
            startX: sx,
            startY: sy,
            isHorizontal,
            crossings,
            score,
          };

          if (topPool.length < 6) {
            topPool.push(placement);
          } else {
            let minIdx = 0;
            for (let t = 1; t < topPool.length; t++) {
              if (topPool[t].score < topPool[minIdx].score) minIdx = t;
            }
            if (score > topPool[minIdx].score) {
              topPool[minIdx] = placement;
            }
          }
        }
      }
    }

    if (topPool.length === 0) return null;
    topPool.sort((a, b) => b.score - a.score);
    if (topPool.length >= 2 && topPool[1].score >= topPool[0].score - 6) {
      return topPool[rng.nextInt(2)];
    }
    return topPool[0];
  }

  private findPocketSeedPlacement(
    board: MutableBoard,
    tierPlan: TierPlan,
    maxCluesPerCell: number,
    rng: SeededRandom,
  ): CandidatePlacement | null {
    const starts: Array<{ pt: GridPoint; isHorizontal: boolean }> = [];
    for (let y = 1; y < board.height; y++) {
      for (let x = 1; x < board.width; x++) {
        if (board.letters[y][x] !== '' || board.noLetter[y][x]) continue;
        starts.push({ pt: { x, y }, isHorizontal: true });
        starts.push({ pt: { x, y }, isHorizontal: false });
      }
    }
    rng.shuffle(starts);

    const limit = Math.min(starts.length, 180);
    for (let i = 0; i < limit; i++) {
      const { pt, isHorizontal } = starts[i];
      const dx = isHorizontal ? 1 : 0;
      const dy = isHorizontal ? 0 : 1;
      if (board.isLetter(pt.x - dx, pt.y - dy)) continue;

      const clueChoice = this.pickBestClueCell(board, pt.x, pt.y, isHorizontal, maxCluesPerCell, rng);
      if (!clueChoice) continue;

      let maxLen = 0;
      while (maxLen < 7) {
        const cx = pt.x + maxLen * dx;
        const cy = pt.y + maxLen * dy;
        if (!board.inBounds(cx, cy) || board.noLetter[cy][cx] || board.letters[cy][cx] !== '') {
          break;
        }
        if (isHorizontal) {
          if (board.isLetter(cx, cy - 1) || board.isLetter(cx, cy + 1)) break;
        } else {
          if (board.isLetter(cx - 1, cy) || board.isLetter(cx + 1, cy)) break;
        }
        maxLen++;
      }
      if (maxLen < 3) continue;

      for (let len = maxLen; len >= 3; len--) {
        const ex = pt.x + len * dx;
        const ey = pt.y + len * dy;
        if (board.isLetter(ex, ey)) continue;
        const pattern = new Array<string>(len).fill(WILDCARD);
        const cand = this.lexicon.findSteeredCandidates(
          pattern,
          tierPlan.preferredTier,
          tierPlan.fallbackTier,
          tierPlan.emergencyTier,
          board.usedNormWords,
          rng,
          6,
        )[0];
        if (!cand) continue;
        return {
          entry: cand,
          clueCell: clueChoice.clueCell,
          arrow: clueChoice.arrow,
          startX: pt.x,
          startY: pt.y,
          isHorizontal,
          crossings: 0,
          score: len * 5,
        };
      }
    }
    return null;
  }

  private computeReach(
    board: MutableBoard,
    ax: number,
    ay: number,
    stepX: number,
    stepY: number,
    isHorizontal: boolean,
    maxSteps: number,
  ): number {
    let reach = 0;
    for (let s = 1; s <= maxSteps; s++) {
      const cx = ax + s * stepX;
      const cy = ay + s * stepY;
      if (!board.inBounds(cx, cy) || board.noLetter[cy][cx]) break;
      if (board.letters[cy][cx] !== '') {
        if ((isHorizontal && board.hasHoriz[cy][cx]) || (!isHorizontal && board.hasVert[cy][cx])) {
          break;
        }
      } else {
        if (isHorizontal) {
          if (board.isLetter(cx, cy - 1) || board.isLetter(cx, cy + 1)) break;
        } else {
          if (board.isLetter(cx - 1, cy) || board.isLetter(cx + 1, cy)) break;
        }
      }
      reach = s;
    }
    return reach;
  }

  private pickBestClueCell(
    board: MutableBoard,
    sx: number,
    sy: number,
    isHorizontal: boolean,
    maxCluesPerCell: number,
    rng: SeededRandom,
  ): { clueCell: GridPoint; arrow: ArrowDirection } | null {
    const options: Array<{ clueCell: GridPoint; arrow: ArrowDirection }> = [];
    if (isHorizontal) {
      if (board.canHostClue(sx - 1, sy, maxCluesPerCell)) {
        options.push({ clueCell: { x: sx - 1, y: sy }, arrow: 'RIGHT' });
      }
      if (board.canHostClue(sx, sy - 1, maxCluesPerCell)) {
        options.push({ clueCell: { x: sx, y: sy - 1 }, arrow: 'DOWN_RIGHT' });
      }
      if (board.canHostClue(sx, sy + 1, maxCluesPerCell)) {
        options.push({ clueCell: { x: sx, y: sy + 1 }, arrow: 'UP_RIGHT' });
      }
    } else {
      if (board.canHostClue(sx, sy - 1, maxCluesPerCell)) {
        options.push({ clueCell: { x: sx, y: sy - 1 }, arrow: 'DOWN' });
      }
      if (board.canHostClue(sx - 1, sy, maxCluesPerCell)) {
        options.push({ clueCell: { x: sx - 1, y: sy }, arrow: 'RIGHT_DOWN' });
      }
      if (board.canHostClue(sx + 1, sy, maxCluesPerCell)) {
        options.push({ clueCell: { x: sx + 1, y: sy }, arrow: 'LEFT_DOWN' });
      }
    }
    if (options.length === 0) return null;

    let bestOpt = options[0];
    let bestScore = -Infinity;
    for (const opt of options) {
      const { clueCell: pt, arrow } = opt;
      let s = 0;
      const count = board.clueCount[pt.y][pt.x];
      if (count === 1 && maxCluesPerCell === 2) s += 24;
      if (board.noLetter[pt.y][pt.x]) s += 16;
      if (pt.x === 0 || pt.y === 0) s += 10;
      if (arrow === 'RIGHT' || arrow === 'DOWN') s += 8;
      s += rng.nextInt(4);
      if (s > bestScore) {
        bestScore = s;
        bestOpt = opt;
      }
    }
    return bestOpt;
  }

  private assembleOutcome(
    config: GenerationConfig,
    board: MutableBoard,
    rng: SeededRandom,
    startMs: number,
  ): GenerationOutcome | null {
    if (board.placedWords.length === 0) return null;

    const groupedByCell = new Map<string, { cell: GridPoint; items: PlacedWord[] }>();
    for (const pw of board.placedWords) {
      const key = RussianAlphabet.cellKey(pw.clueCell.x, pw.clueCell.y);
      const group = groupedByCell.get(key);
      if (group) group.items.push(pw);
      else groupedByCell.set(key, { cell: pw.clueCell, items: [pw] });
    }

    const sortedGroups = Array.from(groupedByCell.values()).sort(
      (a, b) => a.cell.y - b.cell.y || a.cell.x - b.cell.x,
    );

    const clues: ClueEntry[] = [];
    let clueIdx = 0;
    let splitCellsCount = 0;

    for (const { cell, items } of sortedGroups) {
      let ordered = items;
      if (items.length === 2) {
        splitCellsCount++;
        ordered = [...items].sort((a, b) => ARROW_SPLIT_ORDER[a.arrow] - ARROW_SPLIT_ORDER[b.arrow]);
      }

      ordered.forEach((placed, slotIndex) => {
        const clueText = placed.entry.clues[rng.nextInt(placed.entry.clues.length)];
        clues.push({
          id: `c${clueIdx++}`,
          clueX: cell.x,
          clueY: cell.y,
          slotIndex,
          text: clueText,
          arrow: placed.arrow,
          answer: placed.entry.word,
        });
      });
    }

    const letterMap = new Map<string, { pt: GridPoint; ch: string }>();
    for (const pt of board.letterPoints) {
      letterMap.set(RussianAlphabet.cellKey(pt.x, pt.y), { pt, ch: board.letters[pt.y][pt.x] });
    }

    const blocks: GridPoint[] = [];
    for (let y = 0; y < board.height; y++) {
      for (let x = 0; x < board.width; x++) {
        const key = RussianAlphabet.cellKey(x, y);
        if (!groupedByCell.has(key) && !letterMap.has(key)) {
          blocks.push({ x, y });
        }
      }
    }

    const keywordSpec = config.includeKeyword
      ? this.buildKeywordSpec(letterMap, board.usedNormWords, rng)
      : null;

    const puzzleId = config.id ?? `gen_${config.size.toLowerCase()}_${config.seed}`;
    const puzzleTitle =
      config.title ?? `${SIZE_META[config.size].labelRu} • ${DIFFICULTY_META[config.difficulty].labelRu}`;

    const puzzle: ScanwordPuzzle = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      id: puzzleId,
      title: puzzleTitle,
      packId: config.packId ?? 'generated',
      language: 'ru',
      difficulty: config.difficulty,
      license: 'GPL-3.0-or-later',
      attribution: '',
      width: board.width,
      height: board.height,
      seed: config.seed,
      clues,
      blocks,
      keyword: keywordSpec,
    };

    const validation = ScanwordValidator.validate(puzzle);
    if (!validation.isValid) return null;

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const totalCells = board.width * board.height;
    return {
      puzzle,
      metrics: {
        elapsedMs: Math.round(now - startMs),
        wordCount: clues.length,
        letterCells: letterMap.size,
        clueCells: groupedByCell.size,
        splitClueCells: splitCellsCount,
        blockCells: blocks.length,
        densityPercent: Math.floor(((letterMap.size + groupedByCell.size) * 100) / totalCells),
      },
    };
  }

  private buildKeywordSpec(
    letterMap: Map<string, { pt: GridPoint; ch: string }>,
    usedNormWords: Set<string>,
    rng: SeededRandom,
  ): KeywordSpec | null {
    const counts = new Map<string, number>();
    const cellsByChar = new Map<string, GridPoint[]>();
    for (const { pt, ch } of letterMap.values()) {
      counts.set(ch, (counts.get(ch) ?? 0) + 1);
      const arr = cellsByChar.get(ch);
      if (arr) arr.push(pt);
      else cellsByChar.set(ch, [pt]);
    }

    const entry = this.lexicon.pickKeyword(counts, usedNormWords, rng);
    if (!entry) return null;

    const picked: GridPoint[] = [];
    const usedKeys = new Set<string>();

    for (let i = 0; i < entry.normWord.length; i++) {
      const ch = entry.normWord[i];
      const pool = (cellsByChar.get(ch) ?? []).filter(
        (pt) => !usedKeys.has(RussianAlphabet.cellKey(pt.x, pt.y)),
      );
      if (pool.length === 0) return null;

      let chosen = pool[0];
      if (picked.length === 0) {
        chosen = pool[rng.nextInt(pool.length)];
      } else {
        let bestDist = -1;
        for (const cand of pool) {
          let minD = Infinity;
          for (const p of picked) {
            const d = Math.abs(p.x - cand.x) + Math.abs(p.y - cand.y);
            if (d < minD) minD = d;
          }
          if (minD > bestDist) {
            bestDist = minD;
            chosen = cand;
          }
        }
      }
      usedKeys.add(RussianAlphabet.cellKey(chosen.x, chosen.y));
      picked.push(chosen);
    }

    return { word: entry.word, cells: picked };
  }
}
