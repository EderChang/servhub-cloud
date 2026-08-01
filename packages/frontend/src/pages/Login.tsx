import { useEffect, useMemo, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { Button, Checkbox, Form, Input, Typography, Alert, Grid, Spin } from 'antd';
import { LockOutlined, UserOutlined } from '@ant-design/icons';
import { useAuthStore } from '../stores/auth';
import { settingsApi } from '../api';
import { DEFAULT_NAVIGATION_SETTINGS } from '../navigation/config';
import AgreementModal from '../components/AgreementModal';
import BackgroundMedia from '../components/BackgroundMedia';

const { Title, Text, Paragraph } = Typography;
const { useBreakpoint } = Grid;

export default function Login() {
  const navigate = useNavigate();
  const screens = useBreakpoint();
  const isMobile = !screens.md;
  const { login, isAuthenticated, loading } = useAuthStore();
  const [form] = Form.useForm<{ username: string; password: string }>();
  const [branding, setBranding] = useState(DEFAULT_NAVIGATION_SETTINGS);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [agreementOpen, setAgreementOpen] = useState(false);
  const [brandingReady, setBrandingReady] = useState(false);
  const [backgroundReady, setBackgroundReady] = useState(false);

  useEffect(() => {
    void settingsApi.publicBranding()
      .then((value) => {
        const browserTitle = value.browserTitle || value.brandTitle || DEFAULT_NAVIGATION_SETTINGS.browserTitle || '';
        setBranding((prev) => ({ ...prev, ...value, browserTitle }));
        document.title = browserTitle;
        if (value.faviconUrl || value.logoUrl) {
          let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
          if (!link) {
            link = document.createElement('link');
            link.rel = 'icon';
            document.head.appendChild(link);
          }
          link.href = value.faviconUrl || value.logoUrl || '';
        }
      })
      .catch(() => undefined)
      .finally(() => setBrandingReady(true));
  }, []);

  const subtitle = branding.loginSubtitle || '一站式客服与工单数字化管理平台';
  const buttonText = branding.loginButtonText || '登录';
  const backgroundSource = branding.loginBackgroundUrl || '';
  const pageReady = brandingReady && backgroundReady;

  useEffect(() => {
    setBackgroundReady(!backgroundSource);
    if (!backgroundSource) return undefined;
    const fallback = window.setTimeout(() => setBackgroundReady(true), 10_000);
    return () => window.clearTimeout(fallback);
  }, [backgroundSource]);

  const defaultBgGradient = useMemo(
    () => 'linear-gradient(135deg, #1677ff 0%, #0958d9 50%, #003eb3 100%)',
    [],
  );

  if (isAuthenticated) {
    return <Navigate to="/dashboard" replace />;
  }

  const handleSubmit = async (values: { username: string; password: string }) => {
    if (!agreed) {
      setAgreementOpen(true);
      return;
    }
    setLoginError(null);
    try {
      await login(values.username, values.password);
      navigate('/');
    } catch (err: any) {
      const msg = err?.message || '';
      if (msg.includes('401') || msg.includes('status code 401')) {
        setLoginError('用户名或密码错误');
      } else {
        setLoginError('登录失败，请检查用户名和密码');
      }
    }
  };

  const BrandPanel = ({ onBackgroundReady }: { onBackgroundReady: () => void }) => (
    <div
      style={{
        position: 'relative',
        flex: isMobile ? '0 0 auto' : '1 1 50%',
        minHeight: isMobile ? 220 : '100vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '48px 40px',
        background: defaultBgGradient,
        overflow: 'hidden',
      }}
    >
      <BackgroundMedia source={backgroundSource} onReady={onBackgroundReady} />

      <div
        style={{
          position: 'absolute',
          inset: 0,
          background: 'rgba(0,0,0,0.45)',
          zIndex: 1,
        }}
      />

      <div
        style={{
          position: 'relative',
          zIndex: 2,
          textAlign: 'center',
          maxWidth: 440,
          color: '#fff',
        }}
      >
        {branding.logoUrl && (
          <img
            src={branding.logoUrl}
            alt={branding.brandTitle}
            style={{
              height: 64,
              width: 'auto',
              marginBottom: 24,
              filter: 'drop-shadow(0 2px 8px rgba(0,0,0,0.15))',
            }}
          />
        )}

        <Title
          level={isMobile ? 2 : 1}
          style={{
            color: '#fff',
            marginBottom: 12,
            fontWeight: 700,
            letterSpacing: 0.5,
            textShadow: '0 2px 12px rgba(0,0,0,0.2)',
          }}
        >
          {branding.brandTitle}
        </Title>

        {subtitle && (
          <Paragraph
            style={{
              color: 'rgba(255,255,255,0.82)',
              fontSize: isMobile ? 15 : 17,
              marginBottom: 0,
              lineHeight: 1.7,
              textShadow: '0 1px 6px rgba(0,0,0,0.15)',
            }}
          >
            {subtitle}
          </Paragraph>
        )}
      </div>
    </div>
  );

  const LoginFormPanel = () => (
    <div
      style={{
        flex: isMobile ? '0 0 auto' : '1 1 50%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: isMobile ? '32px 24px' : '48px',
        background: '#fff',
        minHeight: isMobile ? 0 : '100vh',
      }}
    >
      <div style={{ width: '100%', maxWidth: 400 }}>
        {isMobile && (
          <div style={{ textAlign: 'center', marginBottom: 28 }}>
            {branding.logoUrl && (
              <img
                src={branding.logoUrl}
                alt={branding.brandTitle}
                style={{ height: 48, marginBottom: 12 }}
              />
            )}
            <Title level={3} style={{ marginBottom: 4 }}>
              {branding.brandTitle}
            </Title>
            {subtitle && (
              <Text type="secondary" style={{ fontSize: 14 }}>
                {subtitle}
              </Text>
            )}
          </div>
        )}

        {!isMobile && (
          <div style={{ marginBottom: 28 }}>
            <Title level={4} style={{ marginBottom: 4 }}>
              欢迎回来
            </Title>
            <Text type="secondary">请输入您的账号信息</Text>
          </div>
        )}

        {loginError && (
          <Alert
            type="error"
            showIcon
            message={loginError}
            style={{ marginBottom: 20 }}
            closable
            onClose={() => setLoginError(null)}
          />
        )}

        <Form
          form={form}
          layout="vertical"
          onFinish={handleSubmit}
          autoComplete="off"
          size="large"
          style={{ marginTop: 4 }}
        >
          <Form.Item
            name="username"
            rules={[{ required: true, message: '请输入用户名' }]}
          >
            <Input
              prefix={<UserOutlined style={{ color: '#bfbfbf' }} />}
              placeholder="用户名"
            />
          </Form.Item>

          <Form.Item
            name="password"
            rules={[{ required: true, message: '请输入密码' }]}
          >
            <Input.Password
              prefix={<LockOutlined style={{ color: '#bfbfbf' }} />}
              placeholder="密码"
            />
          </Form.Item>

          <Form.Item style={{ marginBottom: 12, marginTop: 8 }}>
            <Checkbox
              checked={agreed}
              onChange={(e) => setAgreed(e.target.checked)}
            >
              我已阅读并同意
              <a
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setAgreementOpen(true);
                }}
                style={{ marginLeft: 4 }}
              >
                《用户使用协议》《隐私政策》《版权声明》
              </a>
            </Checkbox>
          </Form.Item>
          <Form.Item style={{ marginBottom: 0 }}>
            <Button
              type="primary"
              htmlType="submit"
              size="large"
              block
              loading={loading}
              disabled={!agreed}
              style={{ height: 44, borderRadius: 8, fontWeight: 500 }}
            >
              {buttonText}
            </Button>
          </Form.Item>
        </Form>
      </div>
    </div>
  );

  const defaultCopyright = `© ${new Date().getFullYear()} ${branding.brandTitle || 'ServHub'}. 保留所有权利。`;
  const copyrightText = branding.copyright || defaultCopyright;

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        minHeight: '100vh',
        background: '#fff',
      }}
    >
      <div
        style={{
          display: 'flex',
          flexDirection: isMobile ? 'column' : 'row',
          flex: 1,
        }}
      >
        {!pageReady && (
          <div
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 9999,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: '#0a0a0a',
            }}
          >
            <div style={{ textAlign: 'center', color: '#fff' }}>
              <Spin size="large" />
              <div style={{ marginTop: 14, fontSize: 14 }}>页面加载中...</div>
            </div>
          </div>
        )}
        <BrandPanel onBackgroundReady={() => setBackgroundReady(true)} />
        <LoginFormPanel />
      </div>
      <footer
        style={{
          padding: '8px 16px',
          textAlign: 'center',
          fontSize: 12,
          color: 'rgba(0, 0, 0, 0.45)',
          background: '#fafafa',
          borderTop: '1px solid #f0f0f0',
        }}
      >
        {copyrightText}
      </footer>
      <AgreementModal
        open={agreementOpen}
        onClose={() => setAgreementOpen(false)}
        onAgree={() => {
          setAgreed(true);
          setAgreementOpen(false);
        }}
        version={branding.agreementVersion}
        userAgreementContent={branding.userAgreementContent}
        privacyPolicyContent={branding.privacyPolicyContent}
        copyrightStatementContent={branding.copyrightStatementContent}
      />
    </div>
  );
}
