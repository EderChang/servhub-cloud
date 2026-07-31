import { Link } from 'react-router-dom';
import { Button, Result } from 'antd';

export default function NotFound() {
  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
      <Result
        status="404"
        title="404"
        subTitle="抱歉, 您访问的页面不存在。"
        extra={
          <Link to="/dashboard">
            <Button type="primary">返回首页</Button>
          </Link>
        }
      />
      <footer style={{ position: 'fixed', bottom: 0, left: 0, right: 0, padding: '8px 16px', textAlign: 'center', fontSize: 12, color: 'rgba(0,0,0,0.45)', background: '#fafafa', borderTop: '1px solid #f0f0f0' }}>
        © {new Date().getFullYear()} ServHub. 保留所有权利。
      </footer>
    </div>
  );
}
