import { create } from 'zustand';

export type ThemeMode = 'light' | 'dark';
/** 三套方案：经典蓝绿（默认）、原主题、Meta。「Meta 液态玻璃」已下架。 */
export type ThemeScheme = 'classic' | 'original' | 'meta';

export const THEME_SCHEMES: ThemeScheme[] = ['classic', 'original', 'meta'];

function isScheme(value: unknown): value is ThemeScheme {
  return typeof value === 'string' && (THEME_SCHEMES as string[]).includes(value);
}

/** 容错：非法值或历史遗留的 current / starbucks / 旧绿一律回落到经典蓝绿主题 */
export function normalizeScheme(value: unknown): ThemeScheme {
  return isScheme(value) ? value : 'classic';
}

function initialMode(): ThemeMode {
  const saved = localStorage.getItem('themeMode');
  if (saved === 'light' || saved === 'dark') return saved;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function initialScheme(): ThemeScheme {
  const saved = localStorage.getItem('themeScheme');
  if (isScheme(saved)) return saved;
  return 'classic';
}

/**
 * 导航栏 SVG 图标开关：管理员在设置里配置、全员生效，只影响左侧菜单。
 * 本地缓存只作为离线 / 接口失败时的回退，启动后由服务端设置覆盖。
 * 旧数据缺字段一律按「开启」处理，避免升级后图标凭空消失。
 */
function initialSvgIconsEnabled(): boolean {
  return localStorage.getItem('svgIconsEnabled') !== 'false';
}

/** 侧栏字号档位：设置页可调，仅影响左侧导航菜单文字 */
export const SIDER_FONT_SIZES = [12, 13, 14, 15] as const;
export type SiderFontSize = (typeof SIDER_FONT_SIZES)[number];
export const DEFAULT_SIDER_FONT_SIZE: SiderFontSize = 13;

function isSiderFontSize(value: unknown): value is SiderFontSize {
  return typeof value === 'number' && (SIDER_FONT_SIZES as readonly number[]).includes(value);
}

/** 容错：非法值（含历史遗留字符串）一律回落到 13px */
export function normalizeSiderFontSize(value: unknown): SiderFontSize {
  if (isSiderFontSize(value)) return value;
  const parsed = typeof value === 'string' ? Number.parseInt(value, 10) : NaN;
  return isSiderFontSize(parsed) ? parsed : DEFAULT_SIDER_FONT_SIZE;
}

function initialSiderFontSize(): SiderFontSize {
  try {
    return normalizeSiderFontSize(localStorage.getItem('siderFontSize'));
  } catch {
    return DEFAULT_SIDER_FONT_SIZE;
  }
}

function applySiderFontSize(size: SiderFontSize) {
  document.documentElement.style.setProperty('--sv-sider-font-size', `${size}px`);
}

interface ThemeState {
  mode: ThemeMode;
  scheme: ThemeScheme;
  svgIconsEnabled: boolean;
  siderFontSize: SiderFontSize;
  toggle: () => void;
  setScheme: (scheme: ThemeScheme) => void;
  setSvgIconsEnabled: (enabled: boolean) => void;
  setSiderFontSize: (size: SiderFontSize) => void;
}

export const useThemeStore = create<ThemeState>((set) => ({
  mode: initialMode(),
  scheme: initialScheme(),
  svgIconsEnabled: initialSvgIconsEnabled(),
  siderFontSize: initialSiderFontSize(),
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
  setSiderFontSize: (size) => {
    const next = normalizeSiderFontSize(size);
    localStorage.setItem('siderFontSize', String(next));
    applySiderFontSize(next);
    set({ siderFontSize: next });
  },
}));

// 首次进入应用时把已保存的字号落到 <html> 的 CSS 变量上，
// 与 index.html 的首屏同步兜底逻辑保持一致
applySiderFontSize(useThemeStore.getState().siderFontSize);
