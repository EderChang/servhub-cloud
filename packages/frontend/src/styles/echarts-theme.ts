// ECharts 自定义主题：与 ServHub 明暗主题配色协调
// 在 main.tsx 中通过 echarts.registerTheme('servhub-light'/'servhub-dark', ...) 注册
// 图表组件使用 init(el, 'servhub-light' | 'servhub-dark') 即可应用

// 统一字体栈（与 main.tsx / design-tokens.css 同源，无内嵌字体）：
// 图表里的坐标轴、图例、tooltip 也用苹方 / 微软雅黑，和页面文字保持一致
const SERVHUB_FONT_FAMILY =
  '"PingFang SC", "Microsoft YaHei", "微软雅黑", "Noto Sans CJK SC", "Source Han Sans SC", "Hiragino Sans GB", "Heiti SC", Arial, sans-serif';

export const echartsLightTheme = {
  color: [
    '#4285F4',
    '#34A853',
    '#FBBC05',
    '#EA4335',
    '#46BDC6',
    '#AB47BC',
    '#FF7043',
    '#9E9D24',
    '#5C6BC0',
    '#26A69A',
  ],
  backgroundColor: 'transparent',
  textStyle: {
    color: '#0e1115',
    fontFamily: SERVHUB_FONT_FAMILY,
    fontSize: 12,
  },
  title: {
    textStyle: { color: '#0e1115', fontWeight: 600 },
    subtextStyle: { color: '#6b7280' },
  },
  legend: {
    textStyle: { color: '#374151' },
    pageTextStyle: { color: '#6b7280' },
  },
  tooltip: {
    backgroundColor: 'rgba(255,255,255,0.96)',
    borderColor: '#ebebeb',
    borderWidth: 1,
    textStyle: { color: '#0e1115' },
  },
  categoryAxis: {
    axisLine: { lineStyle: { color: '#d1d5db' } },
    axisTick: { lineStyle: { color: '#d1d5db' } },
    axisLabel: { color: '#6b7280' },
    splitLine: { show: false, lineStyle: { color: '#f0f0f0' } },
  },
  valueAxis: {
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: { color: '#6b7280' },
    splitLine: { lineStyle: { color: '#f0f0f0' } },
  },
  line: {
    lineStyle: { width: 2 },
    symbolSize: 6,
    symbol: 'emptyCircle',
    smooth: false,
  },
  bar: {
    itemStyle: { borderRadius: [4, 4, 0, 0] },
  },
  pie: {
    itemStyle: { borderColor: '#fff', borderWidth: 2 },
    label: { color: '#374151' },
  },
  scatter: {
    itemStyle: { opacity: 0.8 },
  },
  radar: {
    axisName: { color: '#6b7280' },
    splitLine: { lineStyle: { color: '#e5e7eb' } },
    splitArea: { areaStyle: { color: ['transparent', 'rgba(0,0,0,0.02)'] } },
    axisLine: { lineStyle: { color: '#e5e7eb' } },
  },
};

export const echartsDarkTheme = {
  color: [
    '#5e9bff',
    '#5ec77f',
    '#ffd24d',
    '#ff6b6b',
    '#5fd4da',
    '#c084e0',
    '#ff8a65',
    '#c0ca33',
    '#7986cb',
    '#4db6ac',
  ],
  backgroundColor: 'transparent',
  textStyle: {
    color: '#eff1f4',
    fontFamily: SERVHUB_FONT_FAMILY,
    fontSize: 12,
  },
  title: {
    textStyle: { color: '#eff1f4', fontWeight: 600 },
    subtextStyle: { color: '#9ca3af' },
  },
  legend: {
    textStyle: { color: '#d1d5db' },
    pageTextStyle: { color: '#9ca3af' },
  },
  tooltip: {
    backgroundColor: 'rgba(29,29,28,0.96)',
    borderColor: '#2a2a2a',
    borderWidth: 1,
    textStyle: { color: '#eff1f4' },
  },
  categoryAxis: {
    axisLine: { lineStyle: { color: '#404040' } },
    axisTick: { lineStyle: { color: '#404040' } },
    axisLabel: { color: '#9ca3af' },
    splitLine: { show: false, lineStyle: { color: '#2a2a2a' } },
  },
  valueAxis: {
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: { color: '#9ca3af' },
    splitLine: { lineStyle: { color: '#2a2a2a' } },
  },
  line: {
    lineStyle: { width: 2 },
    symbolSize: 6,
    symbol: 'emptyCircle',
    smooth: false,
  },
  bar: {
    itemStyle: { borderRadius: [4, 4, 0, 0] },
  },
  pie: {
    itemStyle: { borderColor: '#161616', borderWidth: 2 },
    label: { color: '#d1d5db' },
  },
  scatter: {
    itemStyle: { opacity: 0.85 },
  },
  radar: {
    axisName: { color: '#9ca3af' },
    splitLine: { lineStyle: { color: '#2a2a2a' } },
    splitArea: { areaStyle: { color: ['transparent', 'rgba(255,255,255,0.03)'] } },
    axisLine: { lineStyle: { color: '#2a2a2a' } },
  },
};

/**
 * 经典蓝绿主题图表配色：
 * 蓝 #0085D0 / 绿 #8FC31E / 青 #0098AD / 黄 #FFD000 / 紫 #A6165F / 棕 #7F4F21
 * 以及各自 60% 色阶补齐 12 色。
 */
const CLASSIC_CHART_PALETTE = [
  '#0085d0',
  '#8fc31e',
  '#0098ad',
  '#ffd000',
  '#a6165f',
  '#7f4f21',
  '#66b6e3',
  '#bcdb78',
  '#66c1ce',
  '#ffe166',
  '#ca739f',
  '#b2957a',
];

const CLASSIC_CHART_PALETTE_DARK = [
  '#4caade',
  '#a5cf4b',
  '#4cb7c6',
  '#ffd94d',
  '#d28aaf',
  '#bfa790',
  '#80c2e8',
  '#c7e18e',
  '#80ccd6',
  '#ffe680',
  '#dba2bf',
  '#ccb9a6',
];

const CLASSIC_FONT_FAMILY =
  '"PingFang SC", "Microsoft YaHei", "微软雅黑", "Noto Sans CJK SC", "Source Han Sans SC", "Hiragino Sans GB", "Heiti SC", Arial, sans-serif';

export const echartsClassicLightTheme = {
  ...echartsLightTheme,
  color: CLASSIC_CHART_PALETTE,
  textStyle: { ...echartsLightTheme.textStyle, fontFamily: CLASSIC_FONT_FAMILY, color: '#231815' },
  title: {
    textStyle: { color: '#231815', fontWeight: 600 },
    subtextStyle: { color: '#6b6968' },
  },
  legend: { textStyle: { color: '#3e3a39' }, pageTextStyle: { color: '#6b6968' } },
  tooltip: {
    backgroundColor: 'rgba(255,255,255,0.98)',
    borderColor: '#e3e4e4',
    borderWidth: 1,
    textStyle: { color: '#231815' },
    extraCssText: 'box-shadow: 0 10px 26px -14px rgba(35,24,21,0.2); border-radius: 6px;',
  },
  categoryAxis: {
    axisLine: { lineStyle: { color: '#c9caca' } },
    axisTick: { lineStyle: { color: '#c9caca' } },
    axisLabel: { color: '#6b6968' },
    splitLine: { show: false, lineStyle: { color: '#ededed' } },
  },
  valueAxis: {
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: { color: '#6b6968' },
    splitLine: { lineStyle: { color: '#ededed' } },
  },
  pie: {
    itemStyle: { borderColor: '#ffffff', borderWidth: 2 },
    label: { color: '#3e3a39' },
  },
  radar: {
    axisName: { color: '#6b6968' },
    splitLine: { lineStyle: { color: '#e3e4e4' } },
    splitArea: { areaStyle: { color: ['transparent', 'rgba(0,133,208,0.03)'] } },
    axisLine: { lineStyle: { color: '#e3e4e4' } },
  },
};

export const echartsClassicDarkTheme = {
  ...echartsDarkTheme,
  color: CLASSIC_CHART_PALETTE_DARK,
  textStyle: { ...echartsDarkTheme.textStyle, fontFamily: CLASSIC_FONT_FAMILY, color: '#f2f0ee' },
  title: {
    textStyle: { color: '#f2f0ee', fontWeight: 600 },
    subtextStyle: { color: '#a8a4a1' },
  },
  legend: { textStyle: { color: '#d8d4d1' }, pageTextStyle: { color: '#a8a4a1' } },
  tooltip: {
    backgroundColor: 'rgba(36,34,33,0.97)',
    borderColor: '#3a3735',
    borderWidth: 1,
    textStyle: { color: '#f2f0ee' },
    extraCssText: 'box-shadow: 0 16px 36px -14px rgba(0,0,0,0.65); border-radius: 6px;',
  },
  categoryAxis: {
    axisLine: { lineStyle: { color: '#4a4644' } },
    axisTick: { lineStyle: { color: '#4a4644' } },
    axisLabel: { color: '#a8a4a1' },
    splitLine: { show: false, lineStyle: { color: '#302d2b' } },
  },
  valueAxis: {
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: { color: '#a8a4a1' },
    splitLine: { lineStyle: { color: '#302d2b' } },
  },
  pie: {
    itemStyle: { borderColor: '#242221', borderWidth: 2 },
    label: { color: '#d8d4d1' },
  },
  radar: {
    axisName: { color: '#a8a4a1' },
    splitLine: { lineStyle: { color: '#3a3735' } },
    splitArea: { areaStyle: { color: ['transparent', 'rgba(76,170,222,0.05)'] } },
    axisLine: { lineStyle: { color: '#3a3735' } },
  },
};

