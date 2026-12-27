import type { AppSettings } from '../data/settingsStore';
import { type InputFeedback, VoiceAndTextInputProcessor } from './inputProcessor';
import { checkKeywordAttempt } from './keywordChallenge';
import {
  ARROW_META,
  type ClueEntry,
  getClueLetterCoords,
  getClueStartPoint,
  type GridPoint,
  isCellCharCorrect,
  type PuzzleProgressSnapshot,
  RussianAlphabet,
  ScanwordBoard,
  type ScanwordPuzzle,
} from './models';

export interface GameUiState {
  board: ScanwordBoard | null;
  entries: Map<string, string>;
  revealedKeys: Set<string>;
  errorKeys: Set<string>;
  activeClueId: string | null;
  cursorPoint: GridPoint | null;
  composingPreview: string;
  feedbackBanner: string | null;
  elapsedSeconds: number;
  hintsUsed: number;
  /** True when all grid letter cells are filled correctly. */
  isGridSolved: boolean;
  /** True when puzzle's keyword was assembled (or puzzle has no keyword). */
  keywordSolved: boolean;
  /** True when grid is solved and waiting for the user to assemble the shuffled keyword. */
  keywordChallengePending: boolean;
  /** One-shot signal to auto-open the keyword assembly modal right after finishing the grid. */
  keywordModalAutoOpen: boolean;
  /** Final solved status (grid solved AND keyword assembled if present). */
  isSolved: boolean;
  solvedJustNow: boolean;
  canUndo: boolean;
}

export function getActiveClue(state: GameUiState): ClueEntry | null {
  if (!state.board || !state.activeClueId) return null;
  return state.board.cluesById.get(state.activeClueId) ?? null;
}

export function getSolvedWordsCount(state: GameUiState): number {
  const b = state.board;
  if (!b) return 0;
  let count = 0;
  for (const clue of b.puzzle.clues) {
    const coords = getClueLetterCoords(clue);
    if (coords.every((pt) => state.entries.has(RussianAlphabet.cellKey(pt.x, pt.y)))) {
      count++;
    }
  }
  return count;
}

/**
 * Pure directional priority resolver for clicking inside an intersection letter cell.
 * Clicking closer to the continuation edge of the horizontal word selects horizontal;
 * clicking closer to the continuation edge of the vertical word selects vertical;
 * clicking near the cell center returns null (default/toggle behavior).
 */
export function resolveClickDirectionPriority(
  x: number,
  y: number,
  horizClue: ClueEntry,
  vertClue: ClueEntry,
  fracX: number,
  fracY: number,
): 'horiz' | 'vert' | null {
  const dx = fracX - 0.5;
  const dy = fracY - 0.5;
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 0.14) return null;

  const hCoords = getClueLetterCoords(horizClue);
  const vCoords = getClueLetterCoords(vertClue);
  const hasRight = hCoords.some((p) => p.x === x + 1 && p.y === y);
  const hasLeft = hCoords.some((p) => p.x === x - 1 && p.y === y);
  const hasDown = vCoords.some((p) => p.x === x && p.y === y + 1);
  const hasUp = vCoords.some((p) => p.x === x && p.y === y - 1);

  if (Math.abs(dx) >= Math.abs(dy)) {
    if ((dx > 0 && hasRight) || (dx < 0 && hasLeft)) return 'horiz';
    return null;
  }
  if ((dy > 0 && hasDown) || (dy < 0 && hasUp)) return 'vert';
  return null;
}

export interface ProgressPersistencePort {
  loadProgress(puzzleId: string): Promise<PuzzleProgressSnapshot | null>;
  saveProgress(
    puzzle: ScanwordPuzzle,
    totalLetterCount: number,
    snapshot: PuzzleProgressSnapshot,
  ): Promise<void>;
}

interface UndoStep {
  previousEntries: Map<string, string>;
  previousRevealedKeys: Set<string>;
  previousHintsUsed: number;
  previousSolvedAtEpochMs: number | null;
  activeClueId: string | null;
  cursorPoint: GridPoint | null;
}

function emptyState(): GameUiState {
  return {
    board: null,
    entries: new Map(),
    revealedKeys: new Set(),
    errorKeys: new Set(),
    activeClueId: null,
    cursorPoint: null,
    composingPreview: '',
    feedbackBanner: null,
    elapsedSeconds: 0,
    hintsUsed: 0,
    isGridSolved: false,
    keywordSolved: false,
    keywordChallengePending: false,
    keywordModalAutoOpen: false,
    isSolved: false,
    solvedJustNow: false,
    canUndo: false,
  };
}

export class GameController {
  private _state: GameUiState = emptyState();
  private readonly listeners = new Set<(state: GameUiState) => void>();
  private readonly port: ProgressPersistencePort;
  private readonly settingsProvider: () => AppSettings;

  onRequestShowKeyboard: () => void = () => {};
  onRequestHideKeyboard: () => void = () => {};

  private readonly undoStack: UndoStep[] = [];
  private timerHandle: ReturnType<typeof setInterval> | null = null;
  private saveHandle: ReturnType<typeof setTimeout> | null = null;
  private feedbackHandle: ReturnType<typeof setTimeout> | null = null;
  private isPaused = false;
  private solvedAtEpochMs: number | null = null;
  private openSessionToken = 0;

  constructor(port: ProgressPersistencePort, settingsProvider: () => AppSettings) {
    this.port = port;
    this.settingsProvider = settingsProvider;
  }

  get state(): GameUiState {
    return this._state;
  }

  subscribe(listener: (state: GameUiState) => void): () => void {
    this.listeners.add(listener);
    listener(this._state);
    return () => this.listeners.delete(listener);
  }

  private setState(updater: (cur: GameUiState) => GameUiState): void {
    this._state = updater(this._state);
    for (const listener of this.listeners) {
      listener(this._state);
    }
  }

  async openPuzzle(puzzle: ScanwordPuzzle): Promise<void> {
    this.stopTimer();
    this.clearPendingSave();
    this.undoStack.length = 0;
    const token = ++this.openSessionToken;

    const board = ScanwordBoard.fromPuzzle(puzzle);
    const firstClue = puzzle.clues[0] ?? null;
    const hasKeyword = Boolean(puzzle.keyword && puzzle.keyword.word.length > 0);

    this.setState(() => ({
      ...emptyState(),
      board,
      activeClueId: firstClue?.id ?? null,
      cursorPoint: firstClue ? getClueStartPoint(firstClue) : null,
      keywordSolved: !hasKeyword,
    }));

    const saved = await this.port.loadProgress(puzzle.id);
    if (token !== this.openSessionToken) return;

    if (saved) {
      const loadedEntries = new Map<string, string>();
      for (const [k, v] of Object.entries(saved.entries)) {
        if (v && v.length > 0) loadedEntries.set(k, v[0]);
      }
      this.solvedAtEpochMs = saved.solvedAtEpochMs;
      const settings = this.settingsProvider();
      const errors = settings.autoCheckErrors
        ? this.computeErrors(board, loadedEntries, settings.strictYo)
        : new Set<string>();
      const gridSolved = this.checkIfGridSolved(board, loadedEntries, settings.strictYo);
      const kwSolved = !hasKeyword || saved.isSolved;
      const pendingKw = gridSolved && !kwSolved;

      this.setState((cur) => ({
        ...cur,
        entries: loadedEntries,
        revealedKeys: new Set(saved.revealedCells),
        errorKeys: errors,
        elapsedSeconds: saved.elapsedSeconds,
        hintsUsed: saved.hintsUsed,
        isGridSolved: gridSolved,
        keywordSolved: kwSolved,
        keywordChallengePending: pendingKw,
        keywordModalAutoOpen: false,
        isSolved: saved.isSolved || (gridSolved && kwSolved),
        solvedJustNow: false,
      }));
    } else {
      this.solvedAtEpochMs = null;
    }

    this.startTimer();
  }

  closePuzzle(): void {
    this.openSessionToken++;
    this.stopTimer();
    void this.persistNow();
  }

  resumeIfOpen(): void {
    if (this._state.board && !this._state.isSolved) {
      this.startTimer();
    }
  }

  setPaused(paused: boolean): void {
    this.isPaused = paused;
    if (paused) {
      void this.persistNow();
    }
  }

  onCellTap(x: number, y: number, fracX = 0.5, fracY = 0.5): void {
    const cur = this._state;
    const board = cur.board;
    if (!board) return;
    const cell = board.cellAt(x, y);
    if (!cell) return;

    if (cell.type === 'clue_single') {
      this.selectClue(cell.clue);
      this.onRequestShowKeyboard();
    } else if (cell.type === 'clue_split') {
      this.selectClue(fracY >= 0.5 ? cell.bottomClue : cell.topClue);
      this.onRequestShowKeyboard();
    } else if (cell.type === 'letter') {
      const pt: GridPoint = { x, y };
      const cluesHere = board.cluesAtLetter(x, y);
      if (cluesHere.length === 0) return;

      const isSameCell =
        cur.cursorPoint !== null && cur.cursorPoint.x === pt.x && cur.cursorPoint.y === pt.y;

      let nextClue = cluesHere[0];
      if (cluesHere.length > 1) {
        const horizClue = cluesHere.find((c) => ARROW_META[c.arrow].isHorizontal) ?? null;
        const vertClue = cluesHere.find((c) => ARROW_META[c.arrow].isVertical) ?? null;
        const sectorPref =
          horizClue && vertClue
            ? resolveClickDirectionPriority(x, y, horizClue, vertClue, fracX, fracY)
            : null;

        if (isSameCell) {
          // Repeated tap on same cell toggles direction cleanly
          const idx = cluesHere.findIndex((c) => c.id === cur.activeClueId);
          nextClue = cluesHere[(idx + 1) % cluesHere.length];
        } else if (sectorPref === 'horiz' && horizClue) {
          nextClue = horizClue;
        } else if (sectorPref === 'vert' && vertClue) {
          nextClue = vertClue;
        } else {
          const activeMatch = cluesHere.find((c) => c.id === cur.activeClueId);
          nextClue = activeMatch ?? cluesHere[0];
        }
      }

      this.setState((s) => ({
        ...s,
        activeClueId: nextClue.id,
        cursorPoint: pt,
        composingPreview: '',
      }));
      this.onRequestShowKeyboard();
    } else {
      this.onRequestHideKeyboard();
    }
  }

  selectClue(clue: ClueEntry): void {
    const cur = this._state;
    const coords = getClueLetterCoords(clue);
    const settings = this.settingsProvider();

    let target: GridPoint | null = coords[0] ?? null;
    if (settings.skipFilledCells) {
      target =
        coords.find((pt) => !cur.entries.has(RussianAlphabet.cellKey(pt.x, pt.y))) ??
        coords[0] ??
        null;
    } else {
      target =
        coords.find((pt) => !cur.revealedKeys.has(RussianAlphabet.cellKey(pt.x, pt.y))) ??
        coords[0] ??
        null;
    }

    this.setState((s) => ({
      ...s,
      activeClueId: clue.id,
      cursorPoint: target,
      composingPreview: '',
    }));
  }

  onComposingChanged(text: string): void {
    if (this._state.isSolved) return;
    this.setState((s) => ({ ...s, composingPreview: text }));
  }

  onCommitText(rawText: string): void {
    const cur = this._state;
    if (cur.isSolved) return;
    const board = cur.board;
    const clue = getActiveClue(cur);
    if (!board || !clue) return;
    const coords = getClueLetterCoords(clue);
    if (coords.length === 0) return;

    let cursorIdx = 0;
    if (cur.cursorPoint) {
      const found = coords.findIndex(
        (pt) => pt.x === cur.cursorPoint!.x && pt.y === cur.cursorPoint!.y,
      );
      if (found >= 0) cursorIdx = found;
    }

    const currentLetters = coords.map(
      (pt) => cur.entries.get(RussianAlphabet.cellKey(pt.x, pt.y)) ?? null,
    );
    const revealedIndices = new Set<number>();
    const crossingIndices = new Set<number>();
    coords.forEach((pt, idx) => {
      if (cur.revealedKeys.has(RussianAlphabet.cellKey(pt.x, pt.y))) revealedIndices.add(idx);
      if (board.cluesAtLetter(pt.x, pt.y).length > 1) crossingIndices.add(idx);
    });

    const settings = this.settingsProvider();
    const result = VoiceAndTextInputProcessor.processCommitText({
      rawText,
      wordLength: coords.length,
      cursorIndex: cursorIdx,
      currentLetters,
      revealedIndices,
      crossingIndices,
      strictYo: settings.strictYo,
      skipFilledCells: settings.skipFilledCells,
      protectCrossingOnVoice: settings.protectCrossingOnVoice,
    });

    this.handleFeedback(result.feedback);

    if (result.updatedCells.size === 0) {
      this.setState((s) => ({
        ...s,
        cursorPoint: coords[result.nextCursorIndex],
        composingPreview: '',
      }));
      return;
    }

    this.pushUndo(cur);
    const nextEntries = new Map(cur.entries);
    const nextErrors = new Set(cur.errorKeys);

    for (const [slotIdx, ch] of result.updatedCells.entries()) {
      const pt = coords[slotIdx];
      const key = RussianAlphabet.cellKey(pt.x, pt.y);
      if (ch === null) {
        nextEntries.delete(key);
        nextErrors.delete(key);
      } else {
        nextEntries.set(key, ch);
        if (settings.autoCheckErrors) {
          const cell = board.cellAt(pt.x, pt.y);
          if (
            cell &&
            cell.type === 'letter' &&
            !isCellCharCorrect(cell, ch, settings.strictYo)
          ) {
            nextErrors.add(key);
          } else {
            nextErrors.delete(key);
          }
        } else {
          nextErrors.delete(key);
        }
      }
    }

    const solveState = this.computeSolveTransition(cur, board, nextEntries, settings.strictYo);

    if (solveState.isGridSolved && this.feedbackHandle !== null) {
      clearTimeout(this.feedbackHandle);
      this.feedbackHandle = null;
    }

    this.setState((s) => ({
      ...s,
      entries: nextEntries,
      errorKeys: nextErrors,
      cursorPoint: coords[result.nextCursorIndex],
      composingPreview: '',
      feedbackBanner: solveState.isGridSolved ? null : s.feedbackBanner,
      ...solveState,
      canUndo: this.undoStack.length > 0,
    }));

    if (
      nextEntries.size === board.letterCount &&
      !solveState.isGridSolved &&
      !settings.autoCheckErrors &&
      result.feedback.kind === 'none'
    ) {
      this.showBanner('Все клетки заполнены, но в сетке есть ошибки — нажмите «Проверить»');
    }

    this.scheduleSave();
  }

  onBackspace(): void {
    const cur = this._state;
    if (cur.isSolved) return;
    const clue = getActiveClue(cur);
    if (!clue) return;
    const coords = getClueLetterCoords(clue);
    if (coords.length === 0) return;

    let cursorIdx = 0;
    if (cur.cursorPoint) {
      const found = coords.findIndex(
        (pt) => pt.x === cur.cursorPoint!.x && pt.y === cur.cursorPoint!.y,
      );
      if (found >= 0) cursorIdx = found;
    }

    const currentLetters = coords.map(
      (pt) => cur.entries.get(RussianAlphabet.cellKey(pt.x, pt.y)) ?? null,
    );
    const revealedIndices = new Set<number>();
    coords.forEach((pt, idx) => {
      if (cur.revealedKeys.has(RussianAlphabet.cellKey(pt.x, pt.y))) revealedIndices.add(idx);
    });

    const result = VoiceAndTextInputProcessor.processBackspace({
      wordLength: coords.length,
      cursorIndex: cursorIdx,
      currentLetters,
      revealedIndices,
    });

    if (result.updatedCells.size === 0) {
      this.setState((s) => ({ ...s, cursorPoint: coords[result.nextCursorIndex] }));
      return;
    }

    this.pushUndo(cur);
    const nextEntries = new Map(cur.entries);
    const nextErrors = new Set(cur.errorKeys);
    for (const [slotIdx, ch] of result.updatedCells.entries()) {
      const pt = coords[slotIdx];
      const key = RussianAlphabet.cellKey(pt.x, pt.y);
      if (ch === null) {
        nextEntries.delete(key);
        nextErrors.delete(key);
      } else {
        nextEntries.set(key, ch);
      }
    }

    this.setState((s) => ({
      ...s,
      entries: nextEntries,
      errorKeys: nextErrors,
      cursorPoint: coords[result.nextCursorIndex],
      isGridSolved: false,
      keywordChallengePending: false,
      keywordModalAutoOpen: false,
      isSolved: false,
      solvedJustNow: false,
      canUndo: this.undoStack.length > 0,
    }));
    this.scheduleSave();
  }

  selectNextUnsolvedClue(backward = false): void {
    const cur = this._state;
    const board = cur.board;
    if (!board) return;
    const clues = board.puzzle.clues;
    if (clues.length === 0) return;

    const curIdx = Math.max(0, clues.findIndex((c) => c.id === cur.activeClueId));
    const step = backward ? -1 : 1;
    let target: ClueEntry | null = null;

    for (let offset = 1; offset <= clues.length; offset++) {
      const idx = (((curIdx + offset * step) % clues.length) + clues.length) % clues.length;
      const cand = clues[idx];
      if (
        getClueLetterCoords(cand).some(
          (pt) => !cur.entries.has(RussianAlphabet.cellKey(pt.x, pt.y)),
        )
      ) {
        target = cand;
        break;
      }
    }
    const fallback = clues[(((curIdx + step) % clues.length) + clues.length) % clues.length];
    this.selectClue(target ?? fallback);
  }

  moveCursorByArrowKey(dx: number, dy: number): void {
    const cur = this._state;
    const board = cur.board;
    const cp = cur.cursorPoint;
    if (!board || !cp) return;

    let nx = cp.x + dx;
    let ny = cp.y + dy;
    while (nx >= 0 && nx < board.width && ny >= 0 && ny < board.height) {
      const cell = board.cellAt(nx, ny);
      if (cell && cell.type === 'letter') {
        const cluesHere = board.cluesAtLetter(nx, ny);
        const preferred =
          cluesHere.find((c) => c.id === cur.activeClueId) ??
          cluesHere.find((c) => ARROW_META[c.arrow].isHorizontal === (dx !== 0)) ??
          cluesHere[0];
        this.setState((s) => ({
          ...s,
          cursorPoint: { x: nx, y: ny },
          activeClueId: preferred?.id ?? s.activeClueId,
        }));
        return;
      }
      nx += dx;
      ny += dy;
    }
  }

  undo(): void {
    const step = this.undoStack.pop();
    if (!step) return;
    const cur = this._state;
    const board = cur.board;
    if (!board) return;
    this.solvedAtEpochMs = step.previousSolvedAtEpochMs;
    const settings = this.settingsProvider();
    const errors = settings.autoCheckErrors
      ? this.computeErrors(board, step.previousEntries, settings.strictYo)
      : new Set<string>();
    const gridSolved = this.checkIfGridSolved(board, step.previousEntries, settings.strictYo);
    const hasKeyword = Boolean(board.puzzle.keyword && board.puzzle.keyword.word.length > 0);
    const kwSolved = !hasKeyword || cur.keywordSolved;

    this.setState((s) => ({
      ...s,
      entries: step.previousEntries,
      revealedKeys: step.previousRevealedKeys,
      hintsUsed: step.previousHintsUsed,
      errorKeys: errors,
      activeClueId: step.activeClueId,
      cursorPoint: step.cursorPoint,
      isGridSolved: gridSolved,
      keywordChallengePending: gridSolved && !kwSolved,
      keywordModalAutoOpen: false,
      isSolved: gridSolved && kwSolved,
      solvedJustNow: false,
      canUndo: this.undoStack.length > 0,
    }));
    this.scheduleSave();
  }

  checkActiveWord(): void {
    const cur = this._state;
    const board = cur.board;
    const clue = getActiveClue(cur);
    if (!board || !clue) return;
    const strictYo = this.settingsProvider().strictYo;
    const nextErrors = new Set(cur.errorKeys);
    let wrong = 0;

    for (const pt of getClueLetterCoords(clue)) {
      const key = RussianAlphabet.cellKey(pt.x, pt.y);
      const entered = cur.entries.get(key);
      if (!entered) continue;
      const cell = board.cellAt(pt.x, pt.y);
      if (!cell || cell.type !== 'letter') continue;
      if (!isCellCharCorrect(cell, entered, strictYo)) {
        nextErrors.add(key);
        wrong++;
      } else {
        nextErrors.delete(key);
      }
    }

    this.setState((s) => ({ ...s, errorKeys: nextErrors }));
    this.showBanner(
      wrong === 0 ? 'В текущем слове ошибок нет' : `Найдено ошибок в слове: ${wrong}`,
    );
  }

  checkEntireGrid(): void {
    const cur = this._state;
    const board = cur.board;
    if (!board) return;
    const errors = this.computeErrors(board, cur.entries, this.settingsProvider().strictYo);
    this.setState((s) => ({ ...s, errorKeys: errors }));
    this.showBanner(
      errors.size === 0
        ? 'Ошибок на сетке не найдено!'
        : `Подсвечено неверных букв: ${errors.size}`,
    );
  }

  revealActiveLetter(): void {
    const cur = this._state;
    if (cur.isSolved) return;
    const board = cur.board;
    const pt = cur.cursorPoint;
    if (!board || !pt) return;
    const cell = board.cellAt(pt.x, pt.y);
    if (!cell || cell.type !== 'letter') return;
    const key = RussianAlphabet.cellKey(pt.x, pt.y);
    const strictYo = this.settingsProvider().strictYo;

    if (cur.revealedKeys.has(key)) {
      const existing = cur.entries.get(key);
      if (existing && isCellCharCorrect(cell, existing, strictYo)) return;
    }

    let charToReveal = cell.expectedChar;
    const activeClue = getActiveClue(cur);
    if (activeClue) {
      const coords = getClueLetterCoords(activeClue);
      const idx = coords.findIndex((c) => c.x === pt.x && c.y === pt.y);
      if (idx >= 0 && idx < activeClue.answer.length) {
        charToReveal = activeClue.answer[idx].toUpperCase();
      }
    }

    this.pushUndo(cur);
    const nextEntries = new Map(cur.entries);
    nextEntries.set(key, charToReveal);
    const nextRevealed = new Set(cur.revealedKeys);
    nextRevealed.add(key);
    const nextErrors = new Set(cur.errorKeys);
    nextErrors.delete(key);

    const solveState = this.computeSolveTransition(
      cur,
      board,
      nextEntries,
      strictYo,
    );

    if (solveState.isGridSolved && this.feedbackHandle !== null) {
      clearTimeout(this.feedbackHandle);
      this.feedbackHandle = null;
    }

    this.setState((s) => ({
      ...s,
      entries: nextEntries,
      revealedKeys: nextRevealed,
      errorKeys: nextErrors,
      hintsUsed: s.hintsUsed + 1,
      feedbackBanner: solveState.isGridSolved ? null : s.feedbackBanner,
      ...solveState,
      canUndo: this.undoStack.length > 0,
    }));
    this.scheduleSave();
  }

  revealActiveWord(): void {
    const cur = this._state;
    if (cur.isSolved) return;
    const board = cur.board;
    const clue = getActiveClue(cur);
    if (!board || !clue) return;
    const strictYo = this.settingsProvider().strictYo;
    const coords = getClueLetterCoords(clue);

    const hasUnrevealed = coords.some((pt) => {
      const cell = board.cellAt(pt.x, pt.y);
      if (!cell || cell.type !== 'letter') return false;
      const key = RussianAlphabet.cellKey(pt.x, pt.y);
      const existing = cur.entries.get(key);
      return !cur.revealedKeys.has(key) || !existing || !isCellCharCorrect(cell, existing, strictYo);
    });
    if (!hasUnrevealed) return;

    this.pushUndo(cur);
    const nextEntries = new Map(cur.entries);
    const nextRevealed = new Set(cur.revealedKeys);
    const nextErrors = new Set(cur.errorKeys);

    coords.forEach((pt, idx) => {
      const cell = board.cellAt(pt.x, pt.y);
      if (!cell || cell.type !== 'letter') return;
      const key = RussianAlphabet.cellKey(pt.x, pt.y);
      const ch = idx < clue.answer.length ? clue.answer[idx].toUpperCase() : cell.expectedChar;
      nextEntries.set(key, ch);
      nextRevealed.add(key);
      nextErrors.delete(key);
    });

    const solveState = this.computeSolveTransition(
      cur,
      board,
      nextEntries,
      strictYo,
    );

    if (solveState.isGridSolved && this.feedbackHandle !== null) {
      clearTimeout(this.feedbackHandle);
      this.feedbackHandle = null;
    }

    this.setState((s) => ({
      ...s,
      entries: nextEntries,
      revealedKeys: nextRevealed,
      errorKeys: nextErrors,
      hintsUsed: s.hintsUsed + 1,
      feedbackBanner: solveState.isGridSolved ? null : s.feedbackBanner,
      ...solveState,
      canUndo: this.undoStack.length > 0,
    }));
    this.scheduleSave();
  }

  /**
   * Validates the user's assembled keyword from the shuffled letters challenge.
   * Marks the puzzle as fully solved on match.
   */
  submitKeywordAttempt(assembledWord: string): boolean {
    const cur = this._state;
    const kw = cur.board?.puzzle.keyword;
    if (!kw) return false;
    const ok = checkKeywordAttempt(assembledWord, kw.word, this.settingsProvider().strictYo);
    if (!ok) return false;

    const newlySolved = !cur.isSolved;
    if (newlySolved && this.solvedAtEpochMs === null) this.solvedAtEpochMs = Date.now();

    this.setState((s) => ({
      ...s,
      keywordSolved: true,
      keywordChallengePending: false,
      keywordModalAutoOpen: false,
      isSolved: s.isGridSolved,
      solvedJustNow: newlySolved && s.isGridSolved,
    }));
    void this.persistNow();
    return true;
  }

  recordKeywordHint(): void {
    this.setState((s) => ({ ...s, hintsUsed: s.hintsUsed + 1 }));
    this.scheduleSave();
  }

  dismissKeywordAutoOpen(): void {
    this.setState((s) => ({ ...s, keywordModalAutoOpen: false }));
  }

  clearActiveWord(): void {
    const cur = this._state;
    if (cur.isSolved) return;
    const clue = getActiveClue(cur);
    if (!clue) return;
    this.pushUndo(cur);

    const nextEntries = new Map(cur.entries);
    const nextErrors = new Set(cur.errorKeys);
    for (const pt of getClueLetterCoords(clue)) {
      const key = RussianAlphabet.cellKey(pt.x, pt.y);
      if (!cur.revealedKeys.has(key)) {
        nextEntries.delete(key);
        nextErrors.delete(key);
      }
    }

    this.setState((s) => ({
      ...s,
      entries: nextEntries,
      errorKeys: nextErrors,
      cursorPoint: getClueStartPoint(clue),
      isGridSolved: false,
      keywordChallengePending: false,
      keywordModalAutoOpen: false,
      isSolved: false,
      solvedJustNow: false,
      canUndo: this.undoStack.length > 0,
    }));
    this.scheduleSave();
  }

  resetPuzzle(): void {
    const board = this._state.board;
    if (!board) return;
    this.undoStack.length = 0;
    this.solvedAtEpochMs = null;
    const firstClue = board.puzzle.clues[0] ?? null;
    const hasKeyword = Boolean(board.puzzle.keyword && board.puzzle.keyword.word.length > 0);

    this.setState((s) => ({
      ...s,
      entries: new Map(),
      revealedKeys: new Set(),
      errorKeys: new Set(),
      elapsedSeconds: 0,
      hintsUsed: 0,
      isGridSolved: false,
      keywordSolved: !hasKeyword,
      keywordChallengePending: false,
      keywordModalAutoOpen: false,
      isSolved: false,
      solvedJustNow: false,
      canUndo: false,
      activeClueId: firstClue?.id ?? null,
      cursorPoint: firstClue ? getClueStartPoint(firstClue) : null,
    }));
    void this.persistNow();
  }

  dismissSolvedDialog(): void {
    this.setState((s) => ({ ...s, solvedJustNow: false }));
  }

  dismissFeedbackBanner(): void {
    if (this.feedbackHandle !== null) {
      clearTimeout(this.feedbackHandle);
      this.feedbackHandle = null;
    }
    this.setState((s) => ({ ...s, feedbackBanner: null }));
  }

  onSettingsChanged(settings: AppSettings): void {
    const cur = this._state;
    const board = cur.board;
    if (!board) return;
    const nextErrors = settings.autoCheckErrors
      ? this.computeErrors(board, cur.entries, settings.strictYo)
      : new Set<string>();
    const gridSolved = this.checkIfGridSolved(board, cur.entries, settings.strictYo);
    const hasKeyword = Boolean(board.puzzle.keyword && board.puzzle.keyword.word.length > 0);
    const kwSolved = !hasKeyword || cur.keywordSolved;
    this.setState((s) => ({
      ...s,
      errorKeys: nextErrors,
      isGridSolved: gridSolved,
      keywordChallengePending: gridSolved && !kwSolved,
      isSolved: gridSolved && kwSolved,
    }));
  }

  private computeSolveTransition(
    cur: GameUiState,
    board: ScanwordBoard,
    nextEntries: Map<string, string>,
    strictYo: boolean,
  ): Pick<
    GameUiState,
    'isGridSolved' | 'keywordSolved' | 'keywordChallengePending' | 'keywordModalAutoOpen' | 'isSolved' | 'solvedJustNow'
  > {
    const gridSolved = this.checkIfGridSolved(board, nextEntries, strictYo);
    const hasKeyword = Boolean(board.puzzle.keyword && board.puzzle.keyword.word.length > 0);
    const kwSolved = !hasKeyword || cur.keywordSolved;
    const fullySolved = gridSolved && kwSolved;
    const newlySolved = fullySolved && !cur.isSolved;
    if (newlySolved && this.solvedAtEpochMs === null) this.solvedAtEpochMs = Date.now();

    const pendingKw = gridSolved && !kwSolved;
    const autoOpenKw = pendingKw && !cur.isGridSolved;

    return {
      isGridSolved: gridSolved,
      keywordSolved: kwSolved,
      keywordChallengePending: pendingKw,
      keywordModalAutoOpen: autoOpenKw,
      isSolved: fullySolved,
      solvedJustNow: newlySolved,
    };
  }

  private pushUndo(cur: GameUiState): void {
    if (this.undoStack.length >= 40) this.undoStack.shift();
    this.undoStack.push({
      previousEntries: new Map(cur.entries),
      previousRevealedKeys: new Set(cur.revealedKeys),
      previousHintsUsed: cur.hintsUsed,
      previousSolvedAtEpochMs: this.solvedAtEpochMs,
      activeClueId: cur.activeClueId,
      cursorPoint: cur.cursorPoint ? { ...cur.cursorPoint } : null,
    });
  }

  private handleFeedback(feedback: InputFeedback): void {
    if (feedback.kind === 'none') return;
    if (feedback.kind === 'word_inserted') {
      const msg =
        feedback.keptCrossingsCount > 0
          ? `Голос: «${feedback.word}» (сохранено пересечений: ${feedback.keptCrossingsCount})`
          : `Вставлено слово «${feedback.word}»`;
      this.showBanner(msg);
    } else if (feedback.kind === 'length_mismatch') {
      this.showBanner(
        `«${feedback.spoken}» — ${feedback.spoken.length} букв, нужно ${feedback.expectedLength}`,
      );
    }
  }

  private showBanner(message: string): void {
    if (this.feedbackHandle !== null) clearTimeout(this.feedbackHandle);
    this.setState((s) => ({ ...s, feedbackBanner: message }));
    this.feedbackHandle = setTimeout(() => {
      this.feedbackHandle = null;
      this.setState((s) => (s.feedbackBanner === message ? { ...s, feedbackBanner: null } : s));
    }, 3600);
  }

  private computeErrors(
    board: ScanwordBoard,
    entries: Map<string, string>,
    strictYo: boolean,
  ): Set<string> {
    const errors = new Set<string>();
    for (let y = 0; y < board.height; y++) {
      for (let x = 0; x < board.width; x++) {
        const cell = board.cellAt(x, y);
        if (!cell || cell.type !== 'letter') continue;
        const key = RussianAlphabet.cellKey(x, y);
        const ch = entries.get(key);
        if (!ch) continue;
        if (!isCellCharCorrect(cell, ch, strictYo)) errors.add(key);
      }
    }
    return errors;
  }

  private checkIfGridSolved(
    board: ScanwordBoard,
    entries: Map<string, string>,
    strictYo: boolean,
  ): boolean {
    if (board.letterCount === 0 || entries.size < board.letterCount) return false;
    for (let y = 0; y < board.height; y++) {
      for (let x = 0; x < board.width; x++) {
        const cell = board.cellAt(x, y);
        if (!cell || cell.type !== 'letter') continue;
        const entered = entries.get(RussianAlphabet.cellKey(x, y));
        if (!entered) return false;
        if (!isCellCharCorrect(cell, entered, strictYo)) return false;
      }
    }
    return true;
  }

  private startTimer(): void {
    this.stopTimer();
    this.timerHandle = setInterval(() => {
      const cur = this._state;
      if (!this.isPaused && cur.board && !cur.isSolved) {
        const nextSec = cur.elapsedSeconds + 1;
        this.setState((s) => ({ ...s, elapsedSeconds: nextSec }));
        if (nextSec % 15 === 0) this.scheduleSave();
      }
    }, 1000);
  }

  private stopTimer(): void {
    if (this.timerHandle !== null) {
      clearInterval(this.timerHandle);
      this.timerHandle = null;
    }
  }

  private clearPendingSave(): void {
    if (this.saveHandle !== null) {
      clearTimeout(this.saveHandle);
      this.saveHandle = null;
    }
  }

  private scheduleSave(): void {
    this.clearPendingSave();
    this.saveHandle = setTimeout(() => {
      this.saveHandle = null;
      void this.persistInternal();
    }, 350);
  }

  async persistNow(): Promise<void> {
    this.clearPendingSave();
    await this.persistInternal();
  }

  private async persistInternal(): Promise<void> {
    const cur = this._state;
    const board = cur.board;
    if (!board) return;

    const entriesObj: Record<string, string> = {};
    for (const [k, v] of cur.entries.entries()) {
      entriesObj[k] = v;
    }
    await this.port.saveProgress(board.puzzle, board.letterCount, {
      puzzleId: board.puzzle.id,
      entries: entriesObj,
      revealedCells: Array.from(cur.revealedKeys),
      elapsedSeconds: cur.elapsedSeconds,
      hintsUsed: cur.hintsUsed,
      isSolved: cur.isSolved,
      solvedAtEpochMs: this.solvedAtEpochMs,
      updatedAtEpochMs: Date.now(),
    });
  }
}
