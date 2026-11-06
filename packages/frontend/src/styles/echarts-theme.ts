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
