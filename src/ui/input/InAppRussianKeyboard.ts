import { suppressTouchGhostClick } from '../format';

const ROW_1 = ['Й', 'Ц', 'У', 'К', 'Е', 'Н', 'Г', 'Ш', 'Щ', 'З', 'Х', 'Ъ'];
const ROW_2 = ['Ф', 'Ы', 'В', 'А', 'П', 'Р', 'О', 'Л', 'Д', 'Ж', 'Э'];
const ROW_3_WITH_YO = ['Я', 'Ч', 'С', 'М', 'И', 'Т', 'Ь', 'Б', 'Ю', 'Ё'];
const ROW_3_NO_YO = ['Я', 'Ч', 'С', 'М', 'И', 'Т', 'Ь', 'Б', 'Ю'];

export interface InAppKeyboardCallbacks {
  onLetter: (letter: string) => void;
  onBackspace: () => void;
  onNextWord: () => void;
}

/**
 * Compact 3-row Russian in-app keyboard with zero-latency pointerdown response
 * (ideal on iPhone/iPad Safari without viewport jump or layout switching).
 */
export class InAppRussianKeyboard {
  readonly element: HTMLDivElement;
  private readonly callbacks: InAppKeyboardCallbacks;
  private showYoKey = false;
  private repeatTimer: ReturnType<typeof setTimeout> | null = null;
  private repeatInterval: ReturnType<typeof setInterval> | null = null;

  constructor(callbacks: InAppKeyboardCallbacks) {
    this.callbacks = callbacks;
    this.element = document.createElement('div');
    this.element.className = 'inapp-keyboard';
    this.rebuild();
  }

  configure(showYoKey: boolean): void {
    if (this.showYoKey === showYoKey && this.element.childElementCount > 0) return;
    this.showYoKey = showYoKey;
    this.rebuild();
  }

  setVisible(visible: boolean): void {
    this.element.hidden = !visible;
    if (!visible) this.stopBackspaceRepeat();
  }

  private stopBackspaceRepeat(): void {
    if (this.repeatTimer !== null) {
      clearTimeout(this.repeatTimer);
      this.repeatTimer = null;
    }
    if (this.repeatInterval !== null) {
      clearInterval(this.repeatInterval);
      this.repeatInterval = null;
    }
  }

  private rebuild(): void {
    this.element.innerHTML = '';

    const row1 = this.buildRow(ROW_1, 'kb-row');
    const row2 = this.buildRow(ROW_2, 'kb-row kb-row-mid');

    const row3 = document.createElement('div');
    row3.className = 'kb-row';

    row3.appendChild(
      this.buildActionKey('→', 'Следующее слово', 'kb-key kb-action kb-next', () => {
        this.callbacks.onNextWord();
      }),
    );

    const letters3 = this.showYoKey ? ROW_3_WITH_YO : ROW_3_NO_YO;
    for (const l of letters3) {
      row3.appendChild(this.buildLetterKey(l));
    }

    const bksp = this.buildActionKey('⌫', 'Удалить букву', 'kb-key kb-action kb-bksp', () => {
      this.callbacks.onBackspace();
    }, true);
    row3.appendChild(bksp);

    this.element.append(row1, row2, row3);
  }

  private buildRow(keys: string[], className: string): HTMLDivElement {
    const row = document.createElement('div');
    row.className = className;
    for (const k of keys) {
      row.appendChild(this.buildLetterKey(k));
    }
    return row;
  }

  private buildLetterKey(letter: string): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'kb-key';
    btn.textContent = letter;
    btn.setAttribute('aria-label', letter);
    let lastPointerDownMs = -1000;
    btn.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      lastPointerDownMs = performance.now();
      btn.classList.add('pressed');
      this.callbacks.onLetter(letter);
    });
    suppressTouchGhostClick(btn);
    btn.addEventListener('click', () => {
      if (performance.now() - lastPointerDownMs < 600) {
        lastPointerDownMs = -1000;
        return;
      }
      this.callbacks.onLetter(letter);
    });
    const release = () => btn.classList.remove('pressed');
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('pointerleave', release);
    return btn;
  }

  private buildActionKey(
    label: string,
    ariaLabel: string,
    className: string,
    action: () => void,
    repeatable = false,
  ): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.textContent = label;
    btn.setAttribute('aria-label', ariaLabel);

    let lastPointerDownMs = -1000;
    btn.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      lastPointerDownMs = performance.now();
      btn.classList.add('pressed');
      action();
      if (repeatable) {
        this.stopBackspaceRepeat();
        this.repeatTimer = setTimeout(() => {
          this.repeatInterval = setInterval(action, 75);
        }, 380);
      }
    });
    suppressTouchGhostClick(btn);
    btn.addEventListener('click', () => {
      if (performance.now() - lastPointerDownMs < 600) {
        lastPointerDownMs = -1000;
        return;
      }
      action();
    });
    const release = () => {
      btn.classList.remove('pressed');
      if (repeatable) this.stopBackspaceRepeat();
    };
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('pointerleave', release);
    return btn;
  }
}
