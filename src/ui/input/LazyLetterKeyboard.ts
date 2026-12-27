import { buildLazyLetterPool } from '../../core/keywordChallenge';
import type { ClueEntry } from '../../core/models';
import type { LazyKeyboardMode } from '../../data/settingsStore';
import type { CursorScreenRect } from '../board/ScanwordBoardCanvas';
import { suppressTouchGhostClick } from '../format';

export interface LazyKeyboardCallbacks {
  onLetter: (letter: string) => void;
  onBackspace: () => void;
  onNextWord: () => void;
  onCloseFloating?: () => void;
}

/**
 * Compact letter-pool keyboard ("для ленивых"):
 * Shows only the unique letters of the active word + a few deterministic distractors,
 * either floating near the clicked cell (AROUND_CLICK) or docked around the board (AROUND_BOARD).
 */
export class LazyLetterKeyboard {
  readonly dockedElement: HTMLDivElement;
  readonly floatingElement: HTMLDivElement;
  private readonly callbacks: LazyKeyboardCallbacks;

  private mode: LazyKeyboardMode = 'OFF';
  private letters: string[] = [];
  private currentKey = '';
  private floatingDismissed = false;
  private dockedDismissed = false;

  constructor(callbacks: LazyKeyboardCallbacks) {
    this.callbacks = callbacks;

    this.dockedElement = document.createElement('div');
    this.dockedElement.className = 'lazy-kb-docked';
    this.dockedElement.hidden = true;

    this.floatingElement = document.createElement('div');
    this.floatingElement.className = 'lazy-kb-floating';
    this.floatingElement.hidden = true;
    // Prevent pointer events on floating keyboard from passing through to Canvas
    this.floatingElement.addEventListener('pointerdown', (e) => e.stopPropagation());
  }

  setMode(mode: LazyKeyboardMode): void {
    const modeChanged = this.mode !== mode;
    this.mode = mode;
    if (mode !== 'AROUND_CLICK' || modeChanged) {
      this.floatingDismissed = false;
    }
    if (mode !== 'AROUND_BOARD' || modeChanged) {
      this.dockedDismissed = false;
    }
    this.updateVisibility();
  }

  revealFloating(): void {
    this.floatingDismissed = false;
    this.updateVisibility();
  }

  hideFloating(): void {
    this.floatingDismissed = true;
    this.updateVisibility();
  }

  revealDocked(): void {
    this.dockedDismissed = false;
    this.updateVisibility();
  }

  hideDocked(): void {
    this.dockedDismissed = true;
    this.updateVisibility();
  }

  toggleDocked(): void {
    this.dockedDismissed = !this.dockedDismissed;
    this.updateVisibility();
  }

  updateForClue(puzzleId: string | null, clue: ClueEntry | null, strictYo: boolean): void {
    if (!puzzleId || !clue) {
      this.currentKey = '';
      this.letters = [];
      this.updateVisibility();
      return;
    }
    const key = `${puzzleId}:${clue.id}:${strictYo ? 1 : 0}`;
    if (key !== this.currentKey) {
      this.currentKey = key;
      this.letters = buildLazyLetterPool(puzzleId, clue, strictYo);
      this.renderBoth();
    }
    this.updateVisibility();
  }

  repositionFloating(cursorRect: CursorScreenRect | null): void {
    if (this.mode !== 'AROUND_CLICK' || this.floatingDismissed || this.letters.length === 0) {
      this.floatingElement.hidden = true;
      return;
    }
    if (!cursorRect) {
      this.floatingElement.hidden = true;
      return;
    }

    // Hide if active cell is completely outside the visible canvas viewport
    if (
      cursorRect.right < 0 ||
      cursorRect.left > cursorRect.containerWidth ||
      cursorRect.bottom < 0 ||
      cursorRect.top > cursorRect.containerHeight
    ) {
      this.floatingElement.hidden = true;
      return;
    }

    this.floatingElement.hidden = false;
    const popW = this.floatingElement.offsetWidth || 268;
    const popH = this.floatingElement.offsetHeight || 104;
    const margin = 8;
    const gap = 10;

    // Horizontal: center under/over cursor cell, clamped inside container
    const centerX = cursorRect.left + cursorRect.width / 2;
    const left = Math.max(
      margin,
      Math.min(cursorRect.containerWidth - popW - margin, Math.round(centerX - popW / 2)),
    );

    // Vertical: prefer right below the active cell; flip above if not enough space below
    const spaceBelow = cursorRect.containerHeight - cursorRect.bottom - margin;
    const spaceAbove = cursorRect.top - margin;
    let top: number;
    if (spaceBelow >= popH + gap || spaceBelow >= spaceAbove) {
      top = Math.min(cursorRect.containerHeight - popH - margin, Math.round(cursorRect.bottom + gap));
    } else {
      top = Math.max(margin, Math.round(cursorRect.top - popH - gap));
    }

    this.floatingElement.style.left = `${left}px`;
    this.floatingElement.style.top = `${top}px`;
  }

  private updateVisibility(): void {
    const hasLetters = this.letters.length > 0;
    this.dockedElement.hidden = !(
      this.mode === 'AROUND_BOARD' &&
      hasLetters &&
      !this.dockedDismissed
    );
    this.floatingElement.hidden = !(
      this.mode === 'AROUND_CLICK' &&
      hasLetters &&
      !this.floatingDismissed
    );
  }

  private renderBoth(): void {
    this.renderContainer(this.dockedElement, false);
    this.renderContainer(this.floatingElement, true);
  }

  private renderContainer(target: HTMLDivElement, isFloating: boolean): void {
    target.innerHTML = '';

    if (isFloating) {
      const header = document.createElement('div');
      header.className = 'lazy-kb-float-header';
      const hint = document.createElement('span');
      hint.className = 'lazy-kb-float-label';
      hint.textContent = 'Буквы слова';
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'lazy-kb-close-btn';
      close.textContent = '✕';
      close.setAttribute('aria-label', 'Скрыть мини-клавиатуру');
      close.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        this.hideFloating();
        this.callbacks.onCloseFloating?.();
      });
      suppressTouchGhostClick(close);
      close.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!this.floatingDismissed) {
          this.hideFloating();
          this.callbacks.onCloseFloating?.();
        }
      });
      header.append(hint, close);
      target.appendChild(header);
    }

    const grid = document.createElement('div');
    grid.className = isFloating ? 'lazy-kb-grid floating' : 'lazy-kb-grid docked';

    const bindKeyPress = (btn: HTMLButtonElement, onPress: () => void) => {
      let lastPointerDownMs = -1000;
      btn.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault();
        lastPointerDownMs = performance.now();
        btn.classList.add('pressed');
        onPress();
      });
      suppressTouchGhostClick(btn);
      btn.addEventListener('click', () => {
        if (performance.now() - lastPointerDownMs < 600) {
          lastPointerDownMs = -1000;
          return;
        }
        onPress();
      });
      const release = () => btn.classList.remove('pressed');
      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
      btn.addEventListener('pointerleave', release);
    };

    for (const letter of this.letters) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'lazy-key';
      btn.textContent = letter;
      btn.setAttribute('aria-label', `Буква ${letter}`);
      bindKeyPress(btn, () => this.callbacks.onLetter(letter));
      grid.appendChild(btn);
    }

    // Action keys: next word + backspace
    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'lazy-key lazy-action';
    nextBtn.textContent = '→';
    nextBtn.title = 'Следующее слово';
    nextBtn.setAttribute('aria-label', 'Следующее слово');
    bindKeyPress(nextBtn, () => this.callbacks.onNextWord());

    const bkspBtn = document.createElement('button');
    bkspBtn.type = 'button';
    bkspBtn.className = 'lazy-key lazy-action';
    bkspBtn.textContent = '⌫';
    bkspBtn.title = 'Удалить букву';
    bkspBtn.setAttribute('aria-label', 'Удалить букву');
    bindKeyPress(bkspBtn, () => this.callbacks.onBackspace());

    grid.append(nextBtn, bkspBtn);
    target.appendChild(grid);
  }
}
