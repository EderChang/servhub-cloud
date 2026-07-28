import { create } from 'zustand';

export type ThemeMode = 'light' | 'dark';

function initialMode(): ThemeMode {
  const saved = localStorage.getItem('themeMode');
  if (saved === 'light' || saved === 'dark') return saved;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

interface ThemeState {
  mode: ThemeMode;
  toggle: () => void;
}

export const useThemeStore = create<ThemeState>((set) => ({
  mode: initialMode(),
  toggle: () =>
    set((state) => {
      const mode: ThemeMode = state.mode === 'dark' ? 'light' : 'dark';
      localStorage.setItem('themeMode', mode);
      return { mode };
    }),
}));
