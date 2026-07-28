import React, { useEffect } from 'react';
import ReactDOM from 'react-dom/client';
import { ConfigProvider, App as AntdApp, theme } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import App from './App';
import './index.css';
import { useThemeStore } from './stores/theme';

dayjs.locale('zh-cn');

// 全局 Ant Design 主题
function Root() {
  const mode = useThemeStore((state) => state.mode);

  useEffect(() => {
    document.documentElement.dataset.theme = mode;
  }, [mode]);

  const themeToken = {
    algorithm: mode === 'dark' ? theme.darkAlgorithm : theme.defaultAlgorithm,
    token: {
      colorPrimary: '#1677ff',
      borderRadius: 6,
    },
    components: {
      Layout: {
        headerBg: mode === 'dark' ? '#141414' : '#ffffff',
        headerHeight: 56,
        headerPadding: '0 16px',
        siderBg: '#001529',
        bodyBg: mode === 'dark' ? '#000000' : '#f5f5f5',
      },
      Menu: {
        darkItemBg: '#001529',
        darkSubMenuItemBg: '#000c17',
      },
    },
  };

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
