import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Card, Form, Input, Typography, Alert, Result, Spin, message } from 'antd';
import { KeyOutlined, SafetyOutlined } from '@ant-design/icons';
import { licenseApi, type LicenseStatus, settingsApi } from '../api';
import { DEFAULT_NAVIGATION_SETTINGS } from '../navigation/config';

interface Branding {
  brandTitle: string;
  browserTitle?: string;
  loginSubtitle?: string;
  loginBackgroundUrl?: string;
  copyright?: string;
}

export default function Activation() {
  const navigate = useNavigate();
  const [form] = Form.useForm<{ code: string }>();
  const [status, setStatus] = useState<LicenseStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [activating, setActivating] = useState(false);
  const [branding, setBranding] = useState<Branding>({
    ...DEFAULT_NAVIGATION_SETTINGS,
  });

  useEffect(() => {
    settingsApi.publicBranding()
      .then((b) => setBranding((prev) => ({ ...prev, ...b })))
      .catch(() => undefined);
    document.title = '系统激活 - ' + (branding.browserTitle || DEFAULT_NAVIGATION_SETTINGS.browserTitle);
    checkStatus();
  }, []);

  const checkStatus = async () => {
    try {
      const s = await licenseApi.getStatus();
      setStatus(s);
      if (s.activated && s.status === 'active') {
        navigate('/login', { replace: true });
      }
    } catch {
      setStatus({ activated: false, status: 'none' });
    } finally {
      setLoading(false);
    }
  };

  const handleActivate = async (values: { code: string }) => {
    setActivating(true);
    try {
      await licenseApi.activate(values.code);
      message.success('系统激活成功！即将跳转登录页');
      setTimeout(() => navigate('/login', { replace: true }), 1000);
    } catch (e: any) {
      const msg = e?.response?.data?.message || e?.message || '激活失败，请检查激活码是否正确';
      message.error(msg);
    } finally {
      setActivating(false);
    }
  };

  if (loading) {
    return (
      <div className="login-bg">
        <Spin size="large" />
      </div>
    );
  }

  const bgImage = branding.loginBackgroundUrl;
  const bgStyle: React.CSSProperties = bgImage
    ? { backgroundImage: `url(${bgImage})`, backgroundSize: 'cover', backgroundPosition: 'center' }
    : {};

  // 授权已过期或撤销
  if (status?.activated && status?.status !== 'active') {
    return (
      <div className="login-bg" style={{ ...bgStyle, display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center' }}>
        {bgImage && <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 1 }} />}
        <Card
          style={{ width: 420, boxShadow: '0 8px 32px rgba(0,0,0,0.22)', borderRadius: 12, zIndex: 2 }}
          bodyStyle={{ padding: '32px 32px 24px' }}
        >
          <Result
            status="warning"
            title="授权已失效"
            subTitle={
              status.status === 'expired'
                ? '系统授权已到期，请联系管理员续费后重新激活。'
                : '系统授权已被撤销，请联系管理员获取新的激活码。'
            }
            extra={
              <Button type="primary" onClick={() => setStatus({ activated: false, status: 'none' })}>
                重新激活
              </Button>
            }
          />
        </Card>
      </div>
    );
  }

  const defaultCopyright = `© ${new Date().getFullYear()} ${branding.brandTitle || 'ServHub'}. 保留所有权利。`;
  const copyrightText = branding.copyright || defaultCopyright;

  return (
    <div className="login-bg" style={{ ...bgStyle, display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center' }}>
      {bgImage && <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 1 }} />}
      <Card
        style={{ width: 420, boxShadow: '0 8px 32px rgba(0,0,0,0.22)', borderRadius: 12, zIndex: 2 }}
        bodyStyle={{ padding: '32px 32px 24px' }}
      >
        <div style={{ textAlign: 'center', marginBottom: 24 }}>
          <SafetyOutlined style={{ fontSize: 48, color: '#1677ff', marginBottom: 12 }} />
          <Typography.Title level={3} style={{ marginBottom: 4 }}>
            系统激活
          </Typography.Title>
          <Typography.Text type="secondary">
            请输入从管理员处获取的激活码以继续使用
          </Typography.Text>
        </div>

        <Alert
          type="info"
          showIcon
          message="激活码格式：XXXX-XXXX-XXXX-XXXX"
          description="如未获取激活码，请联系系统管理员：EderChang@outlook.com"
          style={{ marginBottom: 20 }}
        />

        <Form
          form={form}
          layout="vertical"
          onFinish={handleActivate}
          autoComplete="off"
        >
          <Form.Item
            name="code"
            label="激活码"
            rules={[
              { required: true, message: '请输入激活码' },
              { min: 4, message: '激活码格式不正确' },
            ]}
          >
            <Input
              prefix={<KeyOutlined />}
              placeholder="如：ABCD-1234-EFGH-5678"
              size="large"
              maxLength={100}
              style={{ textTransform: 'uppercase' }}
            />
          </Form.Item>

          <Form.Item style={{ marginBottom: 8 }}>
            <Button
              type="primary"
              htmlType="submit"
              size="large"
              block
              loading={activating}
            >
              激活系统
            </Button>
          </Form.Item>

          <div style={{ textAlign: 'center' }}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              已在管理后台激活？<a onClick={checkStatus} style={{ cursor: 'pointer' }}>刷新状态</a>
            </Typography.Text>
          </div>
        </Form>
      </Card>
      <footer
        style={{
          position: 'fixed',
          bottom: 0,
          left: 0,
          right: 0,
          padding: '8px 16px',
          textAlign: 'center',
          fontSize: 12,
          color: bgImage ? 'rgba(255,255,255,0.7)' : 'rgba(0,0,0,0.45)',
          background: bgImage ? 'rgba(0,0,0,0.3)' : '#fafafa',
          borderTop: '1px solid rgba(0,0,0,0.06)',
          zIndex: 10,
        }}
      >
        {copyrightText}
      </footer>
    </div>
  );
}
