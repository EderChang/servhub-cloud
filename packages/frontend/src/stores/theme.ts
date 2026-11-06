import { create } from 'zustand';

export type ThemeMode = 'light' | 'dark';
export type ThemeScheme = 'original' | 'current' | 'meta' | 'starbucks';

export const THEME_SCHEMES: ThemeScheme[] = ['original', 'current', 'meta', 'starbucks'];

function isScheme(value: unknown): value is ThemeScheme {
  return typeof value === 'string' && (THEME_SCHEMES as string[]).includes(value);
}

/** 容错：任何非法取值都回落到 current，避免服务端旧数据把界面打空 */
export function normalizeScheme(value: unknown): ThemeScheme {
  return isScheme(value) ? value : 'current';
}

function initialMode(): ThemeMode {
  const saved = localStorage.getItem('themeMode');
  if (saved === 'light' || saved === 'dark') return saved;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function initialScheme(): ThemeScheme {
  const saved = localStorage.getItem('themeScheme');
  if (isScheme(saved)) return saved;
  return 'current';
}

interface ThemeState {
  mode: ThemeMode;
  scheme: ThemeScheme;
  toggle: () => void;
  setScheme: (scheme: ThemeScheme) => void;
}

export const useThemeStore = create<ThemeState>((set) => ({
  mode: initialMode(),
  scheme: initialScheme(),
  toggle: () =>
    set((state) => {
      const mode: ThemeMode = state.mode === 'dark' ? 'light' : 'dark';
      localStorage.setItem('themeMode', mode);
      return { mode };
    }),
  setScheme: (scheme) => {
    localStorage.setItem('themeScheme', scheme);
    set({ scheme });
  },
}));
