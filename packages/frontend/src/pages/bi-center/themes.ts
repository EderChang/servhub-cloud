// BI 中心 · 看板主题与图表配色（默认贴合系统「经典蓝绿」VI）

/** 语义状态色：只表达「相对目标的位置」，不用于区分分类维度 */
export interface BoardSemanticColors {
  success: string;
  warning: string;
  danger: string;
  neutral: string;
  successSoft: string;
  warningSoft: string;
  dangerSoft: string;
  neutralSoft: string;
}

/**
 * BI 看板配色规范 v1.0（bi-color-system）：
 * 中性灰阶承载界面层级，彩色只用于编码数据；深浅主题共用同一套分类色板。
 */
export const SPEC_CATEGORICAL = ['#2563EB', '#0D9488', '#F97316', '#8B5CF6', '#EC4899', '#F59E0B', '#16A34A', '#DC2626'];
/** 分类超过 8 类时的「其他」合并色 */
export const SPEC_CATEGORICAL_OTHER = '#94A3B8';
/** 顺序色板：数值大小（低 → 高） */
export const SPEC_SEQUENTIAL = ['#EFF6FF', '#BFDBFE', '#93C5FD', '#3B82F6', '#2563EB', '#1E3A8A'];
/** 发散色板：相对基准的偏离（低于 → 中性 → 高于） */
export const SPEC_DIVERGING = ['#DC2626', '#FCA5A5', '#F8FAFC', '#86EFAC', '#16A34A'];
/** 无障碍替代色板（Okabe-Ito）：红绿色盲可辨 */
export const A11Y_CATEGORICAL = ['#0072B2', '#E69F00', '#009E73', '#D55E00', '#CC79A7', '#56B4E9', '#F0E442', '#333333'];

const LIGHT_SEMANTIC: BoardSemanticColors = {
  success: '#16A34A',
  warning: '#F59E0B',
  danger: '#DC2626',
  neutral: '#94A3B8',
  successSoft: '#F0FDF4',
  warningSoft: '#FFFBEB',
  dangerSoft: '#FEF2F2',
  neutralSoft: '#F1F5F9',
};

const DARK_SEMANTIC: BoardSemanticColors = {
  success: '#16A34A',
  warning: '#F59E0B',
  danger: '#DC2626',
  neutral: '#94A3B8',
  successSoft: '#10321F',
  warningSoft: '#382B10',
  dangerSoft: '#3A1717',
  neutralSoft: '#1B2843',
};

export interface BoardTheme {
  key: string;
  label: string;
  desc: string;
  dark: boolean;
  /** 方案分组：spec = BI 看板配色规范方案，未设置归入「更多风格」 */
  group?: 'spec' | 'general';
  /** 是否遵循 BI 看板配色规范（指标卡统一主色、卡片 8px 圆角、表格与语义 token 按规范注入） */
  spec?: boolean;
  /** 画布背景（CSS） */
  canvas: string;
  /** 组件卡片背景 */
  panel: string;
  /** 卡片背景的等效不透明色（暗色主题下用于表格单元格、固定表头等不透明底色） */
  solidPanel: string;
  /** 次级面：表头、斑马纹、次级块（规范：surface-2） */
  panelSoft?: string;
  panelBorder: string;
  title: string;
  text: string;
  muted: string;
  /** 三级文字：弱化信息、无数据占位 */
  tertiary?: string;
  grid: string;
  accent: string;
  /** 主色：KPI、主折线、选中态；未定义时回退 accent */
  primary?: string;
  /** 主色浅底：选中 / 悬停背景 */
  primarySoft?: string;
  tooltipBg: string;
  tooltipBorder: string;
  palette: string[];
  /** 顺序色板（数值大小） */
  sequential?: string[];
  /** 发散色板（相对基准偏离） */
  diverging?: string[];
  /** 语义状态色（仅用于状态标记） */
  semantic?: BoardSemanticColors;
}

export const BOARD_THEMES: Record<string, BoardTheme> = {
  classic: {
    key: 'classic',
    label: '经典蓝绿',
    desc: '默认 · 浅色商务',
    dark: false,
    canvas: '#eef2f5',
    panel: '#ffffff',
    solidPanel: '#ffffff',
    panelBorder: '#dfe6ec',
    title: '#1f2329',
    text: '#3b4652',
    muted: '#7a8794',
    grid: '#e9eef3',
    accent: '#0072b5',
    tooltipBg: '#ffffff',
    tooltipBorder: '#dfe6ec',
    palette: ['#0072b5', '#0085d0', '#8fc31e', '#f2a93b', '#5b8ff9', '#36b3b5', '#8e7cc3', '#e8684a'],
  },
  ocean: {
    key: 'ocean',
    label: '海盐清风',
    desc: '浅色 · 清爽蓝调',
    dark: false,
    canvas: '#edf4fa',
    panel: '#ffffff',
    solidPanel: '#ffffff',
    panelBorder: '#d9e6f2',
    title: '#17293c',
    text: '#36506a',
    muted: '#7189a1',
    grid: '#e5eef7',
    accent: '#1677ff',
    tooltipBg: '#ffffff',
    tooltipBorder: '#d9e6f2',
    palette: ['#1677ff', '#36cfc9', '#5b8ff9', '#61ddaa', '#ffc53d', '#9254de', '#40a9ff', '#ff7a45'],
  },
  mint: {
    key: 'mint',
    label: '清新绿意',
    desc: '浅色 · 自然柔和',
    dark: false,
    canvas: '#eef5f0',
    panel: '#ffffff',
    solidPanel: '#ffffff',
    panelBorder: '#d8e6dc',
    title: '#173a2a',
    text: '#375245',
    muted: '#728a7d',
    grid: '#e4efe7',
    accent: '#389e0d',
    tooltipBg: '#ffffff',
    tooltipBorder: '#d8e6dc',
    palette: ['#389e0d', '#13c2c2', '#2f9e8f', '#7cb305', '#52c41a', '#95de64', '#389e9e', '#d4b106'],
  },
  sunset: {
    key: 'sunset',
    label: '暖阳橙光',
    desc: '浅色 · 温暖活力',
    dark: false,
    canvas: '#f7f1ea',
    panel: '#fffdfb',
    solidPanel: '#fffdfb',
    panelBorder: '#ecdfd2',
    title: '#3b2a1a',
    text: '#5c4632',
    muted: '#9a8a79',
    grid: '#f0e5da',
    accent: '#fa8c16',
    tooltipBg: '#fffdfb',
    tooltipBorder: '#ecdfd2',
    palette: ['#fa8c16', '#f56342', '#f7b500', '#d46b08', '#ff7a45', '#ffc53d', '#9254de', '#eb2f96'],
  },
  tech: {
    key: 'tech',
    label: '科技深蓝',
    desc: '深色 · 数据大屏',
    dark: true,
    canvas: 'linear-gradient(160deg, #07162b 0%, #0a2246 55%, #071a33 100%)',
    panel: 'rgba(15, 42, 78, 0.72)',
    solidPanel: '#0e2a4f',
    panelBorder: 'rgba(74, 156, 255, 0.32)',
    title: '#e6f2ff',
    text: '#c3d8f0',
    muted: '#7c9cc0',
    grid: 'rgba(120, 170, 230, 0.16)',
    accent: '#36a3ff',
    tooltipBg: 'rgba(10, 28, 54, 0.94)',
    tooltipBorder: 'rgba(74, 156, 255, 0.45)',
    palette: ['#36a3ff', '#3ddbd9', '#ffc53d', '#7b8cff', '#4ade80', '#ff7a59', '#b37feb', '#38bdf8'],
  },
  midnight: {
    key: 'midnight',
    label: '暗夜紫金',
    desc: '深色 · 沉稳高级',
    dark: true,
    canvas: 'linear-gradient(160deg, #14121f 0%, #1c1730 60%, #12101c 100%)',
    panel: 'rgba(33, 29, 54, 0.78)',
    solidPanel: '#1e1a36',
    panelBorder: 'rgba(160, 130, 255, 0.28)',
    title: '#f0ecff',
    text: '#cfc6ea',
    muted: '#8d82ad',
    grid: 'rgba(150, 130, 220, 0.15)',
    accent: '#9b7bff',
    tooltipBg: 'rgba(24, 20, 42, 0.95)',
    tooltipBorder: 'rgba(160, 130, 255, 0.4)',
    palette: ['#9b7bff', '#ffc53d', '#4dd0e1', '#ff7aa8', '#6ee7b7', '#f59e0b', '#818cf8', '#fb7185'],
  },

  // ── BI 看板配色规范 v1.0（bi-color-system.html）新增方案 ──────────────────
  // 结构色按规范取值；深浅两套共用同一套分类色板，避免同一业务线在不同主题下变成两种颜色。
  'spec-light': {
    key: 'spec-light',
    label: '浅色专业',
    desc: '规范 · 浅色专业风',
    group: 'spec',
    spec: true,
    dark: false,
    canvas: '#F4F6F9',
    panel: '#FFFFFF',
    solidPanel: '#FFFFFF',
    panelSoft: '#FAFBFC',
    panelBorder: '#E5E7EB',
    title: '#1F2937',
    text: '#1F2937',
    muted: '#6B7280',
    tertiary: '#94A3B8',
    grid: '#E5E7EB',
    accent: '#F59E0B',
    primary: '#2563EB',
    primarySoft: '#EFF6FF',
    tooltipBg: '#FFFFFF',
    tooltipBorder: '#E5E7EB',
    palette: SPEC_CATEGORICAL,
    sequential: SPEC_SEQUENTIAL,
    diverging: SPEC_DIVERGING,
    semantic: LIGHT_SEMANTIC,
  },
  'spec-dark': {
    key: 'spec-dark',
    label: '深色大屏',
    desc: '规范 · 深色大屏风',
    group: 'spec',
    spec: true,
    dark: true,
    canvas: '#0B1426',
    panel: '#16203A',
    solidPanel: '#16203A',
    panelSoft: '#1B2843',
    panelBorder: '#23304D',
    title: '#E6EDF7',
    text: '#E6EDF7',
    muted: '#8A9BB8',
    tertiary: '#5F7192',
    grid: '#23304D',
    accent: '#22D3EE',
    primary: '#3B82F6',
    primarySoft: '#16294B',
    tooltipBg: '#16203A',
    tooltipBorder: '#23304D',
    palette: SPEC_CATEGORICAL,
    sequential: SPEC_SEQUENTIAL,
    diverging: SPEC_DIVERGING,
    semantic: DARK_SEMANTIC,
  },
  'a11y-light': {
    key: 'a11y-light',
    label: '无障碍浅色',
    desc: '规范 · Okabe-Ito 色板',
    group: 'spec',
    spec: true,
    dark: false,
    canvas: '#F4F6F9',
    panel: '#FFFFFF',
    solidPanel: '#FFFFFF',
    panelSoft: '#FAFBFC',
    panelBorder: '#E5E7EB',
    title: '#1F2937',
    text: '#1F2937',
    muted: '#6B7280',
    tertiary: '#94A3B8',
    grid: '#E5E7EB',
    accent: '#F59E0B',
    primary: '#0072B2',
    primarySoft: '#EFF6FF',
    tooltipBg: '#FFFFFF',
    tooltipBorder: '#E5E7EB',
    palette: A11Y_CATEGORICAL,
    sequential: SPEC_SEQUENTIAL,
    diverging: SPEC_DIVERGING,
    semantic: LIGHT_SEMANTIC,
  },
  'a11y-dark': {
    key: 'a11y-dark',
    label: '无障碍深色',
    desc: '规范 · 深色 + Okabe-Ito',
    group: 'spec',
    spec: true,
    dark: true,
    canvas: '#0B1426',
    panel: '#16203A',
    solidPanel: '#16203A',
    panelSoft: '#1B2843',
    panelBorder: '#23304D',
    title: '#E6EDF7',
    text: '#E6EDF7',
    muted: '#8A9BB8',
    tertiary: '#5F7192',
    grid: '#23304D',
    accent: '#22D3EE',
    primary: '#56B4E9',
    primarySoft: '#16294B',
    tooltipBg: '#16203A',
    tooltipBorder: '#23304D',
    palette: A11Y_CATEGORICAL,
    sequential: SPEC_SEQUENTIAL,
    diverging: SPEC_DIVERGING,
    semantic: DARK_SEMANTIC,
  },
};

export const BOARD_THEME_LIST = Object.values(BOARD_THEMES);

/** 主题选择器分组：配色规范方案置顶，其余为通用风格 */
export const BOARD_THEME_GROUPS: Array<{ key: string; label: string; themes: BoardTheme[] }> = [
  { key: 'spec', label: 'BI 配色规范方案', themes: BOARD_THEME_LIST.filter((item) => item.group === 'spec') },
  { key: 'general', label: '更多风格', themes: BOARD_THEME_LIST.filter((item) => item.group !== 'spec') },
];

export function getBoardTheme(key?: string): BoardTheme {
  return (key && BOARD_THEMES[key]) || BOARD_THEMES.classic;
}

/** 图表配色方案（style.scheme）；不选则跟随看板主题 */
export const CHART_SCHEMES: Array<{ key: string; label: string; colors: string[] }> = [
  { key: 'theme', label: '跟随主题', colors: [] },
  { key: 'spec', label: '规范分类色', colors: SPEC_CATEGORICAL },
  { key: 'okabe-ito', label: '无障碍 Okabe-Ito', colors: A11Y_CATEGORICAL },
  { key: 'classic', label: '经典蓝绿', colors: ['#0072b5', '#0085d0', '#8fc31e', '#f2a93b', '#5b8ff9', '#36b3b5', '#8e7cc3', '#e8684a'] },
  { key: 'vivid', label: '活力橙红', colors: ['#fa541c', '#fa8c16', '#faad14', '#f5222d', '#eb2f96', '#722ed1', '#13c2c2', '#52c41a'] },
  { key: 'cool', label: '冷静蓝紫', colors: ['#1d39c4', '#2f54eb', '#597ef7', '#722ed1', '#9254de', '#13c2c2', '#1890ff', '#36cfc9'] },
  { key: 'forest', label: '森系青绿', colors: ['#237804', '#389e0d', '#52c41a', '#13c2c2', '#08979c', '#006d75', '#7cb305', '#a0d911'] },
  { key: 'warm', label: '莫兰迪暖', colors: ['#c8763c', '#d9a05b', '#b58969', '#8c6b5d', '#a26769', '#6d8b8c', '#9a8c98', '#c9ada7'] },
];

export function resolvePalette(scheme: string | undefined, theme: BoardTheme): string[] {
  if (scheme && scheme !== 'theme') {
    const found = CHART_SCHEMES.find((item) => item.key === scheme);
    if (found && found.colors.length > 0) return found.colors;
  }
  return theme.palette;
}

/** 看板画布尺寸预设 */
export const CANVAS_PRESETS = [
  { label: '1440 × 900 · 标准仪表板', width: 1440, height: 900 },
  { label: '1920 × 1080 · 全高清大屏', width: 1920, height: 1080 },
  { label: '1366 × 768 · 笔记本投屏', width: 1366, height: 768 },
  { label: '1280 × 720 · 紧凑型', width: 1280, height: 720 },
];

/** 看板背景预设（覆盖主题画布背景） */
export const BOARD_BACKGROUNDS: Array<{ label: string; value: string }> = [
  { label: '跟随主题', value: '' },
  { label: '雾白', value: '#f2f4f7' },
  { label: '纯白', value: '#ffffff' },
  { label: '浅蓝', value: '#eef4fb' },
  { label: '暖米', value: '#f7f2ea' },
  { label: '深空蓝', value: 'linear-gradient(160deg, #07162b 0%, #0a2246 55%, #071a33 100%)' },
  { label: '暗夜紫', value: 'linear-gradient(160deg, #14121f 0%, #1c1730 60%, #12101c 100%)' },
  { label: '青黛', value: 'linear-gradient(160deg, #06282b 0%, #0b3f42 55%, #08292c 100%)' },
];
