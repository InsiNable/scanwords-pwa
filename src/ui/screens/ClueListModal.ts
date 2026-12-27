import type { GameUiState } from '../../core/gameController';
import {
  ARROW_META,
  type ClueEntry,
  getClueLetterCoords,
  RussianAlphabet,
} from '../../core/models';
import { bindBackdropDismiss, registerModalCleanup } from '../format';

/**
 * Searchable/filterable table of contents of all clues in the current puzzle
 * (especially handy on small phone screens and giant 20×26 grids).
 */
export function showClueListModal(
  state: GameUiState,
  onSelectClue: (clue: ClueEntry) => void,
): void {
  const board = state.board;
  if (!board) return;

  let onlyUnsolved = false;

  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  registerModalCleanup(backdrop, () => backdrop.remove());

  const dialog = document.createElement('div');
  dialog.className = 'modal-card modal-tall';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-label', 'Список всех вопросов');

  const header = document.createElement('div');
  header.className = 'modal-header';
  const title = document.createElement('h2');
  title.className = 'modal-title';
  title.textContent = `Список вопросов (${board.puzzle.clues.length})`;
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'icon-btn';
  closeBtn.textContent = '✕';
  closeBtn.setAttribute('aria-label', 'Закрыть');
  closeBtn.addEventListener('click', () => backdrop.remove());
  header.append(title, closeBtn);

  const filterRow = document.createElement('div');
  filterRow.className = 'chips-row';
  const listEl = document.createElement('div');
  listEl.className = 'clue-list';

  const isClueFilled = (clue: ClueEntry): boolean =>
    getClueLetterCoords(clue).every((pt) =>
      state.entries.has(RussianAlphabet.cellKey(pt.x, pt.y)),
    );

  const unsolvedCount = board.puzzle.clues.filter((c) => !isClueFilled(c)).length;

  const render = () => {
    filterRow.innerHTML = '';
    const allChip = document.createElement('button');
    allChip.type = 'button';
    allChip.className = `chip-btn${!onlyUnsolved ? ' selected' : ''}`;
    allChip.textContent = `Все (${board.puzzle.clues.length})`;
    allChip.addEventListener('click', () => {
      onlyUnsolved = false;
      render();
    });

    const unsolvedChip = document.createElement('button');
    unsolvedChip.type = 'button';
    unsolvedChip.className = `chip-btn${onlyUnsolved ? ' selected' : ''}`;
    unsolvedChip.textContent = `Нерешённые (${unsolvedCount})`;
    unsolvedChip.addEventListener('click', () => {
      onlyUnsolved = true;
      render();
    });
    filterRow.append(allChip, unsolvedChip);

    listEl.innerHTML = '';
    const items = onlyUnsolved
      ? board.puzzle.clues.filter((c) => !isClueFilled(c))
      : board.puzzle.clues;

    if (items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state compact';
      empty.textContent = 'Все слова уже заполнены!';
      listEl.appendChild(empty);
      return;
    }

    for (const clue of items) {
      const coords = getClueLetterCoords(clue);
      const filled = coords.every((pt) =>
        state.entries.has(RussianAlphabet.cellKey(pt.x, pt.y)),
      );
      const mask = coords
        .map((pt) => state.entries.get(RussianAlphabet.cellKey(pt.x, pt.y)) ?? '•')
        .join(' ');
      const active = clue.id === state.activeClueId;

      const row = document.createElement('button');
      row.type = 'button';
      row.className = `clue-list-item${active ? ' active' : ''}${filled ? ' filled' : ''}`;
      row.addEventListener('click', () => {
        onSelectClue(clue);
        backdrop.remove();
      });

      const top = document.createElement('div');
      top.className = 'clue-list-top';
      const arrowSpan = document.createElement('span');
      arrowSpan.className = 'clue-list-arrow';
      arrowSpan.textContent = `${ARROW_META[clue.arrow].symbol} ${clue.text}`;
      const lenSpan = document.createElement('span');
      lenSpan.className = 'clue-list-len';
      lenSpan.textContent = filled ? '✓' : `${clue.answer.length}`;
      top.append(arrowSpan, lenSpan);

      const bottom = document.createElement('div');
      bottom.className = 'clue-list-mask';
      bottom.textContent = `${mask}  •  ${ARROW_META[clue.arrow].labelRu}`;

      row.append(top, bottom);
      listEl.appendChild(row);
    }
  };

  render();

  bindBackdropDismiss(backdrop, () => backdrop.remove());

  dialog.append(header, filterRow, listEl);
  backdrop.appendChild(dialog);
  document.body.appendChild(backdrop);
}
