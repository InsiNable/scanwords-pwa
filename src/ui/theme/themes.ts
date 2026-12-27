import type { AppThemeMode } from '../../data/settingsStore';

export interface ThemePalette {
  mode: AppThemeMode;
  isDark: boolean;
  background: string;
  surface: string;
  surfaceVariant: string;
  primary: string;
  onPrimary: string;
  primaryContainer: string;
  onPrimaryContainer: string;
  secondary: string;
  secondaryContainer: string;
  onSecondaryContainer: string;
  onSurface: string;
  onSurfaceVariant: string;
  outline: string;
  divider: string;
  // Scanword board colors
  boardCanvasBackground: string;
  letterCellBackground: string;
  clueCellBackground: string;
  activeClueCellBackground: string;
  blockCellBackground: string;
  activeWordHighlight: string;
  activeCursorHighlight: string;
  activeCursorBorder: string;
  hoverHighlight: string;
  errorCellBackground: string;
  errorLetterInk: string;
  gridLineColor: string;
  clueSplitDividerColor: string;
  clueTextColor: string;
  arrowColor: string;
  activeArrowColor: string;
  arrowHaloColor: string;
  userLetterColor: string;
  revealedLetterColor: string;
  keywordBadgeBg: string;
  keywordBadgeText: string;
  keywordCellTint: string;
}

export const PALETTES: Record<AppThemeMode, ThemePalette> = {
  NEWSPAPER: {
    mode: 'NEWSPAPER',
    isDark: false,
    background: '#F5EFE0',
    surface: '#FAF5E8',
    surfaceVariant: '#E8DFCB',
    primary: '#2B5B84',
    onPrimary: '#FFFFFF',
    primaryContainer: '#D5E4F2',
    onPrimaryContainer: '#102A40',
    secondary: '#8C5A2B',
    secondaryContainer: '#EDDDC2',
    onSecondaryContainer: '#331D08',
    onSurface: '#241F19',
    onSurfaceVariant: '#5A5042',
    outline: '#8A7E6B',
    divider: '#D2C6AE',
    boardCanvasBackground: '#E5DCC8',
    letterCellBackground: '#FFFDF6',
    clueCellBackground: '#E7DEC7',
    activeClueCellBackground: '#D5E3F0',
    blockCellBackground: '#C5B99E',
    activeWordHighlight: '#DCEAF7',
    activeCursorHighlight: '#BCD9F4',
    activeCursorBorder: '#1F5D93',
    hoverHighlight: 'rgba(43, 91, 132, 0.20)',
    errorCellBackground: '#FADBD8',
    errorLetterInk: '#C0392B',
    gridLineColor: '#3A332A',
    clueSplitDividerColor: '#6B5E4D',
    clueTextColor: '#26211A',
    arrowColor: '#2B5B84',
    activeArrowColor: '#163D5E',
    arrowHaloColor: 'rgba(255, 253, 246, 0.88)',
    userLetterColor: '#1A4E7A',
    revealedLetterColor: '#8C5311',
    keywordBadgeBg: '#9E6114',
    keywordBadgeText: '#FFFBF2',
    keywordCellTint: '#FFF4D6',
  },
  LIGHT: {
    mode: 'LIGHT',
    isDark: false,
    background: '#F4F7FB',
    surface: '#FFFFFF',
    surfaceVariant: '#E6ECF4',
    primary: '#1558B0',
    onPrimary: '#FFFFFF',
    primaryContainer: '#D6E5FF',
    onPrimaryContainer: '#001B3E',
    secondary: '#B06000',
    secondaryContainer: '#FFE7C7',
    onSecondaryContainer: '#3A1E00',
    onSurface: '#161B22',
    onSurfaceVariant: '#4F5B6D',
    outline: '#7A8699',
    divider: '#D6DEE8',
    boardCanvasBackground: '#ECEFF3',
    letterCellBackground: '#FFFFFF',
    clueCellBackground: '#E4E9F0',
    activeClueCellBackground: '#CFE2FF',
    blockCellBackground: '#BDC5D0',
    activeWordHighlight: '#DCEBFF',
    activeCursorHighlight: '#B3D4FF',
    activeCursorBorder: '#1558B0',
    hoverHighlight: 'rgba(21, 88, 176, 0.16)',
    errorCellBackground: '#FFDAD6',
    errorLetterInk: '#BA1A1A',
    gridLineColor: '#2E3440',
    clueSplitDividerColor: '#647082',
    clueTextColor: '#171C24',
    arrowColor: '#1A60B8',
    activeArrowColor: '#0D3D7A',
    arrowHaloColor: 'rgba(255, 255, 255, 0.88)',
    userLetterColor: '#124D99',
    revealedLetterColor: '#945600',
    keywordBadgeBg: '#C76B00',
    keywordBadgeText: '#FFFFFF',
    keywordCellTint: '#FFF3DC',
  },
  // High-contrast dark palette for clear grid legibility
  DARK: {
    mode: 'DARK',
    isDark: true,
    background: '#10141B',
    surface: '#181E27',
    surfaceVariant: '#252E3D',
    primary: '#86BEFF',
    onPrimary: '#06264F',
    primaryContainer: '#1D3E66',
    onPrimaryContainer: '#DDEEFF',
    secondary: '#E8B86A',
    secondaryContainer: '#4E3A1A',
    onSecondaryContainer: '#FCE5BF',
    onSurface: '#ECF0F6',
    onSurfaceVariant: '#AEB9CA',
    outline: '#65748A',
    divider: '#2E3848',
    boardCanvasBackground: '#0A0D12',
    letterCellBackground: '#1C2430',
    clueCellBackground: '#303C4F',
    activeClueCellBackground: '#2B507C',
    blockCellBackground: '#090C11',
    activeWordHighlight: '#244266',
    activeCursorHighlight: '#356399',
    activeCursorBorder: '#94CAFF',
    hoverHighlight: 'rgba(134, 190, 255, 0.22)',
    errorCellBackground: '#5C2227',
    errorLetterInk: '#FF948A',
    gridLineColor: '#7A8BA3',
    clueSplitDividerColor: '#98A9C2',
    clueTextColor: '#F2F6FC',
    arrowColor: '#94CAFF',
    activeArrowColor: '#D8ECFF',
    arrowHaloColor: 'rgba(28, 36, 48, 0.90)',
    userLetterColor: '#A1D1FF',
    revealedLetterColor: '#F5C16C',
    keywordBadgeBg: '#DF9B35',
    keywordBadgeText: '#141008',
    keywordCellTint: '#312A1C',
  },
};

export function getPalette(mode: AppThemeMode): ThemePalette {
  return PALETTES[mode];
}

export function applyThemeToDocument(palette: ThemePalette): void {
  const root = document.documentElement;
  root.dataset.theme = palette.mode.toLowerCase();
  root.style.colorScheme = palette.isDark ? 'dark' : 'light';
  const vars: Record<string, string> = {
    '--bg': palette.background,
    '--surface': palette.surface,
    '--surface-variant': palette.surfaceVariant,
    '--primary': palette.primary,
    '--on-primary': palette.onPrimary,
    '--primary-container': palette.primaryContainer,
    '--on-primary-container': palette.onPrimaryContainer,
    '--secondary': palette.secondary,
    '--secondary-container': palette.secondaryContainer,
    '--on-secondary-container': palette.onSecondaryContainer,
    '--on-surface': palette.onSurface,
    '--on-surface-variant': palette.onSurfaceVariant,
    '--outline': palette.outline,
    '--divider': palette.divider,
    '--keyword-badge-bg': palette.keywordBadgeBg,
    '--keyword-badge-text': palette.keywordBadgeText,
    '--keyword-cell-tint': palette.keywordCellTint,
    '--user-letter': palette.userLetterColor,
    '--board-bg': palette.boardCanvasBackground,
  };
  for (const [k, v] of Object.entries(vars)) {
    root.style.setProperty(k, v);
  }
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', palette.surface);
  }
  const appleBar = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
  if (appleBar) {
    appleBar.setAttribute('content', palette.isDark ? 'black-translucent' : 'default');
  }
}
