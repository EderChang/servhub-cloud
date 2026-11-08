import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import { ConfigProvider, App as AntdApp, theme } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import dayjs from 'dayjs';
import customParseFormat from 'dayjs/plugin/customParseFormat';
import 'dayjs/locale/zh-cn';
import App from './App';
import './styles/design-tokens.css';
import './index.css';
import './styles/app-overrides.css';
import { useThemeStore, normalizeScheme, type ThemeScheme } from './stores/theme';
import { settingsApi } from './api';
import { echartsLightTheme, echartsDarkTheme } from './styles/echarts-theme';
import * as echarts from 'echarts';

dayjs.extend(customParseFormat);
dayjs.locale('zh-cn');

// 注册 ECharts 自定义主题
if (typeof echarts?.registerTheme === 'function') {
  echarts.registerTheme('servhub-light', echartsLightTheme);
  echarts.registerTheme('servhub-dark', echartsDarkTheme);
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
    // Meta：主行动按钮为 100px 胶囊，卡片 20px 大圆角
    radius: { base: 10, sm: 4, lg: 16, btn: 100, card: 20, overlay: 20 },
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

function getThemeTokens(scheme: ThemeScheme, mode: 'light' | 'dark') {
  const isDark = mode === 'dark';

  // meta-glass 与 meta 共用同一套 Meta 配色令牌，差异只在 CSS 玻璃层
  if (scheme === 'meta' || scheme === 'meta-glass') {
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
      borderRadius: 10,
      borderRadiusSM: 6,
      borderRadiusLG: 14,
      fontFamily: SERVHUB_FONT_FAMILY,
      fontSize: 14,
      colorBgBase: isDark ? '#191d23' : '#ffffff',
      colorTextBase: isDark ? '#e9edf1' : '#1f2937',
      colorBorder: isDark ? '#2b3139' : '#e1e4e8',
      colorBgLayout: isDark ? '#101317' : '#f4f5f7',
      colorFillSecondary: isDark ? '#22272e' : '#eceef1',
      wireframe: false,
    },
    components: {
      Layout: {
        headerBg: isDark ? '#191d23' : '#ffffff',
        headerHeight: 60,
        headerPadding: '0 20px',
        siderBg: isDark ? '#13171c' : '#ffffff',
        bodyBg: isDark ? '#101317' : '#f4f5f7',
        footerBg: isDark ? '#191d23' : '#ffffff',
      },
      Menu: isDark
        ? {
            darkItemBg: '#13171c',
            darkSubMenuItemBg: '#191d23',
            darkItemSelectedBg: '#4096ff',
            darkItemSelectedColor: '#ffffff',
            darkItemHoverBg: '#232a32',
            darkItemHoverColor: '#91caff',
            darkItemColor: '#e9edf1',
            darkSubMenuItemSelectedColor: '#ffffff',
            darkSubMenuItemSelectedBg: '#4096ff',
            darkSubMenuItemColor: '#e9edf1',
            darkSubMenuItemHoverColor: '#91caff',
            darkSubMenuItemHoverBg: '#232a32',
            darkItemActiveBg: '#4096ff',
          }
        : {
            itemBg: 'transparent',
            subMenuItemBg: 'transparent',
            /* 选中态仍用主色识别，其余一律中性灰白 */
            itemSelectedBg: '#e6f4ff',
            itemSelectedColor: '#1677ff',
            itemHoverBg: '#f4f5f7',
            itemHoverColor: '#1f2937',
            itemColor: '#1f2937',
            subMenuItemSelectedColor: '#1677ff',
            subMenuItemSelectedBg: '#e6f4ff',
            subMenuItemColor: '#1f2937',
            subMenuItemHoverColor: '#1f2937',
            subMenuItemHoverBg: '#f4f5f7',
            itemActiveBg: '#e6f4ff',
            groupTitleColor: '#5f6a76',
          },
      Card: {
        borderRadiusLG: 14,
        borderRadius: 12,
        colorBorderSecondary: isDark ? '#2b3139' : '#e1e4e8',
        boxShadowTertiary: 'var(--servhub-shadow)',
      },
      Button: {
        borderRadius: 10,
        borderRadiusLG: 12,
        controlHeight: 38,
        fontWeight: 500,
      },
      Table: {
        borderRadius: 10,
        borderRadiusLG: 14,
        headerBg: 'var(--servhub-muted)',
        headerColor: 'var(--servhub-foreground)',
        rowHoverBg: 'var(--servhub-sidebar-accent)',
        headerSplitColor: 'transparent',
      },
      Input: {
        borderRadius: 10,
        colorBorder: isDark ? '#2b3139' : '#e1e4e8',
        controlHeight: 38,
      },
      Select: {
        borderRadius: 10,
        controlHeight: 38,
      },
      DatePicker: {
        borderRadius: 10,
      },
      Modal: {
        borderRadiusLG: 16,
      },
      Drawer: {
        borderRadiusLG: 16,
      },
      Tabs: {
        borderRadius: 10,
      },
      Tag: {
        borderRadiusSM: 6,
      },
    },
  };
}

// 全局 Ant Design 主题
function Root() {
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

  // 全站 SVG 图标开关：由管理员在设置中配置、对所有登录用户（含登录页）生效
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
    <ConfigProvider locale={zhCN} theme={themeToken}>
      <AntdApp notification={{ placement: 'topRight', stack: { threshold: 4 } }}>
        <App />
      </AntdApp>
    </ConfigProvider>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>,
);

// React 首帧绘制后再移除 HTML 内联启动遮罩
window.requestAnimationFrame(() => {
  window.requestAnimationFrame(() => {
    const bootSplash = document.getElementById('app-boot-splash');
    if (!bootSplash) return;
    bootSplash.classList.add('is-handing-off');
    window.setTimeout(() => bootSplash.remove(), 480);
  });
});
