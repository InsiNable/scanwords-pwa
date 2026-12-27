import {
  type AppSettings,
  type AppThemeMode,
  INPUT_MODE_LIST,
  INPUT_MODE_META,
  type InputMode,
  LAZY_KB_MODE_LIST,
  LAZY_KB_MODE_META,
  type LazyKeyboardMode,
  THEME_MODE_LABELS,
  THEME_MODE_LIST,
} from '../../data/settingsStore';

export interface SettingsViewCallbacks {
  onBack: () => void;
  onSelectTheme: (mode: AppThemeMode) => void;
  onSelectInputMode: (mode: InputMode) => void;
  onSelectLazyKeyboardMode: (mode: LazyKeyboardMode) => void;
  onUpdateSetting: (patch: Partial<AppSettings>) => void;
  onImportFile: () => void;
  onExportBackup: () => void;
}

export class SettingsView {
  readonly element: HTMLDivElement;
  private readonly callbacks: SettingsViewCallbacks;
  private readonly contentEl: HTMLDivElement;
  private lexiconWordsCount = 7141;

  constructor(callbacks: SettingsViewCallbacks) {
    this.callbacks = callbacks;
    this.element = document.createElement('div');
    this.element.className = 'screen screen-settings';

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
    title.textContent = 'Настройки';
    header.append(backBtn, title);

    const scroll = document.createElement('main');
    scroll.className = 'screen-scroll';
    this.contentEl = document.createElement('div');
    this.contentEl.className = 'narrow-container';
    scroll.appendChild(this.contentEl);

    this.element.append(header, scroll);
  }

  update(settings: AppSettings, wordsCount?: number): void {
    if (wordsCount != null) this.lexiconWordsCount = wordsCount;
    this.contentEl.innerHTML = '';

    // Theme card
    const themeCard = this.createCard('Тема оформления');
    const themeRow = document.createElement('div');
    themeRow.className = 'chips-row wrap';
    for (const mode of THEME_MODE_LIST) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `chip-btn${settings.themeMode === mode ? ' selected' : ''}`;
      chip.textContent = THEME_MODE_LABELS[mode];
      chip.addEventListener('click', () => this.callbacks.onSelectTheme(mode));
      themeRow.appendChild(chip);
    }
    themeCard.appendChild(themeRow);
    this.contentEl.appendChild(themeCard);

    // Input mode card
    const inputCard = this.createCard('Ввод букв и голосовой ввод');
    for (const mode of INPUT_MODE_LIST) {
      const selected = settings.inputMode === mode;
      const item = document.createElement('button');
      item.type = 'button';
      item.className = `radio-card${selected ? ' selected' : ''}`;
      item.addEventListener('click', () => this.callbacks.onSelectInputMode(mode));

      const dot = document.createElement('span');
      dot.className = `radio-dot${selected ? ' checked' : ''}`;
      const col = document.createElement('span');
      col.className = 'radio-text';
      const title = document.createElement('strong');
      title.textContent = INPUT_MODE_META[mode].labelRu;
      const sub = document.createElement('span');
      sub.textContent = INPUT_MODE_META[mode].subtitleRu;
      col.append(title, sub);
      item.append(dot, col);
      inputCard.appendChild(item);
    }
    inputCard.appendChild(
      this.createSwitchRow(
        'Защищать пересечения при голосовом вводе',
        'Не перезаписывать конфликтные буквы перпендикулярных слов при диктовке слова целиком',
        settings.protectCrossingOnVoice,
        (v) => this.callbacks.onUpdateSetting({ protectCrossingOnVoice: v }),
      ),
    );
    this.contentEl.appendChild(inputCard);

    // Lazy letter-pool keyboard card (detachable / optional)
    const lazyCard = this.createCard('Клавиатура по буквам (для ленивых)');
    for (const mode of LAZY_KB_MODE_LIST) {
      const selected = settings.lazyKeyboardMode === mode;
      const item = document.createElement('button');
      item.type = 'button';
      item.className = `radio-card${selected ? ' selected' : ''}`;
      item.addEventListener('click', () => this.callbacks.onSelectLazyKeyboardMode(mode));

      const dot = document.createElement('span');
      dot.className = `radio-dot${selected ? ' checked' : ''}`;
      const col = document.createElement('span');
      col.className = 'radio-text';
      const title = document.createElement('strong');
      title.textContent = LAZY_KB_MODE_META[mode].labelRu;
      const sub = document.createElement('span');
      sub.textContent = LAZY_KB_MODE_META[mode].subtitleRu;
      col.append(title, sub);
      item.append(dot, col);
      lazyCard.appendChild(item);
    }
    this.contentEl.appendChild(lazyCard);

    // Gameplay rules card
    const rulesCard = this.createCard('Правила и комфорт');
    const switches: Array<[string, string, boolean, (v: boolean) => void]> = [
      [
        'Строгий режим буквы «Ё»',
        'Если выключено (как в газетах), «Е» и «Ё» считаются равнозначными',
        settings.strictYo,
        (v) => this.callbacks.onUpdateSetting({ strictYo: v }),
      ],
      [
        'Автоподсветка ошибок сразу при вводе',
        'Подсвечивать неверную букву красным сразу после нажатия',
        settings.autoCheckErrors,
        (v) => this.callbacks.onUpdateSetting({ autoCheckErrors: v }),
      ],
      [
        'Пропускать заполненные клетки при наборе',
        'Курсор автоматически перепрыгивает уже вписанные пересечения',
        settings.skipFilledCells,
        (v) => this.callbacks.onUpdateSetting({ skipFilledCells: v }),
      ],
      [
        'Показывать таймер',
        'Отображать время решения в верхней панели',
        settings.showTimer,
        (v) => this.callbacks.onUpdateSetting({ showTimer: v }),
      ],
      [
        'Разрешить подсказки',
        'Кнопки «Открыть букву» и «Открыть слово»',
        settings.enableHints,
        (v) => this.callbacks.onUpdateSetting({ enableHints: v }),
      ],
    ];
    switches.forEach(([title, subtitle, checked, onChange], idx) => {
      if (idx > 0) {
        const hr = document.createElement('hr');
        hr.className = 'divider';
        rulesCard.appendChild(hr);
      }
      rulesCard.appendChild(this.createSwitchRow(title, subtitle, checked, onChange));
    });
    this.contentEl.appendChild(rulesCard);

    // Files & backup card
    const filesCard = this.createCard('Файлы и резервные копии (оффлайн)');
    const btnRow = document.createElement('div');
    btnRow.className = 'btn-row wrap';
    const impBtn = document.createElement('button');
    impBtn.type = 'button';
    impBtn.className = 'pill-btn filled';
    impBtn.textContent = 'Импорт .scw.json / бэкапа';
    impBtn.addEventListener('click', () => this.callbacks.onImportFile());

    const expBtn = document.createElement('button');
    expBtn.type = 'button';
    expBtn.className = 'pill-btn';
    expBtn.textContent = 'Экспорт бэкапа';
    expBtn.addEventListener('click', () => this.callbacks.onExportBackup());
    btnRow.append(impBtn, expBtn);
    filesCard.appendChild(btnRow);
    this.contentEl.appendChild(filesCard);

    // Clean About card (no Wiktionary mention per backlog)
    const aboutCard = this.createCard('О приложении');
    const ver = document.createElement('div');
    ver.className = 'about-ver';
    const appVersion = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.4.3';
    ver.textContent = `Сканворды PWA v${appVersion}`;
    const desc = document.createElement('p');
    desc.className = 'muted-text pre-line';
    desc.textContent =
      `• База слов: ${this.lexiconWordsCount.toLocaleString('ru-RU')} проверенных слов и 70 стартовых сканвордов\n` +
      `• Исходный код: GNU GPL v3.0 or later`;
    aboutCard.append(ver, desc);
    this.contentEl.appendChild(aboutCard);
  }

  private createCard(titleText: string): HTMLElement {
    const card = document.createElement('section');
    card.className = 'section-card';
    const h2 = document.createElement('h2');
    h2.className = 'section-title';
    h2.textContent = titleText;
    card.appendChild(h2);
    return card;
  }

  private createSwitchRow(
    titleText: string,
    subtitleText: string,
    checked: boolean,
    onChange: (v: boolean) => void,
  ): HTMLLabelElement {
    const row = document.createElement('label');
    row.className = 'switch-row';
    const col = document.createElement('div');
    col.className = 'switch-text';
    const title = document.createElement('div');
    title.className = 'switch-title';
    title.textContent = titleText;
    const sub = document.createElement('div');
    sub.className = 'switch-sub';
    sub.textContent = subtitleText;
    col.append(title, sub);

    const input = document.createElement('input');
    input.type = 'checkbox';
    input.className = 'toggle-input';
    input.checked = checked;
    input.addEventListener('change', () => onChange(input.checked));

    row.append(col, input);
    return row;
  }
}
