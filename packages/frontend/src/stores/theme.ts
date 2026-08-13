import { create } from 'zustand';

export type ThemeMode = 'light' | 'dark';
export type ThemeScheme = 'original' | 'current';

function initialMode(): ThemeMode {
  const saved = localStorage.getItem('themeMode');
  if (saved === 'light' || saved === 'dark') return saved;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function initialScheme(): ThemeScheme {
  const saved = localStorage.getItem('themeScheme');
  if (saved === 'original' || saved === 'current') return saved;
  return 'current';
}

interface ThemeState {
  mode: ThemeMode;
  scheme: ThemeScheme;
  toggle: () => void;
  setMode: (mode: ThemeMode) => void;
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
  setMode: (mode) => {
    localStorage.setItem('themeMode', mode);
    set({ mode });
  },
  setScheme: (scheme) => {
    localStorage.setItem('themeScheme', scheme);
    set({ scheme });
  },
}));
