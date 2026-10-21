import { Link } from 'react-router-dom';
import { Button, Result } from 'antd';
import { useEffect, useState } from 'react';
import { settingsApi } from '../api';

export default function NotFound() {
  const [copyright, setCopyright] = useState('');
  const [brandTitle, setBrandTitle] = useState('客策 ServHub 客服一体化平台');

  useEffect(() => {
    settingsApi.publicBranding()
      .then((b) => {
        setBrandTitle(b.brandTitle || '客策 ServHub 客服一体化平台');
        setCopyright(b.copyright || '');
      })
      .catch(() => undefined);
  }, []);

  const copyrightText = copyright || `© ${new Date().getFullYear()} ${brandTitle}. 保留所有权利。`;

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
      <Result
        status="404"
        title="404"
        subTitle="抱歉, 您访问的页面不存在。"
        extra={
          <Link to="/operations">
            <Button type="primary">返回首页</Button>
          </Link>
        }
      />
      <footer style={{ position: 'fixed', bottom: 0, left: 0, right: 0, padding: '8px 16px', textAlign: 'center', fontSize: 12, color: 'var(--servhub-muted-foreground)', background: 'var(--servhub-fill-soft)', borderTop: '1px solid var(--servhub-divider)' }}>
        {copyrightText}
      </footer>
    </div>
  );
}
