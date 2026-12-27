export type AppThemeMode = 'NEWSPAPER' | 'LIGHT' | 'DARK';

export const THEME_MODE_LIST: AppThemeMode[] = ['NEWSPAPER', 'LIGHT', 'DARK'];

export const THEME_MODE_LABELS: Record<AppThemeMode, string> = {
  NEWSPAPER: 'Газетная бумага',
  LIGHT: 'Светлая',
  DARK: 'Тёмная',
};

export type InputMode = 'IN_APP_RUSSIAN' | 'SYSTEM_IME';

export const INPUT_MODE_LIST: InputMode[] = ['IN_APP_RUSSIAN', 'SYSTEM_IME'];

export const INPUT_MODE_META: Record<InputMode, { labelRu: string; subtitleRu: string }> = {
  IN_APP_RUSSIAN: {
    labelRu: 'Встроенная русская клавиатура',
    subtitleRu: 'Мгновенный отклик без прыжков экрана Safari и переключения раскладки (рекомендуется для iOS)',
  },
  SYSTEM_IME: {
    labelRu: 'Системная клавиатура + голосовой ввод',
    subtitleRu: 'Клавиатура iOS/Android с микрофоном для диктовки целых слов',
  },
};

export type LazyKeyboardMode = 'OFF' | 'AROUND_CLICK' | 'AROUND_BOARD';

export const LAZY_KB_MODE_LIST: LazyKeyboardMode[] = ['OFF', 'AROUND_CLICK', 'AROUND_BOARD'];

export const LAZY_KB_MODE_META: Record<LazyKeyboardMode, { labelRu: string; subtitleRu: string }> = {
  OFF: {
    labelRu: 'Выключена',
    subtitleRu: 'Обычная клавиатура со всеми буквами алфавита',
  },
  AROUND_CLICK: {
    labelRu: 'Вокруг клика',
    subtitleRu: 'Всплывающий мини-набор букв текущего слова прямо рядом с выбранной клеткой',
  },
  AROUND_BOARD: {
    labelRu: 'Вокруг поля',
    subtitleRu: 'Компактная панель с буквами текущего слова сразу под вопросом',
  },
};

export interface AppSettings {
  themeMode: AppThemeMode;
  inputMode: InputMode;
  lazyKeyboardMode: LazyKeyboardMode;
  strictYo: boolean;
  autoCheckErrors: boolean;
  skipFilledCells: boolean;
  protectCrossingOnVoice: boolean;
  showTimer: boolean;
  enableHints: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  themeMode: 'NEWSPAPER',
  inputMode: 'IN_APP_RUSSIAN',
  lazyKeyboardMode: 'OFF',
  strictYo: false,
  autoCheckErrors: false,
  skipFilledCells: true,
  protectCrossingOnVoice: true,
  showTimer: true,
  enableHints: true,
};

const STORAGE_KEY = 'scanwords_pwa_settings_v1';

export class SettingsStore {
  private _current: AppSettings;
  private readonly listeners = new Set<(s: AppSettings) => void>();

  constructor() {
    this._current = this.readSettings();
  }

  get current(): AppSettings {
    return this._current;
  }

  subscribe(listener: (s: AppSettings) => void): () => void {
    this.listeners.add(listener);
    listener(this._current);
    return () => this.listeners.delete(listener);
  }

  update(patch: Partial<AppSettings>): void {
    this._current = { ...this._current, ...patch };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this._current));
    } catch {
      // Ignore quota/private-mode storage errors
    }
    for (const listener of this.listeners) {
      listener(this._current);
    }
  }

  private readSettings(): AppSettings {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...DEFAULT_SETTINGS };
      const parsed = JSON.parse(raw) as Partial<AppSettings>;
      return {
        themeMode:
          parsed.themeMode && parsed.themeMode in THEME_MODE_LABELS
            ? parsed.themeMode
            : DEFAULT_SETTINGS.themeMode,
        inputMode:
          parsed.inputMode && parsed.inputMode in INPUT_MODE_META
            ? parsed.inputMode
            : DEFAULT_SETTINGS.inputMode,
        lazyKeyboardMode:
          parsed.lazyKeyboardMode && parsed.lazyKeyboardMode in LAZY_KB_MODE_META
            ? parsed.lazyKeyboardMode
            : DEFAULT_SETTINGS.lazyKeyboardMode,
        strictYo: typeof parsed.strictYo === 'boolean' ? parsed.strictYo : DEFAULT_SETTINGS.strictYo,
        autoCheckErrors:
          typeof parsed.autoCheckErrors === 'boolean'
            ? parsed.autoCheckErrors
            : DEFAULT_SETTINGS.autoCheckErrors,
        skipFilledCells:
          typeof parsed.skipFilledCells === 'boolean'
            ? parsed.skipFilledCells
            : DEFAULT_SETTINGS.skipFilledCells,
        protectCrossingOnVoice:
          typeof parsed.protectCrossingOnVoice === 'boolean'
            ? parsed.protectCrossingOnVoice
            : DEFAULT_SETTINGS.protectCrossingOnVoice,
        showTimer:
          typeof parsed.showTimer === 'boolean' ? parsed.showTimer : DEFAULT_SETTINGS.showTimer,
        enableHints:
          typeof parsed.enableHints === 'boolean'
            ? parsed.enableHints
            : DEFAULT_SETTINGS.enableHints,
      };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }
}
