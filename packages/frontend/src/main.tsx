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
import { useThemeStore, type ThemeScheme } from './stores/theme';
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

function getThemeTokens(scheme: ThemeScheme, mode: 'light' | 'dark') {
  const isDark = mode === 'dark';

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
        fontFamily:
          "'PingFang SC', 'Microsoft YaHei', 'Hiragino Sans GB', 'WenQuanYi Micro Hei', 'Helvetica Neue', Arial, sans-serif",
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
      fontFamily:
        "'PingFang SC', 'Microsoft YaHei', 'Hiragino Sans GB', 'WenQuanYi Micro Hei', 'Helvetica Neue', Arial, sans-serif",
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
        darkItemColor: 'rgba(255, 255, 255, 0.85)',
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
        const serverScheme = res?.scheme === 'current' ? 'current' : 'original';
        setScheme(serverScheme);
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
