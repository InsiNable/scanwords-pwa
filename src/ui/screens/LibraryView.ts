import { DIFFICULTY_META, type ScanwordPack, type ScanwordPuzzle } from '../../core/models';
import type { PuzzleProgressRecord } from '../../data/db';
import { formatDuration } from '../format';

export interface LibraryViewCallbacks {
  onOpenPuzzle: (puzzle: ScanwordPuzzle) => void;
  onDeleteCustomPuzzle: (puzzle: ScanwordPuzzle) => void;
  onOpenGenerator: () => void;
  onImportFile: () => void;
  onOpenStats: () => void;
  onOpenSettings: () => void;
}

export class LibraryView {
  readonly element: HTMLDivElement;
  private readonly callbacks: LibraryViewCallbacks;

  private starterPacks: ScanwordPack[] = [];
  private customPuzzles: ScanwordPuzzle[] = [];
  private progressMap = new Map<string, PuzzleProgressRecord>();
  private selectedTab: 0 | 1 = 0;
  private selectedPackIdx = 0;
  private snackbarMessage: string | null = null;

  private readonly tabsEl: HTMLDivElement;
  private readonly snackbarEl: HTMLDivElement;
  private readonly snackbarTextEl: HTMLSpanElement;
  private readonly bodyEl: HTMLDivElement;

  constructor(callbacks: LibraryViewCallbacks) {
    this.callbacks = callbacks;
    this.element = document.createElement('div');
    this.element.className = 'screen screen-library';

    // Header
    const header = document.createElement('header');
    header.className = 'top-bar library-header';

    const title = document.createElement('h1');
    title.className = 'app-title';
    title.textContent = '⊞ Сканворды';

    const actions = document.createElement('div');
    actions.className = 'header-actions';

    const importBtn = document.createElement('button');
    importBtn.type = 'button';
    importBtn.className = 'pill-btn compact';
    importBtn.textContent = 'Импорт';
    importBtn.addEventListener('click', () => this.callbacks.onImportFile());

    const statsBtn = document.createElement('button');
    statsBtn.type = 'button';
    statsBtn.className = 'pill-btn compact';
    statsBtn.textContent = 'Статистика';
    statsBtn.addEventListener('click', () => this.callbacks.onOpenStats());

    const settingsBtn = document.createElement('button');
    settingsBtn.type = 'button';
    settingsBtn.className = 'pill-btn compact icon-pill';
    settingsBtn.textContent = '⚙';
    settingsBtn.title = 'Настройки';
    settingsBtn.setAttribute('aria-label', 'Настройки');
    settingsBtn.addEventListener('click', () => this.callbacks.onOpenSettings());

    actions.append(importBtn, statsBtn, settingsBtn);
    header.append(title, actions);

    // Tabs
    this.tabsEl = document.createElement('div');
    this.tabsEl.className = 'tabs-bar';

    // Snackbar
    this.snackbarEl = document.createElement('div');
    this.snackbarEl.className = 'snackbar';
    this.snackbarEl.hidden = true;
    this.snackbarTextEl = document.createElement('span');
    this.snackbarTextEl.className = 'snackbar-text';
    const dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.className = 'snackbar-dismiss';
    dismissBtn.textContent = 'Ок';
    dismissBtn.addEventListener('click', () => this.setSnackbar(null));
    this.snackbarEl.append(this.snackbarTextEl, dismissBtn);

    // Scrollable Body
    const scroll = document.createElement('main');
    scroll.className = 'screen-scroll library-scroll';
    this.bodyEl = document.createElement('div');
    this.bodyEl.className = 'library-body';
    scroll.appendChild(this.bodyEl);

    // FAB
    const fab = document.createElement('button');
    fab.type = 'button';
    fab.className = 'fab-btn';
    fab.textContent = '✦ Создать сканворд';
    fab.addEventListener('click', () => this.callbacks.onOpenGenerator());

    this.element.append(header, this.tabsEl, this.snackbarEl, scroll, fab);
    this.render();
  }

  updateData(
    packs: ScanwordPack[],
    custom: ScanwordPuzzle[],
    progress: Map<string, PuzzleProgressRecord>,
  ): void {
    this.starterPacks = packs;
    this.customPuzzles = custom;
    this.progressMap = progress;
    this.render();
  }

  setSnackbar(message: string | null): void {
    this.snackbarMessage = message;
    this.snackbarEl.hidden = !message;
    if (message) this.snackbarTextEl.textContent = message;
  }

  private render(): void {
    this.renderTabs();
    this.renderBody();
    this.setSnackbar(this.snackbarMessage);
  }

  private renderTabs(): void {
    this.tabsEl.innerHTML = '';
    const starterCount = this.starterPacks.reduce((acc, p) => acc + p.puzzles.length, 0);

    const makeTab = (label: string, idx: 0 | 1) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `tab-btn${this.selectedTab === idx ? ' active' : ''}`;
      btn.textContent = label;
      btn.addEventListener('click', () => {
        this.selectedTab = idx;
        this.render();
      });
      return btn;
    };

    this.tabsEl.append(
      makeTab(`Сборники (${starterCount})`, 0),
      makeTab(`Мои сканворды (${this.customPuzzles.length})`, 1),
    );
  }

  private renderBody(): void {
    this.bodyEl.innerHTML = '';

    if (this.selectedTab === 0) {
      if (this.starterPacks.length === 0) {
        const loading = document.createElement('div');
        loading.className = 'empty-state';
        loading.textContent = 'Загрузка сборников...';
        this.bodyEl.appendChild(loading);
        return;
      }

      const safeIdx = Math.max(0, Math.min(this.selectedPackIdx, this.starterPacks.length - 1));
      const activePack = this.starterPacks[safeIdx];

      const chips = document.createElement('div');
      chips.className = 'chips-row';
      this.starterPacks.forEach((pack, idx) => {
        const solved = pack.puzzles.filter((p) => this.progressMap.get(p.id)?.isSolved).length;
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = `chip-btn${idx === safeIdx ? ' selected' : ''}`;
        chip.textContent = `${pack.title} (${solved}/${pack.puzzles.length})`;
        chip.addEventListener('click', () => {
          this.selectedPackIdx = idx;
          this.renderBody();
        });
        chips.appendChild(chip);
      });
      this.bodyEl.appendChild(chips);

      const desc = document.createElement('p');
      desc.className = 'pack-desc';
      desc.textContent = activePack.description;
      this.bodyEl.appendChild(desc);

      this.bodyEl.appendChild(this.buildPuzzleGrid(activePack.puzzles, false));
    } else {
      if (this.customPuzzles.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'empty-state';
        const p = document.createElement('p');
        p.textContent = 'Здесь появятся ваши сгенерированные и импортированные сканворды';
        const row = document.createElement('div');
        row.className = 'empty-actions';

        const genBtn = document.createElement('button');
        genBtn.type = 'button';
        genBtn.className = 'pill-btn filled';
        genBtn.textContent = 'Сгенерировать';
        genBtn.addEventListener('click', () => this.callbacks.onOpenGenerator());

        const impBtn = document.createElement('button');
        impBtn.type = 'button';
        impBtn.className = 'pill-btn';
        impBtn.textContent = 'Импорт .scw.json';
        impBtn.addEventListener('click', () => this.callbacks.onImportFile());

        row.append(genBtn, impBtn);
        empty.append(p, row);
        this.bodyEl.appendChild(empty);
      } else {
        this.bodyEl.appendChild(this.buildPuzzleGrid(this.customPuzzles, true));
      }
    }
  }

  private buildPuzzleGrid(puzzles: ScanwordPuzzle[], allowDelete: boolean): HTMLDivElement {
    const grid = document.createElement('div');
    grid.className = 'puzzle-grid';

    for (const puzzle of puzzles) {
      const progress = this.progressMap.get(puzzle.id);
      const isSolved = progress?.isSolved === true;
      const pct = isSolved
        ? 100
        : progress && progress.totalLetterCount > 0
          ? Math.max(0, Math.min(100, Math.floor((progress.filledCount * 100) / progress.totalLetterCount)))
          : 0;

      const card = document.createElement('article');
      card.className = `puzzle-card${isSolved ? ' solved' : ''}`;
      card.tabIndex = 0;
      card.setAttribute('role', 'button');
      card.addEventListener('click', () => this.callbacks.onOpenPuzzle(puzzle));
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          this.callbacks.onOpenPuzzle(puzzle);
        }
      });

      const topRow = document.createElement('div');
      topRow.className = 'card-top-row';

      const title = document.createElement('span');
      title.className = 'card-title';
      title.textContent = puzzle.title;
      topRow.appendChild(title);

      if (isSolved) {
        const badge = document.createElement('span');
        badge.className = 'card-solved-mark';
        badge.textContent = '✓';
        topRow.appendChild(badge);
      }

      if (allowDelete) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'card-delete-btn';
        delBtn.textContent = '🗑';
        delBtn.title = 'Удалить сканворд';
        delBtn.setAttribute('aria-label', `Удалить ${puzzle.title}`);
        delBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.callbacks.onDeleteCustomPuzzle(puzzle);
        });
        topRow.appendChild(delBtn);
      }

      const meta = document.createElement('div');
      meta.className = 'card-meta';
      const kwMark = puzzle.keyword ? '  •  🔑' : '';
      meta.textContent = `${puzzle.width}×${puzzle.height}  •  ${puzzle.clues.length} слов  •  ${DIFFICULTY_META[puzzle.difficulty].labelRu}${kwMark}`;

      const bar = document.createElement('div');
      bar.className = 'progress-track';
      const fill = document.createElement('div');
      fill.className = 'progress-fill';
      fill.style.width = `${pct}%`;
      bar.appendChild(fill);

      const footer = document.createElement('div');
      footer.className = 'card-footer';
      const status = document.createElement('span');
      status.className = `card-status${isSolved ? ' solved' : ''}`;
      status.textContent = isSolved ? 'Решён' : pct > 0 ? `Прогресс: ${pct}%` : 'Новый';
      footer.appendChild(status);

      if (progress && progress.elapsedSeconds > 0) {
        const time = document.createElement('span');
        time.className = 'card-time';
        time.textContent = formatDuration(progress.elapsedSeconds);
        footer.appendChild(time);
      }

      card.append(topRow, meta, bar, footer);
      grid.appendChild(card);
    }

    return grid;
  }
}
