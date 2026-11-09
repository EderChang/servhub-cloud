import { create } from 'zustand';

export type ThemeMode = 'light' | 'dark';
/** 三套方案：原主题（默认）、Meta、Meta 液态玻璃（唯一启用玻璃的方案）。 */
export type ThemeScheme = 'original' | 'meta' | 'meta-glass';

export const THEME_SCHEMES: ThemeScheme[] = ['original', 'meta', 'meta-glass'];

function isScheme(value: unknown): value is ThemeScheme {
  return typeof value === 'string' && (THEME_SCHEMES as string[]).includes(value);
}

/** 容错：非法值或历史遗留的 current / starbucks / 旧绿一律回落到原主题 */
export function normalizeScheme(value: unknown): ThemeScheme {
  return isScheme(value) ? value : 'original';
}

function initialMode(): ThemeMode {
  const saved = localStorage.getItem('themeMode');
  if (saved === 'light' || saved === 'dark') return saved;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function initialScheme(): ThemeScheme {
  const saved = localStorage.getItem('themeScheme');
  if (isScheme(saved)) return saved;
  return 'original';
}

/**
 * 导航栏 SVG 图标开关：管理员在设置里配置、全员生效，只影响左侧菜单。
 * 本地缓存只作为离线 / 接口失败时的回退，启动后由服务端设置覆盖。
 * 旧数据缺字段一律按「开启」处理，避免升级后图标凭空消失。
 */
function initialSvgIconsEnabled(): boolean {
  return localStorage.getItem('svgIconsEnabled') !== 'false';
}

interface ThemeState {
  mode: ThemeMode;
  scheme: ThemeScheme;
  svgIconsEnabled: boolean;
  toggle: () => void;
  setScheme: (scheme: ThemeScheme) => void;
  setSvgIconsEnabled: (enabled: boolean) => void;
}

export const useThemeStore = create<ThemeState>((set) => ({
  mode: initialMode(),
  scheme: initialScheme(),
  svgIconsEnabled: initialSvgIconsEnabled(),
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
  setSvgIconsEnabled: (enabled) => {
    localStorage.setItem('svgIconsEnabled', String(enabled));
    set({ svgIconsEnabled: enabled });
  },
}));
