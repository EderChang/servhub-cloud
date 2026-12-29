import './utils/browserCompat';
import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import { ConfigProvider, App as AntdApp, theme } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import enUS from 'antd/locale/en_US';
import { LocaleProvider, useI18n } from './i18n';
import dayjs from 'dayjs';
import customParseFormat from 'dayjs/plugin/customParseFormat';
import 'dayjs/locale/zh-cn';
import App from './App';
import { installTabSessionSync } from './utils/tabSession';
import './styles/design-tokens.css';
import './index.css';
import './styles/app-overrides.css';
import './styles/restraint-theme.css';
import './styles/classic-theme.css';
import './styles/table-column-resize.css';
import './styles/vi-tags.css';
import { useThemeStore, normalizeScheme, type ThemeScheme } from './stores/theme';
import { settingsApi } from './api';
import {
  echartsLightTheme,
  echartsDarkTheme,
  echartsClassicLightTheme,
  echartsClassicDarkTheme,
} from './styles/echarts-theme';
import * as echarts from 'echarts';

dayjs.extend(customParseFormat);
dayjs.locale('zh-cn');

// 发版后仍打开旧页面时，预加载新版本资源可能 404：自动刷新一次获取最新 index.html（30 秒内不循环）
if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    const key = 'servhub.chunk.reloadAt';
    const last = Number(sessionStorage.getItem(key) || '0');
    if (Date.now() - last > 30_000) {
      sessionStorage.setItem(key, String(Date.now()));
      window.location.reload();
    }
  });
}

// 注册 ECharts 自定义主题
if (typeof echarts?.registerTheme === 'function') {
  echarts.registerTheme('servhub-light', echartsLightTheme);
  echarts.registerTheme('servhub-dark', echartsDarkTheme);
  echarts.registerTheme('servhub-classic-light', echartsClassicLightTheme);
  echarts.registerTheme('servhub-classic-dark', echartsClassicDarkTheme);
}

// 统一字体栈（系统字体，无内嵌/无 @font-face）：
// 苹果 → 苹方-简；Windows → 微软雅黑；Linux/Android → 思源黑体。
// 不放 -apple-system / Segoe UI，避免英文数字与中文用两种字体。
const SERVHUB_FONT_FAMILY =
  '"PingFang SC", "Microsoft YaHei", "微软雅黑", "Noto Sans CJK SC", "Source Han Sans SC", "Hiragino Sans GB", "Heiti SC", Arial, sans-serif';

/**
 * Meta 设计语言的 antd 令牌。
 * 色值必须与 design-tokens.css 中同名 scheme 保持一致，
 * 否则会出现「antd 组件」与「CSS 变量驱动的手写样式」对不上的情况。
 */
const MODERN_SCHEMES: Record<
  'meta',
  {
    light: {
      primary: string; info: string; success: string; warning: string; error: string;
      bgBase: string; text: string; border: string;
      headerBg: string; siderBg: string; bodyBg: string; footerBg: string;
      menuSelected: string; menuHover: string; menuHoverColor: string; menuItem: string; menuSub: string;
    };
    dark: {
      primary: string; info: string; success: string; warning: string; error: string;
      bgBase: string; text: string; border: string;
      headerBg: string; siderBg: string; bodyBg: string; footerBg: string;
      menuSelected: string; menuHover: string; menuHoverColor: string; menuItem: string; menuSub: string;
    };
    radius: { base: number; sm: number; lg: number; btn: number; card: number; overlay: number };
  }
> = {
  meta: {
    light: {
      primary: '#0064e0', info: '#0064e0', success: '#31a24c', warning: '#f2a918', error: '#e41e3f',
      bgBase: '#fcfcfd', text: '#1c1e21', border: '#d6d9de',
      headerBg: '#f4f5f7', siderBg: '#f4f5f7', bodyBg: '#eef0f3', footerBg: '#f4f5f7',
      menuSelected: '#0064e0', menuHover: '#e5f1fd', menuHoverColor: '#0457cb', menuItem: '#1c1e21', menuSub: '#eceef1',
    },
    dark: {
      primary: '#0091ff', info: '#0091ff', success: '#45b862', warning: '#f7b928', error: '#f0435f',
      bgBase: '#0a1317', text: '#f5f6f7', border: '#3a3d42',
      headerBg: '#1c1e21', siderBg: '#0a1317', bodyBg: '#0a1317', footerBg: '#1c1e21',
      menuSelected: '#0091ff', menuHover: '#0b2b4d', menuHoverColor: '#7cc0ff', menuItem: '#f5f6f7', menuSub: '#1c1e21',
    },
    // Meta：主行动按钮为 100px 胶囊；卡片 / 弹窗 / 抽屉等窗口统一 16px 圆角
    radius: { base: 10, sm: 4, lg: 16, btn: 100, card: 16, overlay: 16 },
  },
};

function getModernTokens(scheme: 'meta', mode: 'light' | 'dark') {
  const cfg = MODERN_SCHEMES[scheme];
  const c = mode === 'dark' ? cfg.dark : cfg.light;
  const isDark = mode === 'dark';

  return {
    algorithm: isDark ? theme.darkAlgorithm : theme.defaultAlgorithm,
    token: {
      colorPrimary: c.primary,
      colorInfo: c.info,
      colorSuccess: c.success,
      colorWarning: c.warning,
      colorError: c.error,
      borderRadius: cfg.radius.base,
      borderRadiusSM: cfg.radius.sm,
      borderRadiusLG: cfg.radius.lg,
      fontFamily: SERVHUB_FONT_FAMILY,
      fontSize: 14,
      colorBgBase: c.bgBase,
      colorTextBase: c.text,
      colorBorder: c.border,
    },
    components: {
      Layout: {
        headerBg: c.headerBg,
        headerHeight: 56,
        headerPadding: '0 16px',
        siderBg: c.siderBg,
        bodyBg: c.bodyBg,
        footerBg: c.footerBg,
      },
      Menu: {
        darkItemBg: c.siderBg,
        darkSubMenuItemBg: c.menuSub,
        darkItemSelectedBg: c.menuSelected,
        darkItemSelectedColor: '#ffffff',
        darkItemHoverBg: c.menuHover,
        darkItemHoverColor: c.menuHoverColor,
        darkItemColor: c.menuItem,
        darkSubMenuItemSelectedColor: '#ffffff',
        darkSubMenuItemSelectedBg: c.menuSelected,
        darkSubMenuItemColor: c.menuItem,
        darkSubMenuItemHoverColor: c.menuHoverColor,
        darkSubMenuItemHoverBg: c.menuHover,
        darkItemActiveBg: c.menuSelected,
      },
      Card: {
        borderRadiusLG: cfg.radius.card,
        borderRadius: cfg.radius.card,
        colorBorderSecondary: c.border,
      },
      Button: {
        borderRadius: cfg.radius.btn,
        borderRadiusLG: cfg.radius.btn,
        borderRadiusSM: cfg.radius.btn,
      },
      Table: {
        borderRadius: cfg.radius.base,
        borderRadiusLG: cfg.radius.lg,
        headerBg: 'var(--servhub-muted)',
        headerColor: 'var(--servhub-foreground)',
        rowHoverBg: 'var(--servhub-sidebar-accent)',
      },
      Input: {
        borderRadius: cfg.radius.base,
        colorBorder: c.border,
      },
      Select: { borderRadius: cfg.radius.base },
      DatePicker: { borderRadius: cfg.radius.base },
      Modal: { borderRadiusLG: cfg.radius.overlay },
      Drawer: { borderRadiusLG: cfg.radius.overlay },
      Tabs: { borderRadius: cfg.radius.base },
      Tag: { borderRadiusSM: 4 },
    },
  };
}

/**
 * 经典蓝绿主题的 antd 令牌：主色经典蓝 #0085D0，辅助绿 #8FC31E 仅作点缀。
 * 表面用中性灰画布 + 纯白卡片 + 细描边，无投影。
 * 字族：全站统一使用系统中文字体栈。
 * 色值必须与 design-tokens.css 中 data-scheme='classic' 保持一致。
 */
function getClassicTokens(mode: 'light' | 'dark') {
  const isDark = mode === 'dark';
  const palette = isDark
    ? {
        primary: '#4caade', hover: '#66b6e3', active: '#339dd9', link: '#66b6e3',
        success: '#a5cf4b', warning: '#ffd94d', error: '#e8776f',
        bgLayout: '#1a1817', container: '#242221', elevated: '#2a2726',
        text: '#f2f0ee', textSecondary: '#c9c5c2', textTertiary: '#b3afac',
        textQuaternary: '#a8a4a1', textDisabled: '#7d7976',
        border: '#4a4644', borderSecondary: '#3a3735',
      }
    : {
        primary: '#0085d0', hover: '#1a91d5', active: '#006bae', link: '#006bae',
        success: '#5f9a24', warning: '#c99400', error: '#c9403a',
        bgLayout: '#f4f5f5', container: '#ffffff', elevated: '#ffffff',
        // 文本色全部使用不透明实色：避免 antd 默认的 88% / 45% 透明度导致 11~13px 小字发虚
        text: '#231815', textSecondary: '#5c5a59', textTertiary: '#6b6866',
        textQuaternary: '#6f6c6a', textDisabled: '#9d9a97',
        border: '#c9caca', borderSecondary: '#e3e4e4',
      };
  return {
    algorithm: isDark ? theme.darkAlgorithm : theme.defaultAlgorithm,
    token: {
      colorPrimary: palette.primary,
      colorInfo: palette.primary,
      colorLink: palette.link,
      colorSuccess: palette.success,
      colorWarning: palette.warning,
      colorError: palette.error,
      colorBgBase: palette.container,
      colorBgLayout: palette.bgLayout,
      colorBgContainer: palette.container,
      colorBgElevated: palette.elevated,
      colorText: palette.text,
      colorTextHeading: palette.text,
      colorTextLabel: palette.text,
      colorTextBase: palette.text,
      colorTextSecondary: palette.textSecondary,
      colorTextTertiary: palette.textTertiary,
      colorTextQuaternary: palette.textQuaternary,
      colorTextDescription: palette.textTertiary,
      colorTextDisabled: palette.textDisabled,
      colorIcon: palette.textTertiary,
      colorIconHover: palette.text,
      colorBorder: palette.border,
      colorBorderSecondary: palette.borderSecondary,
      colorFill: isDark ? '#2e2b2a' : '#f0f0f0',
      colorFillSecondary: isDark ? '#2a2726' : '#f0f0f0',
      colorFillTertiary: isDark ? '#262322' : '#f4f5f5',
      colorFillQuaternary: isDark ? '#201e1d' : '#f8f8f8',
      colorFillAlter: isDark ? '#262322' : '#f8f8f8',
      borderRadius: 4,
      borderRadiusSM: 3,
      borderRadiusLG: 6,
      borderRadiusXS: 2,
      fontFamily: SERVHUB_FONT_FAMILY,
      fontSize: 14,
      controlHeight: 34,
      wireframe: false,
      boxShadow: 'none',
      boxShadowSecondary: 'none',
      boxShadowTertiary: 'none',
    },
    components: {
      Layout: {
        headerBg: palette.container,
        headerHeight: 56,
        headerPadding: '0 18px',
        siderBg: isDark ? '#201e1d' : '#ffffff',
        bodyBg: palette.bgLayout,
        footerBg: palette.container,
      },
      Menu: {
        // 浅色侧栏（theme='light'）
        itemBg: 'transparent',
        subMenuItemBg: 'transparent',
        itemColor: '#3e3a39',
        itemHoverColor: '#0085d0',
        itemHoverBg: '#f2f7fb',
        itemSelectedBg: '#e6f3fa',
        itemSelectedColor: '#006bae',
        itemActiveBg: '#e6f3fa',
        subMenuItemColor: '#5c5a59',
        subMenuItemSelectedColor: '#006bae',
        subMenuItemSelectedBg: '#e6f3fa',
        subMenuItemHoverColor: '#0085d0',
        subMenuItemHoverBg: '#f2f7fb',
        groupTitleColor: isDark ? 'rgba(255, 255, 255, 0.5)' : '#8a8683',
        // 暗色侧栏（theme='dark'）
        darkItemBg: 'transparent',
        darkSubMenuItemBg: 'transparent',
        darkItemColor: '#d9d6d3',
        darkItemHoverColor: '#ffffff',
        darkItemHoverBg: 'rgba(255,255,255,0.08)',
        darkItemSelectedBg: '#0e2c40',
        darkItemSelectedColor: '#66b6e3',
        darkItemActiveBg: '#0e2c40',
        darkSubMenuItemColor: 'rgba(255,255,255,0.82)',
        darkSubMenuItemSelectedColor: '#66b6e3',
        darkSubMenuItemSelectedBg: '#0e2c40',
        darkSubMenuItemHoverColor: '#ffffff',
        darkSubMenuItemHoverBg: 'rgba(255,255,255,0.08)',
      },
      Card: {
        borderRadiusLG: 6,
        colorBorderSecondary: palette.borderSecondary,
        boxShadowTertiary: 'none',
      },
      Button: {
        borderRadius: 4,
        borderRadiusLG: 4,
        borderRadiusSM: 3,
        controlHeight: 34,
        fontWeight: 500,
        primaryShadow: 'none',
        defaultShadow: 'none',
        dangerShadow: 'none',
      },
      Table: {
        borderRadius: 6,
        borderRadiusLG: 6,
        headerBg: isDark ? '#2a2726' : '#f5f6f6',
        headerColor: isDark ? '#e6e2df' : '#3e3a39',
        headerSplitColor: 'transparent',
        rowHoverBg: isDark ? '#2a2726' : '#f2f9fd',
        borderColor: palette.borderSecondary,
        cellPaddingBlock: 12,
      },
      Input: { borderRadius: 4, controlHeight: 34, colorBorder: palette.border },
      InputNumber: { borderRadius: 4, controlHeight: 34, colorBorder: palette.border },
      Select: { borderRadius: 4, controlHeight: 34, colorBorder: palette.border },
      DatePicker: { borderRadius: 4, controlHeight: 34, colorBorder: palette.border },
      Modal: { borderRadiusLG: 8, contentBg: palette.container, headerBg: palette.container },
      Drawer: { borderRadiusLG: 8 },
      Tabs: { borderRadius: 4, inkBarColor: palette.primary, itemSelectedColor: palette.primary, titleFontSize: 14 },
      Segmented: {
        borderRadius: 4,
        itemSelectedBg: palette.primary,
        itemSelectedColor: '#ffffff',
        itemHoverBg: 'transparent',
        trackBg: isDark ? '#2e2b2a' : '#f0f0f0',
      },
      Tag: { borderRadiusSM: 4 },
      Alert: { borderRadiusLG: 4 },
      Message: { borderRadiusLG: 6 },
      Notification: { borderRadiusLG: 6 },
      Tooltip: { borderRadius: 3 },
      Dropdown: { borderRadiusLG: 6 },
      Pagination: { borderRadius: 4 },
      Checkbox: { borderRadiusSM: 2 },
      Switch: { handleSize: 16, trackHeight: 20 },
      Descriptions: { labelBg: isDark ? '#2a2726' : '#f8f8f8' },
      Collapse: { borderRadiusLG: 6 },
      Progress: { defaultColor: palette.primary },
      Steps: { dotSize: 8 },
    },
  };
}

function getThemeTokens(scheme: ThemeScheme, mode: 'light' | 'dark') {
  const isDark = mode === 'dark';

  // 经典蓝绿主题（默认）
  if (scheme === 'classic') {
    return getClassicTokens(mode);
  }

  // Meta 方案；「Meta 液态玻璃」已下架，不再进入主题分支
  if (scheme === 'meta') {
    return getModernTokens('meta', mode);
  }

  // 原主题（默认）：经典蓝主色 + 中性灰白画布 + 常规实体卡片
  return {
    algorithm: isDark ? theme.darkAlgorithm : theme.defaultAlgorithm,
    token: {
      colorPrimary: isDark ? '#4096ff' : '#1677ff',
      colorInfo: isDark ? '#4096ff' : '#1677ff',
      colorSuccess: isDark ? '#34d399' : '#059669',
      colorWarning: isDark ? '#fbbf24' : '#d97706',
      colorError: isDark ? '#f87171' : '#dc2626',
      borderRadius: 3,
      borderRadiusSM: 2,
      borderRadiusLG: 5,
      fontFamily: SERVHUB_FONT_FAMILY,
      fontSize: 14,
      colorBgBase: isDark ? '#1a2027' : '#ffffff',
      colorTextBase: isDark ? '#e9edf1' : '#1f2937',
      colorBorder: isDark ? '#333c46' : '#d6dbe2',
      colorBgLayout: isDark ? '#0f1318' : '#eceff3',
      colorFillSecondary: isDark ? '#283039' : '#e3e7ec',
      // 输入框 / 轮廓按钮保留 AntD 默认 1px 描边（由组件自身单层绘制）；
      // 其余元素的描边在 restraint-theme.css 里统一清零。
      wireframe: false,
    },
    components: {
      Layout: {
        headerBg: isDark ? '#1a2027' : '#ffffff',
        headerHeight: 60,
        headerPadding: '0 20px',
        siderBg: isDark ? '#151a20' : '#fafbfc',
        bodyBg: isDark ? '#0f1318' : '#eceff3',
        footerBg: isDark ? '#1a2027' : '#ffffff',
      },
      Menu: isDark
        ? {
            darkItemBg: '#151a20',
            darkSubMenuItemBg: '#1a2027',
            darkItemSelectedBg: 'transparent',
            darkItemSelectedColor: '#e9edf1',
            darkItemHoverBg: 'transparent',
            darkItemHoverColor: '#e9edf1',
            darkItemColor: '#e9edf1',
            darkSubMenuItemSelectedColor: '#e9edf1',
            darkSubMenuItemSelectedBg: 'transparent',
            darkSubMenuItemColor: '#9aa4af',
            darkSubMenuItemHoverColor: '#e9edf1',
            darkSubMenuItemHoverBg: 'transparent',
            darkItemActiveBg: 'transparent',
          }
        : {
            itemBg: 'transparent',
            subMenuItemBg: 'transparent',
            /* 克制侧栏：选中靠字重/图标色识别，不铺蓝底 */
            itemSelectedBg: 'transparent',
            itemSelectedColor: '#1f2937',
            itemHoverBg: 'transparent',
            itemHoverColor: '#1f2937',
            itemColor: '#1f2937',
            subMenuItemSelectedColor: '#1f2937',
            subMenuItemSelectedBg: 'transparent',
            subMenuItemColor: '#5f6a76',
            subMenuItemHoverColor: '#1f2937',
            subMenuItemHoverBg: 'transparent',
            itemActiveBg: 'transparent',
            groupTitleColor: '#5f6a76',
          },
      Card: {
        borderRadiusLG: 5,
        borderRadius: 4,
        colorBorderSecondary: isDark ? '#333c46' : '#d6dbe2',
        boxShadowTertiary: 'none',
      },
      Button: {
        borderRadius: 3,
        borderRadiusLG: 4,
        controlHeight: 32,
        fontWeight: 500,
      },
      Table: {
        borderRadius: 3,
        borderRadiusLG: 5,
        headerBg: 'var(--sv-layer-head)',
        headerColor: 'var(--servhub-foreground)',
        rowHoverBg: 'var(--sv-layer-hover)',
        headerSplitColor: 'transparent',
      },
      Input: {
        borderRadius: 3,
        colorBorder: isDark ? '#333c46' : '#d6dbe2',
        controlHeight: 32,
      },
      Select: {
        borderRadius: 3,
        controlHeight: 32,
      },
      DatePicker: {
        borderRadius: 3,
      },
      Modal: {
        borderRadiusLG: 5,
      },
      Drawer: {
        borderRadiusLG: 5,
      },
      Tabs: {
        borderRadius: 3,
      },
      Tag: {
        borderRadiusSM: 2,
      },
    },
  };
}

// 全局 Ant Design 主题
function Root() {
  const { locale } = useI18n();
  const antdLocale = locale === 'en-US' ? enUS : zhCN;
  const mode = useThemeStore((state) => state.mode);
  const scheme = useThemeStore((state) => state.scheme);
  const svgIconsEnabled = useThemeStore((state) => state.svgIconsEnabled);
  const setScheme = useThemeStore((state) => state.setScheme);
  const setSvgIconsEnabled = useThemeStore((state) => state.setSvgIconsEnabled);
  const [themeReady, setThemeReady] = useState(false);

  useEffect(() => {
    document.documentElement.dataset.theme = mode;
  }, [mode]);

  useEffect(() => {
    document.documentElement.dataset.scheme = scheme;
  }, [scheme]);

  // 导航栏 SVG 图标开关：管理员在设置中配置、全员生效；只隐藏左侧菜单图标
  useEffect(() => {
    document.documentElement.dataset.svgIcons = svgIconsEnabled ? 'on' : 'off';
  }, [svgIconsEnabled]);

  useEffect(() => {
    let active = true;
    settingsApi
      .getTheme()
      .then((res) => {
        if (!active) return;
        setScheme(normalizeScheme(res?.scheme));
        // 旧服务端 / 旧数据没有该字段时按开启处理
        setSvgIconsEnabled(res?.svgIconsEnabled !== false);
      })
      .catch(() => {
        // 离线或权限失败时保持本地缓存方案
      })
      .finally(() => {
        if (active) setThemeReady(true);
      });
    return () => {
      active = false;
    };
  }, [setScheme, setSvgIconsEnabled]);

  const themeToken = getThemeTokens(scheme, mode);

  return (
    <ConfigProvider locale={antdLocale} theme={themeToken}>
      <AntdApp notification={{ placement: 'topRight', stack: { threshold: 4 } }}>
        <App />
      </AntdApp>
    </ConfigProvider>
  );
}

// 同浏览器多标签页共用一份登录会话（借用 + 令牌同步 + 一起退出）
installTabSessionSync();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <LocaleProvider>
      <Root />
    </LocaleProvider>
  </React.StrictMode>,
);

// React 首帧绘制后再移除 HTML 内联启动遮罩
// 若文档处于后台标签 / iframe 被判定不可见，rAF 会一直不触发，遮罩就会残留，
// 所以再挂一个定时器兜底，保证嵌入页（如页眉固定的接待台浮窗）也能正常显示。
function dismissBootSplash() {
  const bootSplash = document.getElementById('app-boot-splash');
  if (!bootSplash || bootSplash.classList.contains('is-handing-off')) return;
  bootSplash.classList.add('is-handing-off');
  window.setTimeout(() => bootSplash.remove(), 480);
}

window.requestAnimationFrame(() => {
  window.requestAnimationFrame(dismissBootSplash);
});
window.setTimeout(dismissBootSplash, 1200);
