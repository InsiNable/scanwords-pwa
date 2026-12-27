import {
  type GameController,
  type GameUiState,
  getActiveClue,
  getSolvedWordsCount,
} from '../../core/gameController';
import { getShuffledKeywordSlots } from '../../core/keywordChallenge';
import {
  ARROW_META,
  getClueLetterCoords,
  type GridPoint,
  type KeywordSpec,
  RussianAlphabet,
} from '../../core/models';
import {
  type AppSettings,
  DEFAULT_SETTINGS,
  LAZY_KB_MODE_META,
} from '../../data/settingsStore';
import { type CursorScreenRect, ScanwordBoardCanvas } from '../board/ScanwordBoardCanvas';
import {
  bindBackdropDismiss,
  formatDuration,
  registerModalCleanup,
  runAfterPointerRelease,
} from '../format';
import { InAppRussianKeyboard } from '../input/InAppRussianKeyboard';
import { LazyLetterKeyboard } from '../input/LazyLetterKeyboard';
import { PALETTES, type ThemePalette } from '../theme/themes';
import { showClueListModal } from './ClueListModal';
import { showKeywordAssemblyModal } from './KeywordAssemblyModal';

export interface GameViewCallbacks {
  onBack: () => void;
  onOpenSettings: () => void;
  onToggleInputMode: () => void;
  onCycleLazyKeyboardMode: () => void;
  onExportCurrentPuzzle: () => void;
}

export class GameView {
  readonly element: HTMLDivElement;
  readonly boardCanvas: ScanwordBoardCanvas;
  private readonly controller: GameController;
  private readonly callbacks: GameViewCallbacks;
  private readonly inAppKeyboard: InAppRussianKeyboard;
  private readonly lazyKeyboard: LazyLetterKeyboard;

  private settings: AppSettings = DEFAULT_SETTINGS;
  private palette: ThemePalette = PALETTES.NEWSPAPER;
  private lastState: GameUiState;
  private renderedState: GameUiState | null = null;
  private floatingAnchorPoint: GridPoint | null = null;
  private floatingAnchorClueId: string | null = null;
  private showSidePanel = true;
  private showInAppKeyboard = true;
  private systemImeVisible = false;
  private isScreenActive = false;
  private solvedDialogShown = false;
  private keywordModalOpen = false;
  private cancelPendingKeywordOpen: (() => void) | null = null;
  private cancelPendingSolvedOpen: (() => void) | null = null;
  private lastIsLandscapeWide: boolean | null = null;
  private openMenuEl: HTMLDivElement | null = null;

  // Top bar refs
  private readonly titleEl: HTMLDivElement;
  private readonly subtitleEl: HTMLDivElement;
  private readonly undoBtn: HTMLButtonElement;
  private readonly kbBtn: HTMLButtonElement;
  private readonly sidePanelBtn: HTMLButtonElement;
  private readonly menuBtn: HTMLButtonElement;

  // Feedback strip
  private readonly feedbackStrip: HTMLDivElement;
  private readonly feedbackText: HTMLSpanElement;
  private readonly feedbackClose: HTMLButtonElement;

  // Middle adaptive container
  private readonly middleEl: HTMLDivElement;

  // Landscape Side Panel
  private readonly sidePanelEl: HTMLElement;
  private readonly sideClueDirEl: HTMLSpanElement;
  private readonly sideClueLenEl: HTMLSpanElement;
  private readonly sideClueTextEl: HTMLDivElement;
  private readonly sideClueMaskEl: HTMLDivElement;
  private readonly sideKbBtn: HTMLButtonElement;
  private readonly sideKeywordCard: HTMLDivElement;
  private readonly sideKeywordTitleEl: HTMLDivElement;
  private readonly sideKeywordRow: HTMLDivElement;
  private readonly sideAssembleKwBtn: HTMLButtonElement;
  private readonly sideHintsRow: HTMLDivElement;
  private readonly sideFooterEl: HTMLDivElement;

  // Portrait auxiliary views
  private readonly portraitKeywordStrip: HTMLDivElement;
  private readonly portraitKeywordRow: HTMLDivElement;
  private readonly portraitAssembleKwBtn: HTMLButtonElement;
  private readonly compactClueBar: HTMLDivElement;
  private readonly compactClueText: HTMLDivElement;
  private readonly compactClueMeta: HTMLDivElement;
  private readonly compactHintBtn: HTMLButtonElement;

  private readonly resizeObserver: ResizeObserver;

  constructor(controller: GameController, callbacks: GameViewCallbacks) {
    this.controller = controller;
    this.callbacks = callbacks;
    this.lastState = controller.state;

    // On desktop with fine pointer (mouse + physical keyboard), start with in-app keyboard collapsed
    const isCoarseTouch =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(pointer: coarse)').matches;
    this.showInAppKeyboard = isCoarseTouch;

    this.element = document.createElement('div');
    this.element.className = 'screen screen-game';

    this.lazyKeyboard = new LazyLetterKeyboard({
      onLetter: (ch) => this.controller.onCommitText(ch),
      onBackspace: () => this.controller.onBackspace(),
      onNextWord: () => this.controller.selectNextUnsolvedClue(false),
      onCloseFloating: () => this.updateKeyboardButtonHighlight(),
    });

    this.boardCanvas = new ScanwordBoardCanvas({
      onCellTap: (x, y, fracX, fracY) => {
        this.controller.onCellTap(x, y, fracX, fracY);
        this.floatingAnchorPoint = this.controller.state.cursorPoint;
        this.floatingAnchorClueId = this.controller.state.activeClueId;
        if (this.settings.lazyKeyboardMode === 'AROUND_CLICK') {
          this.lazyKeyboard.revealFloating();
          this.lazyKeyboard.repositionFloating(this.getFloatingAnchorRect());
          this.updateKeyboardButtonHighlight();
        } else if (this.settings.lazyKeyboardMode === 'AROUND_BOARD' && isCoarseTouch) {
          this.lazyKeyboard.revealDocked();
          this.updateKeyboardButtonHighlight();
        } else if (
          this.settings.lazyKeyboardMode === 'OFF' &&
          this.settings.inputMode === 'IN_APP_RUSSIAN' &&
          isCoarseTouch
        ) {
          this.showInAppKeyboard = true;
          this.updateKeyboardVisibility();
        }
      },
      onCommitText: (text) => this.controller.onCommitText(text),
      onComposingChanged: (text) => this.controller.onComposingChanged(text),
      onBackspace: () => this.controller.onBackspace(),
      onNextWord: () => this.controller.selectNextUnsolvedClue(false),
      onMoveDirection: (dx, dy) => this.controller.moveCursorByArrowKey(dx, dy),
      onUndo: () => this.controller.undo(),
      onSystemImeVisibilityChange: (visible) => {
        this.systemImeVisible = visible;
        this.updateKeyboardButtonHighlight();
      },
      onViewportOrCursorChanged: () => {
        this.lazyKeyboard.repositionFloating(this.getFloatingAnchorRect());
      },
    });

    // Attach floating lazy keyboard inside the board container so coordinates match canvas space 1:1
    this.boardCanvas.container.appendChild(this.lazyKeyboard.floatingElement);

    this.inAppKeyboard = new InAppRussianKeyboard({
      onLetter: (ch) => this.controller.onCommitText(ch),
      onBackspace: () => this.controller.onBackspace(),
      onNextWord: () => this.controller.selectNextUnsolvedClue(false),
    });

    this.controller.onRequestShowKeyboard = () => {
      if (this.settings.lazyKeyboardMode === 'AROUND_CLICK') {
        this.floatingAnchorPoint = this.controller.state.cursorPoint;
        this.floatingAnchorClueId = this.controller.state.activeClueId;
        this.lazyKeyboard.revealFloating();
        this.lazyKeyboard.repositionFloating(this.getFloatingAnchorRect());
        this.updateKeyboardButtonHighlight();
      } else if (this.settings.lazyKeyboardMode === 'AROUND_BOARD') {
        if (isCoarseTouch) {
          this.lazyKeyboard.revealDocked();
        }
        this.updateKeyboardButtonHighlight();
      } else if (this.settings.inputMode === 'SYSTEM_IME') {
        this.boardCanvas.showSystemKeyboard();
      } else if (isCoarseTouch) {
        this.showInAppKeyboard = true;
        this.updateKeyboardVisibility();
      }
    };
    this.controller.onRequestHideKeyboard = () => {
      this.boardCanvas.hideSystemKeyboard();
      if (this.settings.lazyKeyboardMode === 'AROUND_CLICK') {
        this.lazyKeyboard.hideFloating();
        this.updateKeyboardButtonHighlight();
      }
    };

    // --- Top Bar ---
    const topBar = document.createElement('header');
    topBar.className = 'top-bar game-top-bar';

    const backBtn = this.makeIconBtn('←', 'Назад к сборникам', () => this.callbacks.onBack());
    const titleCol = document.createElement('div');
    titleCol.className = 'game-title-col';
    this.titleEl = document.createElement('div');
    this.titleEl.className = 'game-title';
    this.subtitleEl = document.createElement('div');
    this.subtitleEl.className = 'game-subtitle';
    titleCol.append(this.titleEl, this.subtitleEl);

    this.undoBtn = this.makeIconBtn('↶', 'Отменить', () => this.controller.undo());
    const listBtn = this.makeIconBtn('≡', 'Список всех вопросов', () => this.openClueList());
    const zoomOutBtn = this.makeIconBtn('−', 'Уменьшить', () => this.boardCanvas.zoomBy(0.8), 'wide-only');
    const fitBtn = this.makeIconBtn('⊡', 'Вписать сетку', () => this.boardCanvas.fitToScreen(), 'wide-only');
    const zoomInBtn = this.makeIconBtn('+', 'Увеличить', () => this.boardCanvas.zoomBy(1.25), 'wide-only');
    this.kbBtn = this.makeIconBtn('⌨', 'Клавиатура', () => this.toggleKeyboardManual());
    this.sidePanelBtn = this.makeIconBtn('◫', 'Боковая панель', () => {
      this.showSidePanel = !this.showSidePanel;
      this.rebuildMiddleLayout(true);
      this.renderedState = null;
      this.renderState(this.lastState);
    });
    this.menuBtn = this.makeIconBtn('⋮', 'Меню', (e) => {
      e.stopPropagation();
      this.toggleOverflowMenu();
    });

    topBar.append(
      backBtn,
      titleCol,
      this.undoBtn,
      listBtn,
      zoomOutBtn,
      fitBtn,
      zoomInBtn,
      this.kbBtn,
      this.sidePanelBtn,
      this.menuBtn,
    );

    // --- Feedback Strip (floating overlay toast at top of board — zero layout shift) ---
    this.feedbackStrip = document.createElement('div');
    this.feedbackStrip.className = 'feedback-strip';
    this.feedbackStrip.setAttribute('role', 'status');
    this.feedbackStrip.setAttribute('aria-live', 'polite');
    this.feedbackStrip.hidden = true;
    this.feedbackStrip.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.feedbackStrip.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.lastState.feedbackBanner && !this.lastState.composingPreview.trim()) {
        this.controller.dismissFeedbackBanner();
      }
    });
    this.feedbackText = document.createElement('span');
    this.feedbackText.className = 'feedback-text';
    this.feedbackClose = document.createElement('button');
    this.feedbackClose.type = 'button';
    this.feedbackClose.className = 'feedback-close';
    this.feedbackClose.textContent = '✕';
    this.feedbackClose.setAttribute('aria-label', 'Скрыть сообщение');
    this.feedbackClose.addEventListener('click', (e) => {
      e.stopPropagation();
      this.controller.dismissFeedbackBanner();
    });
    this.feedbackStrip.append(this.feedbackText, this.feedbackClose);

    // --- Middle container ---
    this.middleEl = document.createElement('div');
    this.middleEl.className = 'game-middle';

    // --- Side Panel (Landscape Wide) ---
    this.sidePanelEl = document.createElement('aside');
    this.sidePanelEl.className = 'side-panel';

    const clueCard = document.createElement('div');
    clueCard.className = 'side-clue-card';
    clueCard.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('button')) return;
      this.toggleKeyboardManual();
    });

    const clueMetaRow = document.createElement('div');
    clueMetaRow.className = 'side-clue-meta';
    this.sideClueDirEl = document.createElement('span');
    this.sideClueDirEl.className = 'side-clue-dir';
    this.sideClueLenEl = document.createElement('span');
    this.sideClueLenEl.className = 'side-clue-len';
    clueMetaRow.append(this.sideClueDirEl, this.sideClueLenEl);

    this.sideClueTextEl = document.createElement('div');
    this.sideClueTextEl.className = 'side-clue-text';
    this.sideClueMaskEl = document.createElement('div');
    this.sideClueMaskEl.className = 'side-clue-mask';

    const navRow = document.createElement('div');
    navRow.className = 'side-btn-grid';
    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'pill-btn compact';
    prevBtn.textContent = '‹ Пред.';
    prevBtn.addEventListener('click', () => this.controller.selectNextUnsolvedClue(true));
    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'pill-btn compact filled';
    nextBtn.textContent = 'Далее ›';
    nextBtn.addEventListener('click', () => this.controller.selectNextUnsolvedClue(false));
    navRow.append(prevBtn, nextBtn);

    clueCard.append(clueMetaRow, this.sideClueTextEl, this.sideClueMaskEl, navRow);

    this.sideKbBtn = document.createElement('button');
    this.sideKbBtn.type = 'button';
    this.sideKbBtn.className = 'pill-btn full-width';
    this.sideKbBtn.addEventListener('click', () => this.toggleKeyboardManual());

    const sideListBtn = document.createElement('button');
    sideListBtn.type = 'button';
    sideListBtn.className = 'pill-btn compact full-width';
    sideListBtn.textContent = '≡ Список всех вопросов';
    sideListBtn.addEventListener('click', () => this.openClueList());

    this.sideKeywordCard = document.createElement('div');
    this.sideKeywordCard.className = 'side-keyword-card';
    this.sideKeywordTitleEl = document.createElement('div');
    this.sideKeywordTitleEl.className = 'side-keyword-title';
    this.sideKeywordTitleEl.textContent = 'Ключевые буквы (вперемешку)';
    this.sideKeywordRow = document.createElement('div');
    this.sideKeywordRow.className = 'keyword-row';
    this.sideAssembleKwBtn = document.createElement('button');
    this.sideAssembleKwBtn.type = 'button';
    this.sideAssembleKwBtn.className = 'pill-btn compact filled full-width kw-solve-cta';
    this.sideAssembleKwBtn.textContent = '🔑 Собрать ключевое слово!';
    this.sideAssembleKwBtn.hidden = true;
    this.sideAssembleKwBtn.addEventListener('click', () => this.openKeywordAssembly());
    this.sideKeywordCard.append(this.sideKeywordTitleEl, this.sideKeywordRow, this.sideAssembleKwBtn);

    const actionsBlock = document.createElement('div');
    actionsBlock.className = 'side-actions';
    const actionsLabel = document.createElement('div');
    actionsLabel.className = 'side-actions-label';
    actionsLabel.textContent = 'Проверка и подсказки';

    const checkRow = document.createElement('div');
    checkRow.className = 'side-btn-grid';
    const checkWordBtn = document.createElement('button');
    checkWordBtn.type = 'button';
    checkWordBtn.className = 'pill-btn compact';
    checkWordBtn.textContent = '✓ Слово';
    checkWordBtn.addEventListener('click', () => this.controller.checkActiveWord());
    const checkGridBtn = document.createElement('button');
    checkGridBtn.type = 'button';
    checkGridBtn.className = 'pill-btn compact';
    checkGridBtn.textContent = '✓ Вся сетка';
    checkGridBtn.addEventListener('click', () => this.controller.checkEntireGrid());
    checkRow.append(checkWordBtn, checkGridBtn);

    this.sideHintsRow = document.createElement('div');
    this.sideHintsRow.className = 'side-btn-grid';
    const hintLetterBtn = document.createElement('button');
    hintLetterBtn.type = 'button';
    hintLetterBtn.className = 'pill-btn compact';
    hintLetterBtn.textContent = '💡 Буква';
    hintLetterBtn.addEventListener('click', () => this.controller.revealActiveLetter());
    const hintWordBtn = document.createElement('button');
    hintWordBtn.type = 'button';
    hintWordBtn.className = 'pill-btn compact';
    hintWordBtn.textContent = '💡 Слово';
    hintWordBtn.addEventListener('click', () => this.confirmRevealWord());
    this.sideHintsRow.append(hintLetterBtn, hintWordBtn);

    actionsBlock.append(actionsLabel, checkRow, this.sideHintsRow);

    this.sideFooterEl = document.createElement('div');
    this.sideFooterEl.className = 'side-footer';

    this.sidePanelEl.append(
      clueCard,
      this.sideKbBtn,
      sideListBtn,
      this.sideKeywordCard,
      actionsBlock,
      this.sideFooterEl,
    );

    // --- Portrait Keyword Strip & Compact Clue Bar ---
    this.portraitKeywordStrip = document.createElement('div');
    this.portraitKeywordStrip.className = 'portrait-keyword-strip';
    this.portraitKeywordRow = document.createElement('div');
    this.portraitKeywordRow.className = 'keyword-row compact';
    this.portraitAssembleKwBtn = document.createElement('button');
    this.portraitAssembleKwBtn.type = 'button';
    this.portraitAssembleKwBtn.className = 'pill-btn compact filled kw-inline-cta';
    this.portraitAssembleKwBtn.textContent = '🔑 Собрать!';
    this.portraitAssembleKwBtn.hidden = true;
    this.portraitAssembleKwBtn.addEventListener('click', () => this.openKeywordAssembly());
    this.portraitKeywordStrip.append(this.portraitKeywordRow, this.portraitAssembleKwBtn);

    this.compactClueBar = document.createElement('div');
    this.compactClueBar.className = 'compact-clue-bar';
    const cPrev = this.makeIconBtn(
      '‹',
      'Предыдущий вопрос',
      () => this.controller.selectNextUnsolvedClue(true),
      'clue-nav-btn',
    );
    const cTextCol = document.createElement('div');
    cTextCol.className = 'compact-clue-col';
    cTextCol.addEventListener('click', () => this.toggleKeyboardManual());
    this.compactClueText = document.createElement('div');
    this.compactClueText.className = 'compact-clue-text';
    this.compactClueMeta = document.createElement('div');
    this.compactClueMeta.className = 'compact-clue-meta';
    cTextCol.append(this.compactClueText, this.compactClueMeta);

    const cCheck = this.makeIconBtn('✓', 'Проверить слово', () => this.controller.checkActiveWord());
    this.compactHintBtn = this.makeIconBtn('💡', 'Открыть букву', () =>
      this.controller.revealActiveLetter(),
    );
    const cNext = this.makeIconBtn(
      '›',
      'Следующий вопрос',
      () => this.controller.selectNextUnsolvedClue(false),
      'clue-nav-btn',
    );
    this.compactClueBar.append(cPrev, cTextCol, cCheck, this.compactHintBtn, cNext);

    this.boardCanvas.container.appendChild(this.feedbackStrip);

    this.element.append(
      topBar,
      this.middleEl,
      this.lazyKeyboard.dockedElement,
      this.inAppKeyboard.element,
    );

    this.resizeObserver = new ResizeObserver(() => this.rebuildMiddleLayout(false));
    this.resizeObserver.observe(this.element);

    document.addEventListener('click', () => this.closeOverflowMenu());
    this.rebuildMiddleLayout(true);
    this.applyThemeAndSettings(this.palette, this.settings);
  }

  setActive(active: boolean): void {
    this.isScreenActive = active;
    this.boardCanvas.setScreenActive(active);
    if (!active) {
      this.closeOverflowMenu();
      this.cancelPendingKeywordOpen?.();
      this.cancelPendingKeywordOpen = null;
      this.cancelPendingSolvedOpen?.();
      this.cancelPendingSolvedOpen = null;
    } else {
      this.rebuildMiddleLayout(true);
      this.boardCanvas.onViewportResized();
    }
  }

  applyThemeAndSettings(palette: ThemePalette, settings: AppSettings): void {
    this.palette = palette;
    this.settings = settings;

    const useSystemIme = settings.lazyKeyboardMode === 'OFF' && settings.inputMode === 'SYSTEM_IME';
    this.boardCanvas.systemImeEnabled = useSystemIme;
    this.boardCanvas.applyTheme(palette);
    if (!useSystemIme) {
      this.boardCanvas.hideSystemKeyboard();
      this.systemImeVisible = false;
    }

    this.inAppKeyboard.configure(settings.strictYo);
    this.lazyKeyboard.setMode(settings.lazyKeyboardMode);

    if (settings.lazyKeyboardMode === 'AROUND_CLICK') {
      this.sideKbBtn.textContent = '✨ Буквы у клетки';
    } else if (settings.lazyKeyboardMode === 'AROUND_BOARD') {
      this.sideKbBtn.textContent = '✨ Буквы под полем';
    } else if (settings.inputMode === 'SYSTEM_IME') {
      this.sideKbBtn.textContent = '🎤 Клавиатура / Голос';
    } else {
      this.sideKbBtn.textContent = '⌨ Показать / скрыть клавиатуру';
    }

    this.sideHintsRow.hidden = !settings.enableHints;
    this.compactHintBtn.hidden = !settings.enableHints;

    this.updateKeyboardVisibility();
    this.updateKeyboardButtonHighlight();
    this.renderedState = null;
    this.renderState(this.lastState);
  }

  private getFloatingAnchorRect(): CursorScreenRect | null {
    const pt = this.floatingAnchorPoint ?? this.lastState.cursorPoint;
    const rect = this.boardCanvas.getCellScreenRect(pt);
    if (
      rect &&
      (rect.right < 0 ||
        rect.left > rect.containerWidth ||
        rect.bottom < 0 ||
        rect.top > rect.containerHeight) &&
      this.lastState.cursorPoint &&
      (pt?.x !== this.lastState.cursorPoint.x || pt?.y !== this.lastState.cursorPoint.y)
    ) {
      return this.boardCanvas.getCursorScreenRect();
    }
    return rect;
  }

  renderState(state: GameUiState): void {
    this.lastState = state;
    const board = state.board;
    if (!board) {
      this.renderedState = null;
      return;
    }

    this.titleEl.textContent = board.puzzle.title;
    const total = board.letterCount;
    const filled = state.entries.size;
    const pct = total > 0 ? Math.floor((filled * 100) / total) : 0;
    const timerPart = this.settings.showTimer ? `  •  ${formatDuration(state.elapsedSeconds)}` : '';
    this.subtitleEl.textContent = `${pct}% (${filled}/${total})${timerPart}`;

    this.undoBtn.disabled = !state.canUndo;

    if (state.composingPreview.trim().length > 0) {
      this.feedbackStrip.hidden = false;
      this.feedbackStrip.className = 'feedback-strip composing';
      this.feedbackText.textContent = `🎤 Ввод: «${state.composingPreview}»`;
      this.feedbackClose.hidden = true;
    } else if (state.feedbackBanner) {
      this.feedbackStrip.hidden = false;
      this.feedbackStrip.className = 'feedback-strip banner';
      this.feedbackText.textContent = state.feedbackBanner;
      this.feedbackClose.hidden = false;
    } else {
      this.feedbackStrip.hidden = true;
    }

    const prev = this.renderedState;
    if (
      prev?.board !== state.board ||
      state.activeClueId !== this.floatingAnchorClueId ||
      this.floatingAnchorPoint === null
    ) {
      this.floatingAnchorPoint = state.cursorPoint;
      this.floatingAnchorClueId = state.activeClueId;
    }

    const boardVisualsUnchanged =
      prev !== null &&
      prev.board === state.board &&
      prev.entries === state.entries &&
      prev.revealedKeys === state.revealedKeys &&
      prev.errorKeys === state.errorKeys &&
      prev.activeClueId === state.activeClueId &&
      prev.cursorPoint === state.cursorPoint &&
      prev.hintsUsed === state.hintsUsed &&
      prev.isGridSolved === state.isGridSolved &&
      prev.keywordSolved === state.keywordSolved &&
      prev.keywordChallengePending === state.keywordChallengePending &&
      prev.isSolved === state.isSolved;
    this.renderedState = state;

    if (!boardVisualsUnchanged) {
      const activeClue = getActiveClue(state);
      this.boardCanvas.updateState({
        board,
        entries: state.entries,
        revealedKeys: state.revealedKeys,
        errorKeys: state.errorKeys,
        activeClue,
        cursorPoint: state.cursorPoint,
      });

      this.lazyKeyboard.updateForClue(board.puzzle.id, activeClue, this.settings.strictYo);
      this.lazyKeyboard.repositionFloating(this.getFloatingAnchorRect());

      this.renderCluePanels(state);
    }

    if (prev?.board !== state.board) {
      this.cancelPendingKeywordOpen?.();
      this.cancelPendingKeywordOpen = null;
      this.cancelPendingSolvedOpen?.();
      this.cancelPendingSolvedOpen = null;
    }

    if (
      state.keywordModalAutoOpen &&
      !this.keywordModalOpen &&
      !this.cancelPendingKeywordOpen &&
      board.puzzle.keyword
    ) {
      const expectedPuzzleId = board.puzzle.id;
      this.cancelPendingKeywordOpen = runAfterPointerRelease(() => {
        this.cancelPendingKeywordOpen = null;
        const cur = this.lastState;
        if (
          !this.isScreenActive ||
          cur.board?.puzzle.id !== expectedPuzzleId ||
          !cur.keywordChallengePending ||
          this.keywordModalOpen
        ) {
          return;
        }
        this.openKeywordAssembly();
      });
      this.controller.dismissKeywordAutoOpen();
    }

    if (state.solvedJustNow && !this.solvedDialogShown && !this.cancelPendingSolvedOpen) {
      const expectedPuzzleId = board.puzzle.id;
      this.solvedDialogShown = true;
      this.cancelPendingSolvedOpen = runAfterPointerRelease(() => {
        this.cancelPendingSolvedOpen = null;
        const cur = this.lastState;
        if (!this.isScreenActive || cur.board?.puzzle.id !== expectedPuzzleId || !cur.isSolved) {
          return;
        }
        this.showSolvedDialog(cur);
      });
    } else if (!state.solvedJustNow) {
      this.solvedDialogShown = false;
      this.cancelPendingSolvedOpen?.();
      this.cancelPendingSolvedOpen = null;
    }
  }

  private isLandscapeWide(): boolean {
    const w = this.element.clientWidth || window.innerWidth;
    const h = this.element.clientHeight || window.innerHeight;
    return w >= 760 && w > h;
  }

  private rebuildMiddleLayout(force: boolean): void {
    const landscape = this.isLandscapeWide();
    if (!force && this.lastIsLandscapeWide === landscape && this.middleEl.childElementCount > 0) {
      return;
    }
    this.lastIsLandscapeWide = landscape;

    this.sidePanelBtn.hidden = !landscape;
    this.sidePanelBtn.classList.toggle('highlighted', this.showSidePanel);

    this.middleEl.innerHTML = '';

    if (landscape) {
      const row = document.createElement('div');
      row.className = 'game-landscape-row';
      row.appendChild(this.boardCanvas.container);
      if (this.showSidePanel) {
        row.appendChild(this.sidePanelEl);
      }
      this.middleEl.appendChild(row);
      if (!this.showSidePanel) {
        this.middleEl.appendChild(this.compactClueBar);
      }
    } else {
      this.middleEl.append(
        this.portraitKeywordStrip,
        this.boardCanvas.container,
        this.compactClueBar,
      );
    }

    this.boardCanvas.onViewportResized();
  }

  private toggleKeyboardManual(): void {
    if (this.settings.lazyKeyboardMode === 'AROUND_CLICK') {
      if (this.lazyKeyboard.floatingElement.hidden) {
        this.floatingAnchorPoint = this.lastState.cursorPoint;
        this.floatingAnchorClueId = this.lastState.activeClueId;
        this.lazyKeyboard.revealFloating();
        this.lazyKeyboard.repositionFloating(this.getFloatingAnchorRect());
      } else {
        this.lazyKeyboard.hideFloating();
      }
      this.updateKeyboardButtonHighlight();
      return;
    }

    if (this.settings.lazyKeyboardMode === 'AROUND_BOARD') {
      this.lazyKeyboard.toggleDocked();
      this.updateKeyboardButtonHighlight();
      this.boardCanvas.onViewportResized();
      return;
    }

    if (this.settings.inputMode === 'SYSTEM_IME') {
      if (this.boardCanvas.isSystemKeyboardFocused()) {
        this.boardCanvas.hideSystemKeyboard();
      } else {
        this.boardCanvas.showSystemKeyboard();
      }
    } else {
      this.showInAppKeyboard = !this.showInAppKeyboard;
      this.updateKeyboardVisibility();
      this.boardCanvas.onViewportResized();
    }
  }

  private updateKeyboardVisibility(): void {
    const useFullInApp =
      this.settings.lazyKeyboardMode === 'OFF' &&
      this.settings.inputMode === 'IN_APP_RUSSIAN' &&
      this.showInAppKeyboard;
    this.inAppKeyboard.setVisible(useFullInApp);
    this.lazyKeyboard.setMode(this.settings.lazyKeyboardMode);
    this.updateKeyboardButtonHighlight();
  }

  private updateKeyboardButtonHighlight(): void {
    let active: boolean;
    if (this.settings.lazyKeyboardMode === 'AROUND_CLICK') {
      active = !this.lazyKeyboard.floatingElement.hidden;
    } else if (this.settings.lazyKeyboardMode === 'AROUND_BOARD') {
      active = !this.lazyKeyboard.dockedElement.hidden;
    } else if (this.settings.inputMode === 'SYSTEM_IME') {
      active = this.systemImeVisible;
    } else {
      active = this.showInAppKeyboard;
    }
    this.kbBtn.classList.toggle('highlighted', active);
  }

  private renderCluePanels(state: GameUiState): void {
    const board = state.board;
    if (!board) return;
    const clue = getActiveClue(state);

    if (clue) {
      const meta = ARROW_META[clue.arrow];
      const coords = getClueLetterCoords(clue);
      this.sideClueDirEl.textContent = `${meta.symbol} ${meta.labelRu}`;
      this.sideClueLenEl.textContent = `${clue.answer.length} букв`;
      this.sideClueTextEl.textContent = clue.text;
      this.sideClueMaskEl.textContent = coords
        .map((pt) => state.entries.get(RussianAlphabet.cellKey(pt.x, pt.y)) ?? '•')
        .join(' ');

      const filled = coords.filter((pt) =>
        state.entries.has(RussianAlphabet.cellKey(pt.x, pt.y)),
      ).length;
      this.compactClueText.textContent = `${meta.symbol} ${clue.text}`;
      this.compactClueMeta.textContent = `${meta.labelRu} • ${clue.answer.length} букв (вписано ${filled})`;
    } else {
      this.sideClueDirEl.textContent = '';
      this.sideClueLenEl.textContent = '';
      this.sideClueTextEl.textContent = 'Нажмите на клетку сетки';
      this.sideClueMaskEl.textContent = '';
      this.compactClueText.textContent = 'Выберите слово на сетке';
      this.compactClueMeta.textContent = '';
    }

    const kw = board.puzzle.keyword ?? null;
    if (kw) {
      this.sideKeywordCard.hidden = false;
      this.portraitKeywordStrip.hidden = false;
      this.sideKeywordTitleEl.textContent = state.keywordSolved
        ? 'Ключевое слово собрано ✓'
        : state.keywordChallengePending
          ? 'Все буквы найдены! Соберите слово:'
          : 'Ключевые буквы (случайный порядок)';
      this.sideAssembleKwBtn.hidden = !state.keywordChallengePending;
      this.portraitAssembleKwBtn.hidden = !state.keywordChallengePending;
      this.populateKeywordRow(this.sideKeywordRow, board.puzzle.id, kw, state, false);
      this.populateKeywordRow(this.portraitKeywordRow, board.puzzle.id, kw, state, true);
    } else {
      this.sideKeywordCard.hidden = true;
      this.portraitKeywordStrip.hidden = true;
      this.portraitAssembleKwBtn.hidden = true;
    }

    const solvedWords = getSolvedWordsCount(state);
    const hintPart = state.hintsUsed > 0 ? `  •  Подсказок: ${state.hintsUsed}` : '';
    this.sideFooterEl.textContent = `Слов заполнено: ${solvedWords} / ${board.puzzle.clues.length}${hintPart}`;
  }

  private populateKeywordRow(
    container: HTMLDivElement,
    puzzleId: string,
    kw: KeywordSpec,
    state: GameUiState,
    compact: boolean,
  ): void {
    container.innerHTML = '';

    if (compact) {
      const lbl = document.createElement('span');
      lbl.className = 'kw-inline-label';
      lbl.textContent = state.keywordSolved ? 'Ключ ✓' : 'Ключ ★:';
      container.appendChild(lbl);
    }

    if (state.keywordSolved) {
      // Once assembled, display the solved word in its real order!
      const solvedWord = RussianAlphabet.cleanLettersOnly(kw.word, true);
      for (let i = 0; i < solvedWord.length; i++) {
        const box = document.createElement('div');
        box.className = `kw-box${compact ? ' compact' : ''} filled solved`;
        box.textContent = solvedWord[i];
        container.appendChild(box);
      }
      return;
    }

    // While solving: display collected letters in deterministic shuffled order (no numbers!)
    const shuffled = getShuffledKeywordSlots(puzzleId, kw);
    for (const slot of shuffled) {
      const ch = state.entries.get(RussianAlphabet.cellKey(slot.point.x, slot.point.y));
      const box = document.createElement('div');
      box.className = `kw-box${compact ? ' compact' : ''}${ch ? ' filled' : ''}`;
      box.textContent = ch ?? '★';
      container.appendChild(box);
    }
  }

  private openKeywordAssembly(): void {
    const board = this.lastState.board;
    const kw = board?.puzzle.keyword;
    if (!board || !kw || this.keywordModalOpen) return;

    this.keywordModalOpen = true;
    this.boardCanvas.hideSystemKeyboard();
    this.controller.dismissKeywordAutoOpen();

    showKeywordAssemblyModal({
      puzzleId: board.puzzle.id,
      keyword: kw,
      strictYo: this.settings.strictYo,
      enableHints: this.settings.enableHints,
      callbacks: {
        onSubmitAttempt: (word) => {
          const ok = this.controller.submitKeywordAttempt(word);
          if (ok) this.keywordModalOpen = false;
          return ok;
        },
        onUseHint: () => this.controller.recordKeywordHint(),
        onDismiss: () => {
          this.keywordModalOpen = false;
        },
      },
    });
  }

  private openClueList(): void {
    showClueListModal(this.lastState, (clue) => {
      this.controller.selectClue(clue);
    });
  }

  private toggleOverflowMenu(): void {
    if (this.openMenuEl) {
      this.closeOverflowMenu();
      return;
    }
    const menu = document.createElement('div');
    menu.className = 'overflow-menu';
    menu.addEventListener('click', (e) => e.stopPropagation());

    const lazyLabel = LAZY_KB_MODE_META[this.settings.lazyKeyboardMode].labelRu;

    const items: Array<{ label: string; action: () => void; dividerBefore?: boolean }> = [
      { label: '✓ Проверить всю сетку', action: () => this.controller.checkEntireGrid() },
    ];
    if (this.settings.enableHints) {
      items.push(
        { label: '💡 Открыть букву', action: () => this.controller.revealActiveLetter() },
        { label: '💡 Открыть слово целиком', action: () => this.confirmRevealWord() },
      );
    }
    if (this.lastState.keywordChallengePending) {
      items.push({
        label: '🔑 Собрать ключевое слово',
        action: () => this.openKeywordAssembly(),
        dividerBefore: true,
      });
    }
    items.push(
      { label: 'Очистить текущее слово', action: () => this.controller.clearActiveWord() },
      { label: '≡ Список всех вопросов', action: () => this.openClueList(), dividerBefore: true },
      { label: '⊡ Вписать сетку в экран', action: () => this.boardCanvas.fitToScreen() },
      {
        label: `✨ Буквы слова: ${lazyLabel}`,
        action: () => this.callbacks.onCycleLazyKeyboardMode(),
        dividerBefore: true,
      },
      {
        label:
          this.settings.inputMode === 'SYSTEM_IME'
            ? '⌨ Встроенная русская клавиатура'
            : '🎤 Системная клавиатура (голос)',
        action: () => this.callbacks.onToggleInputMode(),
      },
      { label: 'Экспортировать (.scw.json)', action: () => this.callbacks.onExportCurrentPuzzle() },
      { label: 'Сбросить сканворд', action: () => this.confirmResetPuzzle() },
      { label: '⚙ Настройки', action: () => this.callbacks.onOpenSettings(), dividerBefore: true },
    );

    for (const item of items) {
      if (item.dividerBefore) {
        const hr = document.createElement('hr');
        hr.className = 'menu-divider';
        menu.appendChild(hr);
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'menu-item';
      btn.textContent = item.label;
      btn.addEventListener('click', () => {
        this.closeOverflowMenu();
        item.action();
      });
      menu.appendChild(btn);
    }

    document.body.appendChild(menu);
    const rect = this.menuBtn.getBoundingClientRect();
    menu.style.top = `${Math.min(window.innerHeight - 20, rect.bottom + 4)}px`;
    menu.style.right = `${Math.max(8, window.innerWidth - rect.right)}px`;
    this.openMenuEl = menu;
  }

  private closeOverflowMenu(): void {
    if (this.openMenuEl) {
      this.openMenuEl.remove();
      this.openMenuEl = null;
    }
  }

  private showConfirmDialog(
    titleText: string,
    messageText: string,
    okLabel: string,
    onConfirm: () => void,
  ): void {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    registerModalCleanup(backdrop, () => backdrop.remove());
    const card = document.createElement('div');
    card.className = 'modal-card modal-compact';
    const h2 = document.createElement('h2');
    h2.className = 'modal-title';
    h2.textContent = titleText;
    const p = document.createElement('p');
    p.className = 'muted-text pre-line';
    p.textContent = messageText;
    const actions = document.createElement('div');
    actions.className = 'modal-actions';

    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'pill-btn';
    cancel.textContent = 'Отмена';
    cancel.addEventListener('click', () => backdrop.remove());

    const ok = document.createElement('button');
    ok.type = 'button';
    ok.className = 'pill-btn filled';
    ok.textContent = okLabel;
    ok.addEventListener('click', () => {
      backdrop.remove();
      onConfirm();
    });

    bindBackdropDismiss(backdrop, () => backdrop.remove());

    actions.append(cancel, ok);
    card.append(h2, p, actions);
    backdrop.appendChild(card);
    document.body.appendChild(backdrop);
  }

  private confirmRevealWord(): void {
    this.showConfirmDialog(
      'Открыть слово целиком?',
      'Все буквы текущего слова будут раскрыты и засчитаны как подсказка.',
      'Открыть',
      () => this.controller.revealActiveWord(),
    );
  }

  private confirmResetPuzzle(): void {
    this.showConfirmDialog(
      'Сбросить сканворд?',
      'Все введённые буквы, подсказки и таймер будут очищены.',
      'Сбросить',
      () => this.controller.resetPuzzle(),
    );
  }

  private showSolvedDialog(state: GameUiState): void {
    const kw = state.board?.puzzle.keyword?.word;
    const lines = [
      `Время: ${formatDuration(state.elapsedSeconds)}`,
      `Подсказок использовано: ${state.hintsUsed}`,
    ];
    if (kw) lines.push('', `Ключевое слово: ${kw}`);

    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    registerModalCleanup(backdrop, () => {
      this.controller.dismissSolvedDialog();
      backdrop.remove();
    });
    const card = document.createElement('div');
    card.className = 'modal-card modal-compact';
    const h2 = document.createElement('h2');
    h2.className = 'modal-title';
    h2.textContent = '🎉 Сканворд разгадан!';
    const p = document.createElement('p');
    p.className = 'body-text pre-line';
    p.textContent = lines.join('\n');
    const actions = document.createElement('div');
    actions.className = 'modal-actions';

    const openedAt = performance.now();
    let hadPointerDownInModal = false;
    backdrop.addEventListener('pointerdown', () => {
      hadPointerDownInModal = true;
    });
    const guardClick = (fn: () => void) => (e: MouseEvent) => {
      if (e.isTrusted && e.detail > 0 && !hadPointerDownInModal && performance.now() - openedAt < 500) {
        return;
      }
      fn();
    };

    const stayBtn = document.createElement('button');
    stayBtn.type = 'button';
    stayBtn.className = 'pill-btn';
    stayBtn.textContent = 'Остаться';
    stayBtn.addEventListener(
      'click',
      guardClick(() => {
        this.controller.dismissSolvedDialog();
        backdrop.remove();
      }),
    );

    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'pill-btn filled';
    backBtn.textContent = 'К сборникам';
    backBtn.addEventListener(
      'click',
      guardClick(() => {
        this.controller.dismissSolvedDialog();
        backdrop.remove();
        this.callbacks.onBack();
      }),
    );

    actions.append(stayBtn, backBtn);
    card.append(h2, p, actions);
    backdrop.appendChild(card);
    document.body.appendChild(backdrop);
  }

  private makeIconBtn(
    symbol: string,
    title: string,
    onClick: (e: MouseEvent) => void,
    extraClass = '',
  ): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `icon-btn${extraClass ? ' ' + extraClass : ''}`;
    btn.textContent = symbol;
    btn.title = title;
    btn.setAttribute('aria-label', title);
    btn.addEventListener('click', onClick);
    return btn;
  }
}
