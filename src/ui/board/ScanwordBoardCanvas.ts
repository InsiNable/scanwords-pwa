import { wrapClueText } from '../../core/hyphenator';
import {
  type ClueEntry,
  getClueLetterCoords,
  type GridPoint,
  RussianAlphabet,
  type ScanwordBoard,
} from '../../core/models';
import { PALETTES, type ThemePalette } from '../theme/themes';

interface CachedClueLayout {
  lines: string[];
  fontSize: number;
  lineHeight: number;
  totalHeight: number;
}

interface PointerSample {
  x: number;
  y: number;
  time: number;
}

export interface CursorScreenRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
  containerWidth: number;
  containerHeight: number;
}

export interface BoardViewCallbacks {
  onCellTap: (x: number, y: number, fracX: number, fracY: number) => void;
  onCommitText: (text: string) => void;
  onComposingChanged: (text: string) => void;
  onBackspace: () => void;
  onNextWord: () => void;
  onMoveDirection: (dx: number, dy: number) => void;
  onUndo: () => void;
  onSystemImeVisibilityChange: (visible: boolean) => void;
  onViewportOrCursorChanged?: () => void;
}

const BASE_CELL_PX = 58;
const PADDING_PX = 16;
const SENTINEL = ' ';
const FONT_FAMILY =
  '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, "DejaVu Sans", sans-serif';

/**
 * High-DPI HTML5 Canvas scanword board (4-pass rendering, 6 directional vector arrows,
 * cached Russian-hyphenated clue cells, pointer pinch/pan/inertia, hardware keyboard,
 * and hidden-input bridge for iOS/Android system keyboard & voice dictation).
 */
export class ScanwordBoardCanvas {
  readonly container: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly imeInput: HTMLInputElement;
  private readonly callbacks: BoardViewCallbacks;
  private readonly resizeObserver: ResizeObserver;

  systemImeEnabled = false;
  private isScreenActive = false;

  private board: ScanwordBoard | null = null;
  private entries: Map<string, string> = new Map();
  private revealedKeys: Set<string> = new Set();
  private errorKeys: Set<string> = new Set();
  private activeClue: ClueEntry | null = null;
  private activeWordKeySet = new Set<string>();
  private cursorPoint: GridPoint | null = null;
  private hoverCell: GridPoint | null = null;
  private palette: ThemePalette = PALETTES.NEWSPAPER;

  private viewW = 0;
  private viewH = 0;
  private dpr = 1;
  private fitScale = 1;
  private currentScale = 1;
  private offsetX = 0;
  private offsetY = 0;
  private initializedBoardId: string | null = null;

  private clueLayouts = new Map<string, CachedClueLayout>();
  private cachedLayoutBoardId: string | null = null;

  // Pointer gestures state
  private readonly activePointers = new Map<number, { x: number; y: number }>();
  private downPos: { x: number; y: number; time: number; pointerId: number } | null = null;
  private gestureMoved = false;
  private lastTap: { x: number; y: number; time: number } | null = null;
  private pinchStartDist = 0;
  private pinchStartScale = 1;
  private pinchStartMidX = 0;
  private pinchStartMidY = 0;
  private pinchStartOffsetX = 0;
  private pinchStartOffsetY = 0;
  private velocitySamples: PointerSample[] = [];
  private flingVx = 0;
  private flingVy = 0;
  private flingRaf: number | null = null;
  private drawRaf: number | null = null;

  // IME composing & focus state
  private isComposing = false;
  private imeFocused = false;
  private inPointerUpTap = false;
  private pendingImeFocusOnClick = false;
  private pendingImeFocusAtMs = 0;
  private maxViewportHeight = 0;
  private wasKeyboardViewportShrunk = false;

  constructor(callbacks: BoardViewCallbacks) {
    this.callbacks = callbacks;

    this.container = document.createElement('div');
    this.container.className = 'board-container';

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'board-canvas';
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    this.ctx = ctx;
    this.container.appendChild(this.canvas);

    // Visually hidden in-viewport input for iOS/Android system keyboard & voice dictation
    this.imeInput = document.createElement('input');
    this.imeInput.type = 'text';
    this.imeInput.className = 'board-ime-input';
    this.imeInput.setAttribute('aria-label', 'Ввод букв сканворда');
    this.imeInput.setAttribute('lang', 'ru');
    this.imeInput.setAttribute('inputmode', 'text');
    this.imeInput.setAttribute('enterkeyhint', 'next');
    this.imeInput.autocomplete = 'off';
    this.imeInput.autocapitalize = 'characters';
    this.imeInput.spellcheck = false;
    this.imeInput.setAttribute('autocorrect', 'off');
    this.imeInput.value = SENTINEL;
    this.container.appendChild(this.imeInput);

    this.bindPointerEvents();
    this.bindImeEvents();
    window.addEventListener('keydown', this.handleWindowKeyDown);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);
  }

  destroy(): void {
    this.stopFling();
    if (this.drawRaf !== null) cancelAnimationFrame(this.drawRaf);
    this.resizeObserver.disconnect();
    window.removeEventListener('keydown', this.handleWindowKeyDown);
  }

  setScreenActive(active: boolean): void {
    this.isScreenActive = active;
    if (!active) {
      this.pendingImeFocusOnClick = false;
      this.hideSystemKeyboard();
    } else {
      this.maxViewportHeight = 0;
      this.wasKeyboardViewportShrunk = false;
      this.handleResize();
    }
  }

  applyTheme(newPalette: ThemePalette): void {
    if (this.palette.mode !== newPalette.mode) {
      this.palette = newPalette;
      this.scheduleDraw();
    }
  }

  updateState(params: {
    board: ScanwordBoard | null;
    entries: Map<string, string>;
    revealedKeys: Set<string>;
    errorKeys: Set<string>;
    activeClue: ClueEntry | null;
    cursorPoint: GridPoint | null;
  }): void {
    const boardChanged = this.board?.puzzle.id !== params.board?.puzzle.id;
    const clueChanged = this.activeClue?.id !== params.activeClue?.id;
    const cursorChanged =
      this.cursorPoint?.x !== params.cursorPoint?.x ||
      this.cursorPoint?.y !== params.cursorPoint?.y;

    this.board = params.board;
    this.entries = params.entries;
    this.revealedKeys = params.revealedKeys;
    this.errorKeys = params.errorKeys;
    this.activeClue = params.activeClue;
    this.activeWordKeySet = new Set(
      params.activeClue
        ? getClueLetterCoords(params.activeClue).map((pt) => RussianAlphabet.cellKey(pt.x, pt.y))
        : [],
    );
    this.cursorPoint = params.cursorPoint;

    if (clueChanged) {
      this.resetImeBuffer();
    }
    if (boardChanged) {
      this.initializedBoardId = null;
      this.stopFling();
      this.ensureClueLayouts();
      this.recomputeFitScale();
      if (this.viewW > 0 && this.viewH > 0) {
        this.fitToScreen();
      }
    } else {
      this.ensureClueLayouts();
      if (cursorChanged) {
        this.ensureCursorVisible();
      }
    }
    this.scheduleDraw();
  }

  fitToScreen(immediate = false): void {
    const b = this.board;
    if (!b || this.viewW <= 0 || this.viewH <= 0) return;
    this.stopFling();
    this.recomputeFitScale();
    this.currentScale = this.fitScale;
    this.offsetX = (this.viewW - b.width * BASE_CELL_PX * this.currentScale) / 2;
    this.offsetY = (this.viewH - b.height * BASE_CELL_PX * this.currentScale) / 2;
    this.initializedBoardId = b.puzzle.id;
    if (immediate) {
      this.drawNow();
    } else {
      this.scheduleDraw();
    }
  }

  zoomBy(factor: number): void {
    if (this.viewW <= 0 || this.viewH <= 0) return;
    this.stopFling();
    this.zoomAt(this.viewW / 2, this.viewH / 2, this.currentScale * factor);
  }

  showSystemKeyboard(): void {
    if (!this.systemImeEnabled) return;
    if (this.inPointerUpTap) {
      this.pendingImeFocusOnClick = true;
      this.pendingImeFocusAtMs = performance.now();
      return;
    }
    this.pendingImeFocusOnClick = false;
    this.focusImeInputNow();
  }

  private focusImeInputNow(): void {
    if (!this.systemImeEnabled) return;
    const alreadyFocused = document.activeElement === this.imeInput;
    if (!alreadyFocused) {
      this.resetImeBuffer();
    } else if (this.imeInput.value === '') {
      this.imeInput.value = SENTINEL;
    }
    try {
      this.imeInput.focus({ preventScroll: true });
      this.imeInput.setSelectionRange(this.imeInput.value.length, this.imeInput.value.length);
    } catch {
      this.imeInput.focus();
    }
  }

  hideSystemKeyboard(): void {
    this.pendingImeFocusOnClick = false;
    this.wasKeyboardViewportShrunk = false;
    this.resetImeBuffer();
    if (document.activeElement === this.imeInput) {
      this.imeInput.blur();
    }
  }

  isSystemKeyboardFocused(): boolean {
    return this.imeFocused;
  }

  onViewportResized(): void {
    const vv = window.visualViewport;
    if (vv && this.isScreenActive) {
      const vh = Math.round(vv.height);
      if (vh > this.maxViewportHeight) {
        this.maxViewportHeight = vh;
      }
      const shrink = this.maxViewportHeight - vh;
      if (this.imeFocused && shrink > 120) {
        this.wasKeyboardViewportShrunk = true;
      } else if (this.imeFocused && this.wasKeyboardViewportShrunk && shrink < 60) {
        // Android soft keyboard was dismissed via OS hide/back button without blurring input
        this.wasKeyboardViewportShrunk = false;
        this.imeInput.blur();
      }
    }
    this.handleResize();
    this.ensureCursorVisible();
    this.drawNow();
  }

  getCellScreenRect(pt: GridPoint | null): CursorScreenRect | null {
    if (!pt || this.viewW <= 0 || this.viewH <= 0) return null;
    const cellSize = BASE_CELL_PX * this.currentScale;
    const left = this.offsetX + pt.x * cellSize;
    const top = this.offsetY + pt.y * cellSize;
    return {
      left,
      top,
      right: left + cellSize,
      bottom: top + cellSize,
      width: cellSize,
      height: cellSize,
      containerWidth: this.viewW,
      containerHeight: this.viewH,
    };
  }

  getCursorScreenRect(): CursorScreenRect | null {
    return this.getCellScreenRect(this.cursorPoint);
  }

  private resetImeBuffer(): void {
    this.isComposing = false;
    this.imeInput.value = SENTINEL;
    if (document.activeElement === this.imeInput) {
      try {
        this.imeInput.setSelectionRange(SENTINEL.length, SENTINEL.length);
      } catch {
        // ignore
      }
    }
    this.callbacks.onComposingChanged('');
  }

  private handleResize(): void {
    const rect = this.container.getBoundingClientRect();
    const w = Math.floor(rect.width);
    const h = Math.floor(rect.height);
    if (w <= 0 || h <= 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    if (w === this.viewW && h === this.viewH && dpr === this.dpr) return;

    if (w !== this.viewW) {
      // Orientation or viewport width changed — reset keyboard shrink baseline
      this.maxViewportHeight = 0;
      this.wasKeyboardViewportShrunk = false;
    }

    this.viewW = w;
    this.viewH = h;
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;

    this.recomputeFitScale();
    if (this.board && this.initializedBoardId !== this.board.puzzle.id) {
      this.fitToScreen(true);
    } else {
      this.clampOffsets();
      this.ensureCursorVisible();
      // Paint synchronously right after resizing the canvas backing store to prevent blank/black flashes
      this.drawNow();
    }
  }

  private recomputeFitScale(): void {
    const b = this.board;
    if (!b || this.viewW <= 0 || this.viewH <= 0) return;
    const sx = (this.viewW - PADDING_PX * 2) / (b.width * BASE_CELL_PX);
    const sy = (this.viewH - PADDING_PX * 2) / (b.height * BASE_CELL_PX);
    this.fitScale = Math.max(0.32, Math.min(1.55, Math.min(sx, sy)));
  }

  private clampOffsets(): void {
    const b = this.board;
    if (!b) return;
    const scaledW = b.width * BASE_CELL_PX * this.currentScale;
    const scaledH = b.height * BASE_CELL_PX * this.currentScale;
    const margin = BASE_CELL_PX * this.currentScale * 0.5;

    if (scaledW + PADDING_PX * 2 <= this.viewW) {
      this.offsetX = (this.viewW - scaledW) / 2;
    } else {
      this.offsetX = Math.max(this.viewW - scaledW - margin, Math.min(margin, this.offsetX));
    }

    if (scaledH + PADDING_PX * 2 <= this.viewH) {
      this.offsetY = (this.viewH - scaledH) / 2;
    } else {
      this.offsetY = Math.max(this.viewH - scaledH - margin, Math.min(margin, this.offsetY));
    }
  }

  private ensureCursorVisible(): void {
    const pt = this.cursorPoint;
    if (!pt || this.viewW <= 0 || this.viewH <= 0) return;
    const cellSize = BASE_CELL_PX * this.currentScale;
    const cellLeft = this.offsetX + pt.x * cellSize;
    const cellTop = this.offsetY + pt.y * cellSize;
    const safeMargin = Math.min(cellSize * 0.75, Math.min(this.viewW, this.viewH) * 0.25);

    let dx = 0;
    let dy = 0;
    if (cellLeft < safeMargin) dx = safeMargin - cellLeft;
    else if (cellLeft + cellSize > this.viewW - safeMargin) {
      dx = this.viewW - safeMargin - (cellLeft + cellSize);
    }

    if (cellTop < safeMargin) dy = safeMargin - cellTop;
    else if (cellTop + cellSize > this.viewH - safeMargin) {
      dy = this.viewH - safeMargin - (cellTop + cellSize);
    }

    if (dx !== 0 || dy !== 0) {
      this.offsetX += dx;
      this.offsetY += dy;
      this.clampOffsets();
    }
  }

  private zoomAt(focusX: number, focusY: number, targetScale: number): void {
    const oldScale = this.currentScale;
    const newScale = Math.max(0.32, Math.min(2.8, targetScale));
    const ratio = newScale / oldScale;
    this.offsetX = focusX - (focusX - this.offsetX) * ratio;
    this.offsetY = focusY - (focusY - this.offsetY) * ratio;
    this.currentScale = newScale;
    this.clampOffsets();
    this.scheduleDraw();
  }

  // --- Pointer Gestures (1-finger pan + inertia, 2-finger pinch, tap, double-tap, wheel, hover) ---

  private getCanvasPoint(e: PointerEvent | WheelEvent): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  private bindPointerEvents(): void {
    this.canvas.addEventListener('mousedown', (e) => {
      // Prevent tapping the canvas from stealing/clearing focus away from the hidden IME input
      if (this.systemImeEnabled) {
        e.preventDefault();
      }
    });

    this.canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
    });

    this.canvas.addEventListener('click', () => {
      if (!this.pendingImeFocusOnClick) return;
      this.pendingImeFocusOnClick = false;
      if (!this.systemImeEnabled) return;
      if (performance.now() - this.pendingImeFocusAtMs > 1000) return;
      this.focusImeInputNow();
    });

    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      this.stopFling();
      const pt = this.getCanvasPoint(e);
      this.activePointers.set(e.pointerId, pt);
      if (e.pointerType === 'mouse') {
        try {
          this.canvas.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
      }

      if (this.activePointers.size === 1) {
        this.downPos = { x: pt.x, y: pt.y, time: performance.now(), pointerId: e.pointerId };
        this.gestureMoved = false;
        this.velocitySamples = [{ x: pt.x, y: pt.y, time: performance.now() }];
      } else if (this.activePointers.size === 2) {
        this.gestureMoved = true;
        this.downPos = null;
        this.velocitySamples = [];
        const pts = Array.from(this.activePointers.values());
        this.pinchStartDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
        this.pinchStartScale = this.currentScale;
        this.pinchStartMidX = (pts[0].x + pts[1].x) / 2;
        this.pinchStartMidY = (pts[0].y + pts[1].y) / 2;
        this.pinchStartOffsetX = this.offsetX;
        this.pinchStartOffsetY = this.offsetY;
      }
    });

    this.canvas.addEventListener('pointermove', (e) => {
      const pt = this.getCanvasPoint(e);

      // Hover highlight for mouse / Apple Pencil Hover when no button pressed
      if (!this.activePointers.has(e.pointerId)) {
        if (e.pointerType === 'mouse' || e.pointerType === 'pen') {
          this.updateHover(pt.x, pt.y);
        }
        return;
      }

      const prev = this.activePointers.get(e.pointerId)!;
      this.activePointers.set(e.pointerId, pt);

      if (this.activePointers.size === 1 && this.downPos && this.downPos.pointerId === e.pointerId) {
        const totalDist = Math.hypot(pt.x - this.downPos.x, pt.y - this.downPos.y);
        if (totalDist > 6) this.gestureMoved = true;

        if (this.gestureMoved) {
          this.offsetX += pt.x - prev.x;
          this.offsetY += pt.y - prev.y;
          this.clampOffsets();
          this.scheduleDraw();

          const now = performance.now();
          this.velocitySamples.push({ x: pt.x, y: pt.y, time: now });
          while (this.velocitySamples.length > 6) this.velocitySamples.shift();
        }
      } else if (this.activePointers.size === 2) {
        const pts = Array.from(this.activePointers.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
        const midX = (pts[0].x + pts[1].x) / 2;
        const midY = (pts[0].y + pts[1].y) / 2;
        const newScale = Math.max(0.32, Math.min(2.8, this.pinchStartScale * (dist / this.pinchStartDist)));
        const ratio = newScale / this.pinchStartScale;
        this.currentScale = newScale;
        this.offsetX = midX - (this.pinchStartMidX - this.pinchStartOffsetX) * ratio;
        this.offsetY = midY - (this.pinchStartMidY - this.pinchStartOffsetY) * ratio;
        this.clampOffsets();
        this.scheduleDraw();
      }
    });

    const handlePointerEnd = (e: PointerEvent, canceled: boolean) => {
      const pt = this.getCanvasPoint(e);
      const wasSingle = this.activePointers.size === 1;
      this.activePointers.delete(e.pointerId);

      if (!canceled && wasSingle && this.downPos && this.downPos.pointerId === e.pointerId) {
        if (!this.gestureMoved) {
          const tapDurationMs = performance.now() - this.downPos.time;
          // Quick taps (< 380ms) defer IME focus to canvas `click` (after synthetic mousedown/mouseup)
          // so Android Chrome/Firefox + Gboard/Samsung Keyboard do not immediately blur the input.
          // Long-presses (>= 380ms) suppress `click`, so focus directly on pointerup.
          const deferToClick = tapDurationMs < 380;
          this.inPointerUpTap = deferToClick;
          try {
            this.handleTap(pt.x, pt.y);
          } finally {
            this.inPointerUpTap = false;
          }
        } else {
          this.pendingImeFocusOnClick = false;
          this.startFlingFromSamples();
        }
      } else if (canceled) {
        this.pendingImeFocusOnClick = false;
      }

      if (this.activePointers.size === 1) {
        // Transition from 2 fingers back to 1 finger cleanly without jumping
        const [remId, remPt] = Array.from(this.activePointers.entries())[0];
        this.downPos = { x: remPt.x, y: remPt.y, time: performance.now(), pointerId: remId };
        this.gestureMoved = true;
        this.velocitySamples = [];
      } else if (this.activePointers.size === 0) {
        this.downPos = null;
      }
    };

    this.canvas.addEventListener('pointerup', (e) => handlePointerEnd(e, false));
    this.canvas.addEventListener('pointercancel', (e) => handlePointerEnd(e, true));
    this.canvas.addEventListener('pointerleave', () => {
      if (this.hoverCell) {
        this.hoverCell = null;
        this.scheduleDraw();
      }
    });

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const pt = this.getCanvasPoint(e);
        const factor = e.deltaY < 0 ? 1.12 : 0.89;
        this.zoomAt(pt.x, pt.y, this.currentScale * factor);
      },
      { passive: false },
    );
  }

  private updateHover(x: number, y: number): void {
    const b = this.board;
    if (!b) return;
    const bx = Math.floor((x - this.offsetX) / (BASE_CELL_PX * this.currentScale));
    const by = Math.floor((y - this.offsetY) / (BASE_CELL_PX * this.currentScale));
    const next = bx >= 0 && bx < b.width && by >= 0 && by < b.height ? { x: bx, y: by } : null;
    if (next?.x !== this.hoverCell?.x || next?.y !== this.hoverCell?.y) {
      this.hoverCell = next;
      this.scheduleDraw();
    }
  }

  private handleTap(x: number, y: number): void {
    const b = this.board;
    if (!b) return;

    const now = performance.now();
    // Double tap -> smart zoom toggle (fit <-> zoomed in)
    if (
      this.lastTap &&
      now - this.lastTap.time < 300 &&
      Math.hypot(x - this.lastTap.x, y - this.lastTap.y) < 28
    ) {
      this.lastTap = null;
      this.pendingImeFocusOnClick = false;
      if (this.currentScale < this.fitScale * 1.35) {
        const target = Math.min(2.2, Math.max(this.fitScale * 1.65, 1.25));
        this.zoomAt(x, y, target);
      } else {
        this.fitToScreen();
      }
      return;
    }
    this.lastTap = { x, y, time: now };

    const bx = (x - this.offsetX) / (BASE_CELL_PX * this.currentScale);
    const by = (y - this.offsetY) / (BASE_CELL_PX * this.currentScale);
    const cx = Math.floor(bx);
    const cy = Math.floor(by);
    if (cx >= 0 && cx < b.width && cy >= 0 && cy < b.height) {
      const fracX = bx - cx;
      const fracY = by - cy;
      this.callbacks.onCellTap(cx, cy, fracX, fracY);
    }
  }

  private startFlingFromSamples(): void {
    if (this.velocitySamples.length < 2) return;
    const first = this.velocitySamples[0];
    const last = this.velocitySamples[this.velocitySamples.length - 1];
    const dt = last.time - first.time;
    if (dt <= 0 || dt > 250) return;

    const vx = ((last.x - first.x) / dt) * 16; // px per 16ms frame
    const vy = ((last.y - first.y) / dt) * 16;
    if (Math.hypot(vx, vy) < 1.5) return;

    this.flingVx = Math.max(-48, Math.min(48, vx));
    this.flingVy = Math.max(-48, Math.min(48, vy));

    const step = () => {
      this.offsetX += this.flingVx;
      this.offsetY += this.flingVy;
      this.clampOffsets();
      this.scheduleDraw();

      this.flingVx *= 0.91;
      this.flingVy *= 0.91;
      if (Math.hypot(this.flingVx, this.flingVy) > 0.35) {
        this.flingRaf = requestAnimationFrame(step);
      } else {
        this.flingRaf = null;
      }
    };
    this.flingRaf = requestAnimationFrame(step);
  }

  private stopFling(): void {
    if (this.flingRaf !== null) {
      cancelAnimationFrame(this.flingRaf);
      this.flingRaf = null;
    }
    this.flingVx = 0;
    this.flingVy = 0;
  }

  // --- Hidden IME Input Bridge + Hardware Keyboard ---

  private bindImeEvents(): void {
    this.imeInput.addEventListener('focus', () => {
      this.imeFocused = true;
      this.imeInput.value = SENTINEL;
      this.callbacks.onSystemImeVisibilityChange(true);
    });

    this.imeInput.addEventListener('blur', () => {
      this.imeFocused = false;
      this.isComposing = false;
      this.imeInput.value = SENTINEL;
      this.callbacks.onComposingChanged('');
      this.callbacks.onSystemImeVisibilityChange(false);
    });

    this.imeInput.addEventListener('compositionstart', () => {
      this.isComposing = true;
    });

    this.imeInput.addEventListener('compositionupdate', (e) => {
      this.isComposing = true;
      this.callbacks.onComposingChanged((e.data ?? '').trim());
    });

    this.imeInput.addEventListener('compositionend', (e) => {
      this.isComposing = false;
      const text = (e.data || this.imeInput.value).trim();
      this.imeInput.value = SENTINEL;
      this.callbacks.onComposingChanged('');
      if (text.length > 0) {
        this.callbacks.onCommitText(text);
      }
    });

    this.imeInput.addEventListener('input', () => {
      if (this.isComposing) return;
      const val = this.imeInput.value;
      if (val.length === 0) {
        // Sentinel space was deleted -> Backspace
        this.imeInput.value = SENTINEL;
        this.callbacks.onBackspace();
        return;
      }
      const inserted = val.startsWith(SENTINEL) ? val.slice(SENTINEL.length) : val;
      this.imeInput.value = SENTINEL;
      const trimmed = inserted.trim();
      if (trimmed.length > 0) {
        this.callbacks.onCommitText(trimmed);
      }
    });

    this.imeInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        this.callbacks.onNextWord();
      } else if (e.key === 'Backspace' && this.imeInput.value === SENTINEL && !this.isComposing) {
        e.preventDefault();
        this.callbacks.onBackspace();
      }
    });
  }

  private readonly handleWindowKeyDown = (e: KeyboardEvent): void => {
    if (!this.isScreenActive) return;
    // Ignore typing inside modal inputs/dialogs or while a modal dialog is open
    if (document.querySelector('.modal-backdrop')) return;
    const active = document.activeElement;
    if (
      active &&
      active !== this.imeInput &&
      (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT')
    ) {
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      this.callbacks.onUndo();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    // If hidden IME input has focus, let its own input/composition handlers handle characters
    const fromIme = active === this.imeInput;

    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      this.callbacks.onMoveDirection(-1, 0);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      this.callbacks.onMoveDirection(1, 0);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      this.callbacks.onMoveDirection(0, -1);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      this.callbacks.onMoveDirection(0, 1);
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      if (!fromIme) {
        e.preventDefault();
        this.callbacks.onNextWord();
      }
    } else if (e.key === 'Backspace' || e.key === 'Delete') {
      if (!fromIme) {
        e.preventDefault();
        this.callbacks.onBackspace();
      }
    } else if (!fromIme && e.key.length === 1 && RussianAlphabet.isRussianLetter(e.key)) {
      e.preventDefault();
      this.callbacks.onCommitText(e.key);
    }
  };

  // --- Clue Layout Cache (Precomputed once per puzzle, zero GC during pan/zoom) ---

  private ensureClueLayouts(): void {
    const b = this.board;
    if (!b) return;
    if (this.cachedLayoutBoardId === b.puzzle.id) return;

    const map = new Map<string, CachedClueLayout>();
    const padX = Math.max(3, Math.floor(BASE_CELL_PX * 0.075));
    const maxW = BASE_CELL_PX - padX * 2;
    const maxSingleH = BASE_CELL_PX * 0.88;
    const maxSplitH = BASE_CELL_PX * 0.44;

    const singleSizes = [10.2, 9.4, 8.6, 7.9, 7.2, 6.5];
    const splitSizes = [8.0, 7.3, 6.6, 6.0, 5.4];

    for (let y = 0; y < b.height; y++) {
      for (let x = 0; x < b.width; x++) {
        const cell = b.cellAt(x, y);
        if (!cell) continue;
        if (cell.type === 'clue_single') {
          map.set(`${cell.clue.id}:0`, this.measureFitClue(cell.clue.text, maxW, maxSingleH, 4, singleSizes));
        } else if (cell.type === 'clue_split') {
          map.set(`${cell.topClue.id}:1`, this.measureFitClue(cell.topClue.text, maxW, maxSplitH, 2, splitSizes));
          map.set(
            `${cell.bottomClue.id}:1`,
            this.measureFitClue(cell.bottomClue.text, maxW, maxSplitH, 2, splitSizes),
          );
        }
      }
    }

    this.clueLayouts = map;
    this.cachedLayoutBoardId = b.puzzle.id;
  }

  private measureFitClue(
    text: string,
    maxWidth: number,
    maxHeight: number,
    maxLines: number,
    fontSizes: number[],
  ): CachedClueLayout {
    let fallback: CachedClueLayout | null = null;
    for (const fontSize of fontSizes) {
      this.ctx.font = `500 ${fontSize}px ${FONT_FAMILY}`;
      const wrapped = wrapClueText(text, maxWidth, (s) => this.ctx.measureText(s).width, maxLines);
      const lineHeight = fontSize * 1.12;
      const totalHeight = wrapped.lines.length * lineHeight;
      const layout: CachedClueLayout = {
        lines: wrapped.lines,
        fontSize,
        lineHeight,
        totalHeight,
      };
      fallback = layout;
      if (!wrapped.truncated && totalHeight <= maxHeight) {
        return layout;
      }
    }
    return fallback!;
  }

  // --- 4-Pass 60/120Hz Canvas Renderer ---

  private scheduleDraw(): void {
    if (this.drawRaf !== null) return;
    this.drawRaf = requestAnimationFrame(() => {
      this.drawRaf = null;
      this.draw();
      this.callbacks.onViewportOrCursorChanged?.();
    });
  }

  private drawNow(): void {
    if (this.drawRaf !== null) {
      cancelAnimationFrame(this.drawRaf);
      this.drawRaf = null;
    }
    this.draw();
    this.callbacks.onViewportOrCursorChanged?.();
  }

  private draw(): void {
    const ctx = this.ctx;
    const p = this.palette;
    if (this.viewW <= 0 || this.viewH <= 0) return;

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = p.boardCanvasBackground;
    ctx.fillRect(0, 0, this.viewW, this.viewH);

    const b = this.board;
    if (!b) {
      ctx.restore();
      return;
    }

    const boardW = b.width * BASE_CELL_PX;
    const boardH = b.height * BASE_CELL_PX;

    ctx.translate(this.offsetX, this.offsetY);
    ctx.scale(this.currentScale, this.currentScale);

    // Pass 1: Cells, keyword badges, entered letters, clue text
    for (let y = 0; y < b.height; y++) {
      for (let x = 0; x < b.width; x++) {
        const cell = b.cellAt(x, y);
        if (!cell) continue;
        const left = x * BASE_CELL_PX;
        const top = y * BASE_CELL_PX;

        if (cell.type === 'block') {
          ctx.fillStyle = p.blockCellBackground;
          ctx.fillRect(left, top, BASE_CELL_PX, BASE_CELL_PX);
        } else if (cell.type === 'letter') {
          const key = RussianAlphabet.cellKey(x, y);
          const isCursor = this.cursorPoint?.x === x && this.cursorPoint?.y === y;
          const isInWord = this.activeWordKeySet.has(key);
          const isError = this.errorKeys.has(key);
          const isKeyword = cell.keywordNumber !== null;

          ctx.fillStyle = isError
            ? p.errorCellBackground
            : isCursor
              ? p.activeCursorHighlight
              : isInWord
                ? p.activeWordHighlight
                : isKeyword
                  ? p.keywordCellTint
                  : p.letterCellBackground;
          ctx.fillRect(left, top, BASE_CELL_PX, BASE_CELL_PX);

          if (this.hoverCell && this.hoverCell.x === x && this.hoverCell.y === y && !isCursor) {
            ctx.fillStyle = p.hoverHighlight;
            ctx.fillRect(left, top, BASE_CELL_PX, BASE_CELL_PX);
          }

          if (cell.keywordNumber !== null) {
            // Place star badge in top-right corner so incoming → / ↱ arrows from left never overlap it,
            // and without revealing the spelling order of the shuffled keyword challenge!
            const badge = BASE_CELL_PX * 0.27;
            const bx = left + BASE_CELL_PX - badge - 2.5;
            const by = top + 2.5;
            ctx.fillStyle = p.keywordBadgeBg;
            this.fillRoundRect(ctx, bx, by, badge, badge, 3);
            ctx.fillStyle = p.keywordBadgeText;
            ctx.font = `700 9.5px ${FONT_FAMILY}`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('★', bx + badge / 2, by + badge / 2 + 0.5);
          }

          const entered = this.entries.get(key);
          if (entered) {
            ctx.fillStyle = isError
              ? p.errorLetterInk
              : this.revealedKeys.has(key)
                ? p.revealedLetterColor
                : p.userLetterColor;
            ctx.font = `700 26px ${FONT_FAMILY}`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            const cy = top + BASE_CELL_PX / 2 + (isKeyword ? BASE_CELL_PX * 0.06 : 1);
            ctx.fillText(entered, left + BASE_CELL_PX / 2, cy);
          }
        } else if (cell.type === 'clue_single') {
          const isActive = this.activeClue?.id === cell.clue.id;
          ctx.fillStyle = isActive ? p.activeClueCellBackground : p.clueCellBackground;
          ctx.fillRect(left, top, BASE_CELL_PX, BASE_CELL_PX);

          const layout = this.clueLayouts.get(`${cell.clue.id}:0`);
          if (layout) {
            this.drawClueLayout(ctx, layout, left + BASE_CELL_PX / 2, top + BASE_CELL_PX / 2);
          }
        } else if (cell.type === 'clue_split') {
          const halfH = BASE_CELL_PX / 2;
          ctx.fillStyle =
            this.activeClue?.id === cell.topClue.id
              ? p.activeClueCellBackground
              : p.clueCellBackground;
          ctx.fillRect(left, top, BASE_CELL_PX, halfH);

          ctx.fillStyle =
            this.activeClue?.id === cell.bottomClue.id
              ? p.activeClueCellBackground
              : p.clueCellBackground;
          ctx.fillRect(left, top + halfH, BASE_CELL_PX, halfH);

          ctx.strokeStyle = p.clueSplitDividerColor;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(left + 2, top + halfH);
          ctx.lineTo(left + BASE_CELL_PX - 2, top + halfH);
          ctx.stroke();

          const topLayout = this.clueLayouts.get(`${cell.topClue.id}:1`);
          if (topLayout) {
            this.drawClueLayout(ctx, topLayout, left + BASE_CELL_PX / 2, top + halfH / 2);
          }
          const botLayout = this.clueLayouts.get(`${cell.bottomClue.id}:1`);
          if (botLayout) {
            this.drawClueLayout(ctx, botLayout, left + BASE_CELL_PX / 2, top + halfH + halfH / 2);
          }
        }
      }
    }

    // Pass 2: Grid lines
    ctx.strokeStyle = p.gridLineColor;
    ctx.beginPath();
    ctx.lineWidth = 1.3;
    for (let x = 1; x < b.width; x++) {
      const px = x * BASE_CELL_PX;
      ctx.moveTo(px, 0);
      ctx.lineTo(px, boardH);
    }
    for (let y = 1; y < b.height; y++) {
      const py = y * BASE_CELL_PX;
      ctx.moveTo(0, py);
      ctx.lineTo(boardW, py);
    }
    ctx.stroke();

    ctx.lineWidth = 2.8;
    ctx.strokeRect(0, 0, boardW, boardH);

    // Pass 3: Cursor highlight frame
    if (this.cursorPoint) {
      const l = this.cursorPoint.x * BASE_CELL_PX + 1.5;
      const t = this.cursorPoint.y * BASE_CELL_PX + 1.5;
      ctx.strokeStyle = p.activeCursorBorder;
      ctx.lineWidth = 3.2;
      ctx.strokeRect(l, t, BASE_CELL_PX - 3, BASE_CELL_PX - 3);
    }

    // Pass 4: Vector directional arrows over grid lines with semi-transparent halo
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let y = 0; y < b.height; y++) {
      for (let x = 0; x < b.width; x++) {
        const cell = b.cellAt(x, y);
        if (!cell) continue;
        if (cell.type === 'clue_single') {
          this.drawScanwordArrow(
            ctx,
            cell.clue,
            x * BASE_CELL_PX,
            y * BASE_CELL_PX,
            false,
            this.activeClue?.id === cell.clue.id ? p.activeArrowColor : p.arrowColor,
          );
        } else if (cell.type === 'clue_split') {
          this.drawScanwordArrow(
            ctx,
            cell.topClue,
            x * BASE_CELL_PX,
            y * BASE_CELL_PX,
            true,
            this.activeClue?.id === cell.topClue.id ? p.activeArrowColor : p.arrowColor,
          );
          this.drawScanwordArrow(
            ctx,
            cell.bottomClue,
            x * BASE_CELL_PX,
            y * BASE_CELL_PX,
            true,
            this.activeClue?.id === cell.bottomClue.id ? p.activeArrowColor : p.arrowColor,
          );
        }
      }
    }

    ctx.restore();
  }

  private drawClueLayout(
    ctx: CanvasRenderingContext2D,
    layout: CachedClueLayout,
    centerX: number,
    centerY: number,
  ): void {
    ctx.fillStyle = this.palette.clueTextColor;
    ctx.font = `500 ${layout.fontSize}px ${FONT_FAMILY}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const startY = centerY - layout.totalHeight / 2 + layout.lineHeight / 2;
    for (let i = 0; i < layout.lines.length; i++) {
      ctx.fillText(layout.lines[i], centerX, startY + i * layout.lineHeight);
    }
  }

  private drawScanwordArrow(
    ctx: CanvasRenderingContext2D,
    clue: ClueEntry,
    cellLeft: number,
    cellTop: number,
    isSplit: boolean,
    color: string,
  ): void {
    const head = BASE_CELL_PX * 0.12;
    const stem = BASE_CELL_PX * 0.14;
    const ySide = !isSplit
      ? cellTop + BASE_CELL_PX * 0.5
      : clue.slotIndex === 0
        ? cellTop + BASE_CELL_PX * 0.25
        : cellTop + BASE_CELL_PX * 0.75;

    const buildPath = () => {
      ctx.beginPath();
      switch (clue.arrow) {
        case 'RIGHT': {
          const edgeX = cellLeft + BASE_CELL_PX;
          const tipX = edgeX + stem;
          ctx.moveTo(edgeX - 2, ySide);
          ctx.lineTo(tipX, ySide);
          this.addHeadRight(ctx, tipX, ySide, head);
          break;
        }
        case 'DOWN': {
          const cx = cellLeft + BASE_CELL_PX * 0.5;
          const edgeY = cellTop + BASE_CELL_PX;
          const tipY = edgeY + stem;
          ctx.moveTo(cx, edgeY - 2);
          ctx.lineTo(cx, tipY);
          this.addHeadDown(ctx, cx, tipY, head);
          break;
        }
        case 'RIGHT_DOWN': {
          const edgeX = cellLeft + BASE_CELL_PX;
          const elbowX = edgeX + stem * 0.85;
          const startY = isSplit
            ? clue.slotIndex === 0
              ? cellTop + BASE_CELL_PX * 0.22
              : cellTop + BASE_CELL_PX * 0.58
            : cellTop + BASE_CELL_PX * 0.26;
          const tipY = startY + stem * 1.15;
          ctx.moveTo(edgeX - 2, startY);
          ctx.lineTo(elbowX, startY);
          ctx.lineTo(elbowX, tipY);
          this.addHeadDown(ctx, elbowX, tipY, head);
          break;
        }
        case 'DOWN_RIGHT': {
          const startX = cellLeft + BASE_CELL_PX * 0.22;
          const edgeY = cellTop + BASE_CELL_PX;
          const elbowY = edgeY + stem * 0.85;
          const tipX = startX + stem * 1.15;
          ctx.moveTo(startX, edgeY - 2);
          ctx.lineTo(startX, elbowY);
          ctx.lineTo(tipX, elbowY);
          this.addHeadRight(ctx, tipX, elbowY, head);
          break;
        }
        case 'UP_RIGHT': {
          const startX = cellLeft + BASE_CELL_PX * 0.22;
          const edgeY = cellTop;
          const elbowY = edgeY - stem * 0.85;
          const tipX = startX + stem * 1.15;
          ctx.moveTo(startX, edgeY + 2);
          ctx.lineTo(startX, elbowY);
          ctx.lineTo(tipX, elbowY);
          this.addHeadRight(ctx, tipX, elbowY, head);
          break;
        }
        case 'LEFT_DOWN': {
          const edgeX = cellLeft;
          const elbowX = edgeX - stem * 0.85;
          const startY = isSplit
            ? clue.slotIndex === 0
              ? cellTop + BASE_CELL_PX * 0.22
              : cellTop + BASE_CELL_PX * 0.58
            : cellTop + BASE_CELL_PX * 0.24;
          const tipY = startY + stem * 1.15;
          ctx.moveTo(edgeX + 2, startY);
          ctx.lineTo(elbowX, startY);
          ctx.lineTo(elbowX, tipY);
          this.addHeadDown(ctx, elbowX, tipY, head);
          break;
        }
      }
    };

    buildPath();
    ctx.strokeStyle = this.palette.arrowHaloColor;
    ctx.lineWidth = 4.8;
    ctx.stroke();

    buildPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.5;
    ctx.stroke();
  }

  private addHeadRight(ctx: CanvasRenderingContext2D, tipX: number, tipY: number, head: number): void {
    ctx.moveTo(tipX - head, tipY - head * 0.75);
    ctx.lineTo(tipX, tipY);
    ctx.lineTo(tipX - head, tipY + head * 0.75);
  }

  private addHeadDown(ctx: CanvasRenderingContext2D, tipX: number, tipY: number, head: number): void {
    ctx.moveTo(tipX - head * 0.75, tipY - head);
    ctx.lineTo(tipX, tipY);
    ctx.lineTo(tipX + head * 0.75, tipY - head);
  }

  private fillRoundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
  ): void {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
    ctx.fill();
  }
}
