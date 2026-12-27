import type { UserStatistics } from '../../data/repository';
import { formatDuration } from '../format';

export interface StatsViewCallbacks {
  onBack: () => void;
  onExportBackup: () => void;
  onImportFile: () => void;
}

export class StatsView {
  readonly element: HTMLDivElement;
  private readonly callbacks: StatsViewCallbacks;
  private readonly contentEl: HTMLDivElement;

  constructor(callbacks: StatsViewCallbacks) {
    this.callbacks = callbacks;
    this.element = document.createElement('div');
    this.element.className = 'screen screen-stats';

    const header = document.createElement('header');
    header.className = 'top-bar';
    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'icon-btn';
    backBtn.textContent = '←';
    backBtn.setAttribute('aria-label', 'Назад');
    backBtn.addEventListener('click', () => this.callbacks.onBack());
    const title = document.createElement('h1');
    title.className = 'sub-title';
    title.textContent = 'Статистика';
    header.append(backBtn, title);

    const scroll = document.createElement('main');
    scroll.className = 'screen-scroll';
    this.contentEl = document.createElement('div');
    this.contentEl.className = 'narrow-container';
    scroll.appendChild(this.contentEl);

    this.element.append(header, scroll);
  }

  update(stats: UserStatistics): void {
    this.contentEl.innerHTML = '';

    // 4 Stat tiles
    const tilesGrid = document.createElement('div');
    tilesGrid.className = 'stat-tiles';
    const tiles: Array<[string, string]> = [
      ['Решено', String(stats.totalSolved)],
      ['Без подсказок', String(stats.solvedWithoutHints)],
      ['В процессе', String(stats.totalInProgress)],
      ['Серия дней', String(stats.currentStreakDays)],
    ];
    for (const [label, value] of tiles) {
      const tile = document.createElement('div');
      tile.className = 'stat-tile';
      const valEl = document.createElement('div');
      valEl.className = 'stat-value';
      valEl.textContent = value;
      const lblEl = document.createElement('div');
      lblEl.className = 'stat-label';
      lblEl.textContent = label;
      tile.append(valEl, lblEl);
      tilesGrid.appendChild(tile);
    }
    this.contentEl.appendChild(tilesGrid);

    // Time card
    const timeCard = document.createElement('section');
    timeCard.className = 'section-card';
    const timeTitle = document.createElement('h2');
    timeTitle.className = 'section-title';
    timeTitle.textContent = 'Затраченное время';
    const totalEl = document.createElement('p');
    totalEl.className = 'body-text';
    totalEl.textContent = `Всего в игре: ${formatDuration(stats.totalElapsedSeconds)}`;
    timeCard.append(timeTitle, totalEl);

    if (stats.avgSecondsBySize.size > 0) {
      const hr = document.createElement('hr');
      hr.className = 'divider';
      const avgLabel = document.createElement('div');
      avgLabel.className = 'sub-label';
      avgLabel.textContent = 'Среднее время решения по размерам:';
      timeCard.append(hr, avgLabel);

      const sorted = Array.from(stats.avgSecondsBySize.entries()).sort((a, b) =>
        a[0].localeCompare(b[0]),
      );
      for (const [sizeLabel, avgSec] of sorted) {
        const row = document.createElement('div');
        row.className = 'kv-row';
        const k = document.createElement('span');
        k.textContent = `Сетка ${sizeLabel}`;
        const v = document.createElement('strong');
        v.className = 'accent-text';
        v.textContent = formatDuration(avgSec);
        row.append(k, v);
        timeCard.appendChild(row);
      }
    }
    this.contentEl.appendChild(timeCard);

    // Backup transfer card
    const backupCard = document.createElement('section');
    backupCard.className = 'section-card';
    const backupTitle = document.createElement('h2');
    backupTitle.className = 'section-title';
    backupTitle.textContent = 'Перенос прогресса между устройствами';
    const backupDesc = document.createElement('p');
    backupDesc.className = 'muted-text';
    backupDesc.textContent =
      'Все данные хранятся локально без облака. Экспортируйте резервную копию (scanwords_backup.json), чтобы перенести прогресс и свои сканворды на другое устройство.';

    const btnRow = document.createElement('div');
    btnRow.className = 'btn-row wrap';
    const expBtn = document.createElement('button');
    expBtn.type = 'button';
    expBtn.className = 'pill-btn filled';
    expBtn.textContent = 'Экспорт бэкапа';
    expBtn.addEventListener('click', () => this.callbacks.onExportBackup());

    const impBtn = document.createElement('button');
    impBtn.type = 'button';
    impBtn.className = 'pill-btn';
    impBtn.textContent = 'Восстановить / Импорт';
    impBtn.addEventListener('click', () => this.callbacks.onImportFile());

    btnRow.append(expBtn, impBtn);
    backupCard.append(backupTitle, backupDesc, btnRow);
    this.contentEl.appendChild(backupCard);
  }
}
