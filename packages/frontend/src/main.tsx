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
  'meta' | 'starbucks',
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
      bgBase: '#ffffff', text: '#1c1e21', border: '#ced0d4',
      headerBg: '#ffffff', siderBg: '#ffffff', bodyBg: '#f1f4f7', footerBg: '#ffffff',
      menuSelected: '#0064e0', menuHover: '#e5f1fd', menuHoverColor: '#0457cb', menuItem: '#1c1e21', menuSub: '#f1f4f7',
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
  starbucks: {
    light: {
      primary: '#00754a', info: '#006241', success: '#00754a', warning: '#fbbc05', error: '#c82014',
      bgBase: '#f2f0eb', text: 'rgba(0, 0, 0, 0.87)', border: '#ded9d0',
      headerBg: '#ffffff', siderBg: '#1e3932', bodyBg: '#f2f0eb', footerBg: '#ffffff',
      menuSelected: '#00754a', menuHover: '#2b5148', menuHoverColor: '#d4e9e2', menuItem: 'rgba(255, 255, 255, 0.9)', menuSub: '#1e3932',
    },
    dark: {
      primary: '#2f9e6f', info: '#4db58a', success: '#39b37f', warning: '#fbbc05', error: '#c82014',
      bgBase: '#16211d', text: '#f2efe9', border: '#35473f',
      headerBg: '#223330', siderBg: '#121b18', bodyBg: '#16211d', footerBg: '#223330',
      menuSelected: '#2f9e6f', menuHover: '#1f3b33', menuHoverColor: '#a8d9c4', menuItem: '#e6e2da', menuSub: '#1f3b33',
    },
    // 50px 全胶囊按钮 + 12px 卡片，Starbucks 的标志性圆角
    radius: { base: 10, sm: 6, lg: 14, btn: 50, card: 12, overlay: 16 },
  },
};

function getModernTokens(scheme: 'meta' | 'starbucks', mode: 'light' | 'dark') {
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

  if (scheme === 'meta' || scheme === 'starbucks') {
    return getModernTokens(scheme, mode);
  }

  if (scheme === 'current') {
    return {
      algorithm: isDark ? theme.darkAlgorithm : theme.defaultAlgorithm,
      token: {
        colorPrimary: isDark ? '#fc2c50' : '#4285f4',
        colorInfo: isDark ? '#0065fd' : '#4285f4',
        colorSuccess: '#34a853',
        colorWarning: '#fbbc05',
        colorError: isDark ? '#ef4444' : '#ea4335',
        borderRadius: 8,
        borderRadiusSM: 4,
        borderRadiusLG: 12,
        fontFamily: SERVHUB_FONT_FAMILY,
        fontSize: 14,
        colorBgBase: isDark ? '#161616' : '#ffffff',
        colorTextBase: isDark ? '#eff1f4' : '#0e1115',
        colorBorder: isDark ? '#2a2a2a' : '#ebebeb',
      },
      components: {
        Layout: {
          headerBg: isDark ? '#1d1d1c' : '#ffffff',
          headerHeight: 56,
          headerPadding: '0 16px',
          siderBg: isDark ? '#171717' : '#f0f6ff',
          bodyBg: isDark ? '#161616' : '#f5f5f5',
          footerBg: isDark ? '#1d1d1c' : '#ffffff',
        },
        Menu: {
          darkItemBg: isDark ? '#171717' : '#f0f6ff',
          darkSubMenuItemBg: isDark ? '#1d1d1c' : '#e6effd',
          darkItemSelectedBg: isDark ? '#0065fd' : '#4285f4',
          darkItemSelectedColor: '#ffffff',
          darkItemHoverBg: isDark ? '#2a2a2a' : '#dbeafe',
          darkItemHoverColor: isDark ? '#eff1f4' : '#003e8f',
          darkItemColor: isDark ? '#e5e5e5' : '#0e1115',
          darkSubMenuItemSelectedColor: '#ffffff',
          darkSubMenuItemSelectedBg: isDark ? '#0065fd' : '#4285f4',
          darkSubMenuItemColor: isDark ? '#eff1f4' : '#0e1115',
          darkSubMenuItemHoverColor: isDark ? '#eff1f4' : '#003e8f',
          darkSubMenuItemHoverBg: isDark ? '#2a2a2a' : '#dbeafe',
          darkItemActiveBg: isDark ? '#1a3c7e' : '#2563eb',
        },
        Card: {
          borderRadiusLG: 12,
          borderRadius: 12,
          colorBorderSecondary: isDark ? '#2a2a2a' : '#ebebeb',
        },
        Button: {
          borderRadius: 8,
          borderRadiusLG: 12,
        },
        Table: {
          borderRadius: 8,
          borderRadiusLG: 12,
          headerBg: 'var(--servhub-muted)',
          headerColor: 'var(--servhub-foreground)',
          rowHoverBg: 'var(--servhub-sidebar-accent)',
        },
        Input: {
          borderRadius: 8,
          colorBorder: isDark ? '#404040' : '#e2e3e4',
        },
        Select: {
          borderRadius: 8,
        },
        DatePicker: {
          borderRadius: 8,
        },
        Modal: {
          borderRadiusLG: 16,
        },
        Drawer: {
          borderRadiusLG: 16,
        },
        Tabs: {
          borderRadius: 8,
        },
        Tag: {
          borderRadiusSM: 4,
        },
      },
    };
  }

  // original — 经典 Ant Design 风格
  return {
    algorithm: isDark ? theme.darkAlgorithm : theme.defaultAlgorithm,
    token: {
      colorPrimary: '#1677ff',
      colorInfo: '#1677ff',
      colorSuccess: '#52c41a',
      colorWarning: '#faad14',
      colorError: '#f5222d',
      borderRadius: 6,
      borderRadiusSM: 4,
      borderRadiusLG: 8,
      fontFamily: SERVHUB_FONT_FAMILY,
      fontSize: 14,
      colorBgBase: isDark ? '#141414' : '#ffffff',
      colorTextBase: isDark ? 'rgba(255, 255, 255, 0.85)' : 'rgba(0, 0, 0, 0.88)',
      colorBorder: isDark ? '#424242' : '#d9d9d9',
    },
    components: {
      Layout: {
        headerBg: isDark ? '#141414' : '#ffffff',
        headerHeight: 56,
        headerPadding: '0 16px',
        siderBg: '#001529',
        bodyBg: isDark ? '#000000' : '#f0f2f5',
        footerBg: isDark ? '#141414' : '#ffffff',
      },
      Menu: {
        darkItemBg: '#001529',
        darkSubMenuItemBg: '#000c17',
        darkItemSelectedBg: '#1677ff',
        darkItemSelectedColor: '#ffffff',
        darkItemHoverBg: '#1890ff',
        darkItemHoverColor: '#ffffff',
        // 原主题侧边栏是近黑的 #001529：白字用 0.85 不透明度时
        // 实际落在 #d9d9d9 附近，14px 常规字重下会显得发灰、笔画薄。
        // 提到 0.92 并显式指定子项/分组标题（antd 默认值未定义会继承到更弱的色），
        // 保证菜单在任何层级都有足够对比度。
        darkItemColor: 'rgba(255, 255, 255, 0.92)',
        darkGroupTitleColor: 'rgba(255, 255, 255, 0.92)',
        darkSubMenuItemColor: 'rgba(255, 255, 255, 0.92)',
        darkSubMenuItemSelectedColor: '#ffffff',
        darkSubMenuItemSelectedBg: '#1677ff',
        darkSubMenuItemHoverColor: '#ffffff',
        darkSubMenuItemHoverBg: '#000c17',
        darkItemActiveBg: '#1677ff',
      },
      Card: {
        borderRadiusLG: 8,
        borderRadius: 6,
        colorBorderSecondary: isDark ? '#303030' : '#f0f0f0',
      },
      Button: {
        borderRadius: 6,
        borderRadiusLG: 8,
      },
      Table: {
        borderRadius: 6,
        borderRadiusLG: 8,
        headerBg: isDark ? '#1d1d1d' : '#fafafa',
        headerColor: isDark ? 'rgba(255, 255, 255, 0.85)' : 'rgba(0, 0, 0, 0.88)',
        rowHoverBg: isDark ? '#1f1f1f' : '#fafafa',
      },
      Input: {
        borderRadius: 6,
        colorBorder: isDark ? '#424242' : '#d9d9d9',
      },
      Select: {
        borderRadius: 6,
      },
      DatePicker: {
        borderRadius: 6,
      },
      Modal: {
        borderRadiusLG: 8,
      },
      Drawer: {
        borderRadiusLG: 8,
      },
      Tabs: {
        borderRadius: 6,
      },
      Tag: {
        borderRadiusSM: 4,
      },
    },
  };
}

// 全局 Ant Design 主题
function Root() {
  const mode = useThemeStore((state) => state.mode);
  const scheme = useThemeStore((state) => state.scheme);
  const setScheme = useThemeStore((state) => state.setScheme);
  const [themeReady, setThemeReady] = useState(false);

  useEffect(() => {
    document.documentElement.dataset.theme = mode;
  }, [mode]);

  useEffect(() => {
    document.documentElement.dataset.scheme = scheme;
  }, [scheme]);

  useEffect(() => {
    let active = true;
    settingsApi
      .getTheme()
      .then((res) => {
        if (!active) return;
        setScheme(normalizeScheme(res?.scheme));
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
  }, [setScheme]);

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
