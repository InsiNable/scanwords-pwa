import { getShuffledKeywordSlots } from '../../core/keywordChallenge';
import { type KeywordSpec, RussianAlphabet } from '../../core/models';
import { registerModalCleanup, suppressTouchGhostClick } from '../format';

export interface KeywordAssemblyCallbacks {
  onSubmitAttempt: (assembledWord: string) => boolean;
  onUseHint: () => void;
  onDismiss: () => void;
}

/**
 * Interactive final anagram challenge shown once all words in the scanword grid
 * are solved: players assemble the puzzle's keyword from its shuffled collected letters.
 */
export function showKeywordAssemblyModal(params: {
  puzzleId: string;
  keyword: KeywordSpec;
  strictYo: boolean;
  enableHints: boolean;
  callbacks: KeywordAssemblyCallbacks;
}): HTMLDivElement {
  const { puzzleId, keyword, strictYo, enableHints, callbacks } = params;
  const cleanedWord = RussianAlphabet.cleanLettersOnly(keyword.word, true);
  const shuffledSlots = getShuffledKeywordSlots(puzzleId, keyword);
  const totalLen = shuffledSlots.length;

  // Each pool tile has a unique index (0..totalLen-1) and a Russian uppercase char
  const poolTiles = shuffledSlots.map((slot, tileIdx) => ({
    tileIdx,
    char: slot.expectedChar,
  }));

  // placed[slotIdx] = tileIdx | null
  const placed: Array<number | null> = new Array(totalLen).fill(null);
  const lockedSlots = new Set<number>();

  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';

  const card = document.createElement('div');
  card.className = 'modal-card kw-assemble-modal';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-label', 'Соберите ключевое слово');

  const header = document.createElement('div');
  header.className = 'modal-header';
  const title = document.createElement('h2');
  title.className = 'modal-title';
  title.textContent = '🔑 Соберите ключевое слово!';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'icon-btn';
  closeBtn.textContent = '✕';
  closeBtn.setAttribute('aria-label', 'Отложить');
  header.append(title, closeBtn);

  const subtitle = document.createElement('p');
  subtitle.className = 'muted-text';
  subtitle.textContent =
    'Сетка полностью разгадана! Расставьте найденные ключевые буквы в правильном порядке:';

  const slotsRow = document.createElement('div');
  slotsRow.className = 'kw-assemble-slots';

  const statusEl = document.createElement('div');
  statusEl.className = 'kw-assemble-status';
  statusEl.textContent = 'Нажимайте на буквы ниже или вводите их с клавиатуры';

  const poolRow = document.createElement('div');
  poolRow.className = 'kw-assemble-pool';

  const actions = document.createElement('div');
  actions.className = 'modal-actions kw-assemble-actions';

  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'pill-btn compact';
  clearBtn.textContent = 'Очистить';

  const hintBtn = document.createElement('button');
  hintBtn.type = 'button';
  hintBtn.className = 'pill-btn compact';
  hintBtn.textContent = '💡 Подсказка';
  hintBtn.hidden = !enableHints;

  const laterBtn = document.createElement('button');
  laterBtn.type = 'button';
  laterBtn.className = 'pill-btn compact';
  laterBtn.textContent = 'К сетке';

  actions.append(clearBtn, hintBtn, laterBtn);
  card.append(header, subtitle, slotsRow, statusEl, poolRow, actions);
  backdrop.appendChild(card);

  const cleanup = () => {
    window.removeEventListener('keydown', onKeyDown, true);
    backdrop.remove();
  };

  const closeAndDismiss = () => {
    cleanup();
    callbacks.onDismiss();
  };
  registerModalCleanup(backdrop, closeAndDismiss);

  const openedAt = performance.now();
  let hadPointerDownInModal = false;
  backdrop.addEventListener('pointerdown', () => {
    hadPointerDownInModal = true;
  });

  const guardCloseClick = (fn: () => void) => (e: MouseEvent) => {
    if (e.isTrusted && e.detail > 0 && !hadPointerDownInModal && performance.now() - openedAt < 500) {
      return;
    }
    fn();
  };

  closeBtn.addEventListener('click', guardCloseClick(closeAndDismiss));
  laterBtn.addEventListener('click', guardCloseClick(closeAndDismiss));

  const isTileUsed = (tileIdx: number) => placed.includes(tileIdx);

  const checkCompletion = () => {
    if (placed.some((t) => t === null)) return;
    const word = placed.map((t) => poolTiles[t!].char).join('');
    if (callbacks.onSubmitAttempt(word)) {
      cleanup();
      return;
    }
    statusEl.textContent = 'Не совсем то слово — попробуйте переставить буквы';
    statusEl.classList.add('error');
    slotsRow.classList.remove('shake');
    void slotsRow.offsetWidth;
    slotsRow.classList.add('shake');
  };

  const placeTile = (tileIdx: number) => {
    if (isTileUsed(tileIdx)) return;
    const emptyIdx = placed.findIndex((t) => t === null);
    if (emptyIdx < 0) return;
    placed[emptyIdx] = tileIdx;
    statusEl.classList.remove('error');
    statusEl.textContent =
      placed.every((t) => t !== null)
        ? 'Проверяем слово...'
        : 'Нажимайте на буквы ниже или вводите их с клавиатуры';
    render();
    checkCompletion();
  };

  const removeSlot = (slotIdx: number) => {
    if (lockedSlots.has(slotIdx) || placed[slotIdx] === null) return;
    placed[slotIdx] = null;
    statusEl.classList.remove('error');
    statusEl.textContent = 'Нажимайте на буквы ниже или вводите их с клавиатуры';
    render();
  };

  const removeLastUnlocked = () => {
    for (let i = totalLen - 1; i >= 0; i--) {
      if (!lockedSlots.has(i) && placed[i] !== null) {
        removeSlot(i);
        return;
      }
    }
  };

  clearBtn.addEventListener('click', () => {
    for (let i = 0; i < totalLen; i++) {
      if (!lockedSlots.has(i)) placed[i] = null;
    }
    statusEl.classList.remove('error');
    statusEl.textContent = 'Нажимайте на буквы ниже или вводите их с клавиатуры';
    render();
  });

  hintBtn.addEventListener('click', () => {
    // Find first slot that doesn't already have the right expected char
    let targetSlot = -1;
    for (let i = 0; i < totalLen; i++) {
      const t = placed[i];
      const expected = cleanedWord[i];
      if (t === null || !RussianAlphabet.charsEqual(poolTiles[t].char, expected, strictYo)) {
        targetSlot = i;
        break;
      }
    }
    if (targetSlot < 0) return;

    const neededChar = cleanedWord[targetSlot];
    // Find an unused tile matching neededChar; if all matching tiles are placed in wrong slots, free one
    let matchTile = poolTiles.find(
      (pt) => !isTileUsed(pt.tileIdx) && RussianAlphabet.charsEqual(pt.char, neededChar, strictYo),
    );
    if (!matchTile) {
      for (let i = 0; i < totalLen; i++) {
        if (lockedSlots.has(i)) continue;
        const t = placed[i];
        if (t !== null && RussianAlphabet.charsEqual(poolTiles[t].char, neededChar, strictYo)) {
          placed[i] = null;
          matchTile = poolTiles[t];
          break;
        }
      }
    }
    if (!matchTile) return;

    placed[targetSlot] = matchTile.tileIdx;
    lockedSlots.add(targetSlot);
    callbacks.onUseHint();
    statusEl.classList.remove('error');
    render();
    checkCompletion();
  });

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      closeAndDismiss();
      return;
    }
    if (e.key === 'Backspace') {
      e.preventDefault();
      removeLastUnlocked();
      return;
    }
    if (e.key.length === 1 && RussianAlphabet.isRussianLetter(e.key)) {
      e.preventDefault();
      const ch = e.key.toUpperCase();
      const match = poolTiles.find(
        (pt) => !isTileUsed(pt.tileIdx) && RussianAlphabet.charsEqual(pt.char, ch, strictYo),
      );
      if (match) placeTile(match.tileIdx);
    }
  };

  window.addEventListener('keydown', onKeyDown, true);

  const render = () => {
    slotsRow.innerHTML = '';
    for (let i = 0; i < totalLen; i++) {
      const tileIdx = placed[i];
      const locked = lockedSlots.has(i);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `kw-slot-btn${tileIdx !== null ? ' filled' : ''}${locked ? ' locked' : ''}`;
      btn.textContent = tileIdx !== null ? poolTiles[tileIdx].char : '';
      btn.setAttribute('aria-label', `Позиция ${i + 1}`);
      btn.disabled = tileIdx === null || locked;
      btn.addEventListener('click', () => removeSlot(i));
      slotsRow.appendChild(btn);
    }

    poolRow.innerHTML = '';
    for (const tile of poolTiles) {
      const used = isTileUsed(tile.tileIdx);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `kw-pool-tile${used ? ' used' : ''}`;
      btn.textContent = tile.char;
      btn.disabled = used;
      btn.setAttribute('aria-label', `Буква ${tile.char}`);
      let lastPointerDownMs = -1000;
      btn.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault();
        lastPointerDownMs = performance.now();
        if (!used) placeTile(tile.tileIdx);
      });
      suppressTouchGhostClick(btn);
      btn.addEventListener('click', () => {
        if (performance.now() - lastPointerDownMs < 600) {
          lastPointerDownMs = -1000;
          return;
        }
        if (!used) placeTile(tile.tileIdx);
      });
      poolRow.appendChild(btn);
    }
  };

  render();
  document.body.appendChild(backdrop);
  return backdrop;
}
