import type { GenerationConfig } from '../../core/generator';
import {
  DIFFICULTY_LIST,
  DIFFICULTY_META,
  type PuzzleDifficulty,
  type PuzzleSize,
  SIZE_LIST,
  SIZE_META,
} from '../../core/models';
import { bindBackdropDismiss, registerModalCleanup } from '../format';

export function showGeneratorModal(
  onGenerateRequest: (config: GenerationConfig) => Promise<void>,
): void {
  let selectedSize: PuzzleSize = 'CLASSIC';
  let selectedDifficulty: PuzzleDifficulty = 'MEDIUM';
  let allowSplitClues = true;
  let includeKeyword = true;
  let busy = false;

  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  registerModalCleanup(backdrop, () => backdrop.remove());

  const dialog = document.createElement('div');
  dialog.className = 'modal-card';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-label', 'Создать оффлайн-сканворд');

  const title = document.createElement('h2');
  title.className = 'modal-title';
  title.textContent = 'Создать оффлайн-сканворд';

  // Size chips
  const sizeLabel = document.createElement('div');
  sizeLabel.className = 'field-label';
  sizeLabel.textContent = 'Размер сетки';
  const sizeRow = document.createElement('div');
  sizeRow.className = 'chips-row wrap';

  const renderSizeChips = () => {
    sizeRow.innerHTML = '';
    for (const s of SIZE_LIST) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `chip-btn${s === selectedSize ? ' selected' : ''}`;
      chip.textContent = SIZE_META[s].labelRu;
      chip.addEventListener('click', () => {
        if (busy) return;
        selectedSize = s;
        renderSizeChips();
      });
      sizeRow.appendChild(chip);
    }
  };
  renderSizeChips();

  // Difficulty chips + hint
  const diffLabel = document.createElement('div');
  diffLabel.className = 'field-label';
  diffLabel.textContent = 'Сложность словаря';
  const diffRow = document.createElement('div');
  diffRow.className = 'chips-row wrap';
  const diffHint = document.createElement('div');
  diffHint.className = 'field-hint';

  const updateDiffHint = () => {
    diffHint.textContent =
      selectedDifficulty === 'EASY'
        ? 'Только базовые и общеизвестные слова'
        : selectedDifficulty === 'MEDIUM'
          ? 'Классический баланс средних и лёгких слов'
          : 'Микс для эрудитов: ~70% сложных + ~30% средних слов';
  };

  const renderDiffChips = () => {
    diffRow.innerHTML = '';
    for (const d of DIFFICULTY_LIST) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `chip-btn${d === selectedDifficulty ? ' selected' : ''}`;
      chip.textContent = DIFFICULTY_META[d].labelRu;
      chip.addEventListener('click', () => {
        if (busy) return;
        selectedDifficulty = d;
        renderDiffChips();
      });
      diffRow.appendChild(chip);
    }
    updateDiffHint();
  };
  renderDiffChips();

  // Switches
  const makeCheckRow = (label: string, initial: boolean, onChange: (v: boolean) => void) => {
    const row = document.createElement('label');
    row.className = 'switch-row compact';
    const text = document.createElement('span');
    text.textContent = label;
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.className = 'toggle-input';
    input.checked = initial;
    input.addEventListener('change', () => onChange(input.checked));
    row.append(text, input);
    return { row, input };
  };

  const splitRow = makeCheckRow(
    'Сдвоенные клетки (2 вопроса в 1 клетке)',
    allowSplitClues,
    (v) => (allowSplitClues = v),
  );
  const kwRow = makeCheckRow(
    'Ключевое слово (буквы со звёздочкой ★)',
    includeKeyword,
    (v) => (includeKeyword = v),
  );

  // Seed input
  const seedInput = document.createElement('input');
  seedInput.type = 'text';
  seedInput.inputMode = 'numeric';
  seedInput.className = 'text-input';
  seedInput.placeholder = 'Номер / Seed (необязательно)';

  // Progress row
  const progressRow = document.createElement('div');
  progressRow.className = 'gen-progress-row';
  progressRow.hidden = true;
  const spinner = document.createElement('span');
  spinner.className = 'spinner';
  const statusTv = document.createElement('span');
  statusTv.textContent = 'Подбираем пересечения и вопросы...';
  progressRow.append(spinner, statusTv);

  // Footer buttons
  const actions = document.createElement('div');
  actions.className = 'modal-actions';

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'pill-btn';
  cancelBtn.textContent = 'Отмена';

  const okBtn = document.createElement('button');
  okBtn.type = 'button';
  okBtn.className = 'pill-btn filled';
  okBtn.textContent = 'Сгенерировать';

  const close = () => {
    if (busy) return;
    backdrop.remove();
  };

  cancelBtn.addEventListener('click', close);
  bindBackdropDismiss(backdrop, close);

  okBtn.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    okBtn.disabled = true;
    cancelBtn.disabled = true;
    splitRow.input.disabled = true;
    kwRow.input.disabled = true;
    seedInput.disabled = true;
    progressRow.hidden = false;
    statusTv.textContent = 'Подбираем пересечения и вопросы...';

    const parsedSeed = Number.parseInt(seedInput.value.trim(), 10);
    const seed = Number.isFinite(parsedSeed)
      ? Math.abs(parsedSeed)
      : Date.now() & 0x7fffffff;

    try {
      await onGenerateRequest({
        size: selectedSize,
        difficulty: selectedDifficulty,
        allowSplitClues,
        includeKeyword,
        seed,
        timeBudgetMs: 2200,
      });
      backdrop.remove();
    } catch (err) {
      busy = false;
      okBtn.disabled = false;
      cancelBtn.disabled = false;
      splitRow.input.disabled = false;
      kwRow.input.disabled = false;
      seedInput.disabled = false;
      statusTv.textContent = `Ошибка: ${err instanceof Error ? err.message : String(err)}`;
    }
  });

  actions.append(cancelBtn, okBtn);
  dialog.append(
    title,
    sizeLabel,
    sizeRow,
    diffLabel,
    diffRow,
    diffHint,
    splitRow.row,
    kwRow.row,
    seedInput,
    progressRow,
    actions,
  );
  backdrop.appendChild(dialog);
  document.body.appendChild(backdrop);
}
