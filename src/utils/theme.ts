export type ThemeId = 'webuntis' | 'dark' | 'light' | 'gray' | 'dark-gray';

export interface ThemeMeta {
  id: ThemeId;
  label: string;
  shortLabel: string;
  metaColor: string;
  isDark: boolean;
}

export const THEMES: ThemeMeta[] = [
  { id: 'webuntis', label: 'Hell (FLB-Blau)', shortLabel: 'Hell (FLB)', metaColor: '#0086cb', isDark: false },
  { id: 'light', label: 'Hell', shortLabel: 'Hell', metaColor: '#0086cb', isDark: false },
  { id: 'dark', label: 'Dunkel (FLB-Blau)', shortLabel: 'Dunkel', metaColor: '#00255e', isDark: true },
  { id: 'gray', label: 'Graustufen', shortLabel: 'Graustufen', metaColor: '#f0f0f0', isDark: false },
  { id: 'dark-gray', label: 'Dunkelgrau', shortLabel: 'Dunkelgrau', metaColor: '#333333', isDark: true },
];

const THEME_STORAGE_KEY = 'kryptotracker_theme';

export function isValidTheme(value: string | null): value is ThemeId {
  return value === 'webuntis' || value === 'dark' || value === 'light' || value === 'gray' || value === 'dark-gray';
}

export function getInitialTheme(): ThemeId {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (isValidTheme(saved)) {
      return saved;
    }
  } catch {
    // localStorage unavailable
  }
  return 'webuntis';
}

export function getNextTheme(current: ThemeId): ThemeId {
  const idx = THEMES.findIndex((t) => t.id === current);
  if (idx === -1) return 'webuntis';
  return THEMES[(idx + 1) % THEMES.length].id;
}

export function getThemeMeta(theme: ThemeId): ThemeMeta {
  return THEMES.find((t) => t.id === theme) ?? THEMES[0];
}

export function applyTheme(theme: ThemeId): void {
  if (typeof document === 'undefined') return;

  document.body.classList.remove('light-mode', 'gray-mode', 'dark-gray-mode', 'webuntis-mode');
  document.documentElement.setAttribute('data-theme', theme);
  document.body.setAttribute('data-theme', theme);

  if (theme === 'light') {
    document.body.classList.add('light-mode');
  } else if (theme === 'gray') {
    document.body.classList.add('gray-mode');
  } else if (theme === 'dark-gray') {
    document.body.classList.add('dark-gray-mode');
  } else if (theme === 'webuntis') {
    document.body.classList.add('webuntis-mode');
  }

  const meta = getThemeMeta(theme);
  const themeMetaEl = document.querySelector('meta[name="theme-color"]');
  if (themeMetaEl) {
    themeMetaEl.setAttribute('content', meta.metaColor);
  }

  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // ignore storage errors
  }
}
