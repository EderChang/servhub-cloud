import { useCallback, useEffect, useMemo, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { Button, Checkbox, Dropdown, Form, Input, Typography, Alert, Grid } from 'antd';
import { GlobalOutlined, LockOutlined, UserOutlined } from '@ant-design/icons';
import { useAuthStore } from '../stores/auth';
import { settingsApi } from '../api';
import { DEFAULT_NAVIGATION_SETTINGS } from '../navigation/config';
import AgreementModal from '../components/AgreementModal';
import BackgroundMedia from '../components/BackgroundMedia';
import ForgotPasswordModal from '../components/ForgotPasswordModal';
import TwoFactorPanel from '../components/TwoFactorPanel';
import StartupLoadingMask from '../components/StartupLoadingMask';
import { useThemeStore } from '../stores/theme';
import type { TwoFactorChallengePayload } from '../api';
import { withBase } from '../utils/basePath';
import { LOCALE_OPTIONS, useI18n } from '../i18n';

const { Title, Text, Paragraph } = Typography;
const { useBreakpoint } = Grid;

export default function Login() {
  const { locale, setLocale, t } = useI18n();
  const navigate = useNavigate();
  const postLoginPath = () =>
    sessionStorage.getItem('passwordChangeRequired') === '1' ? '/profile?forceChange=1' : '/';
  const screens = useBreakpoint();
  const isMobile = !screens.md;
  const { login, isAuthenticated, loading } = useAuthStore();
  const scheme = useThemeStore((state) => state.scheme);
  const isClassic = scheme === 'classic';
  const [form] = Form.useForm<{ username: string; password: string }>();
  const [branding, setBranding] = useState(DEFAULT_NAVIGATION_SETTINGS);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [agreementOpen, setAgreementOpen] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [twoFactor, setTwoFactor] = useState<TwoFactorChallengePayload | null>(null);
  const [brandingReady, setBrandingReady] = useState(false);
  const [backgroundReady, setBackgroundReady] = useState(false);
  const [documentReady, setDocumentReady] = useState(document.readyState === 'complete');
  const [fontsReady, setFontsReady] = useState(false);
  const [logoReady, setLogoReady] = useState(false);
  const [minimumDelayDone, setMinimumDelayDone] = useState(false);
  const [fallbackDelayDone, setFallbackDelayDone] = useState(false);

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
          link.href = withBase(value.faviconUrl || value.logoUrl || '');
        }
      })
      .catch(() => undefined)
      .finally(() => setBrandingReady(true));
  }, []);

  const subtitle = branding.loginSubtitle ? t(branding.loginSubtitle) : t('一站式项目管理与团队协作平台');
  const buttonText = branding.loginButtonText && branding.loginButtonText !== '登录' ? branding.loginButtonText : t('登录');
  const backgroundSource = withBase(branding.loginBackgroundUrl || '');
  // 登录页 Logo 独立于页眉 Logo：未单独配置时一律使用品牌包白色反白版（白字+绿桥），
  // 避免页眉上传彩色 Logo 后登录页深色背景上观感发暗。
  const customLoginLogo = (branding.loginLogoUrl ?? '').trim();
  const usingDefaultLogo = !customLoginLogo;
  const visualLogoUrl = customLoginLogo || '/brand/logo-reverse.png';
  const resourcesReady = documentReady && fontsReady && brandingReady && logoReady && backgroundReady;
  const pageReady = minimumDelayDone && (resourcesReady || fallbackDelayDone);

  useEffect(() => {
    // 经典蓝绿主题的品牌区为整面蓝色渐变，不加载背景视频/图片，直接就绪
    setBackgroundReady(isClassic || !backgroundSource);
    return undefined;
  }, [backgroundSource, isClassic]);

  useEffect(() => {
    if (document.readyState === 'complete') {
      setDocumentReady(true);
      return undefined;
    }
    const handleLoad = () => setDocumentReady(true);
    window.addEventListener('load', handleLoad, { once: true });
    return () => window.removeEventListener('load', handleLoad);
  }, []);

  useEffect(() => {
    let active = true;
    const fontSet = document.fonts;
    if (!fontSet) {
      setFontsReady(true);
      return undefined;
    }
    void fontSet.ready.finally(() => {
      if (active) setFontsReady(true);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!brandingReady) return;
    // 登录页始终渲染一个 Logo 图（默认反白版或自定义登录 Logo），
    // 就绪标记交给 img 的 onLoad/onError，这里无需提前置 true。
    setLogoReady(!visualLogoUrl);
  }, [visualLogoUrl, brandingReady]);

  useEffect(() => {
    const timer = window.setTimeout(() => setMinimumDelayDone(true), 900);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    // Slow or unsupported media must never leave the full-screen startup mask
    // blocking the login form indefinitely.
    const timer = window.setTimeout(() => setFallbackDelayDone(true), 5_000);
    return () => window.clearTimeout(timer);
  }, []);

  const markLogoReady = useCallback(() => setLogoReady(true), []);

  const readyCount = [documentReady, fontsReady, brandingReady, logoReady, backgroundReady]
    .filter(Boolean).length;
  const loadingProgress = pageReady ? 100 : Math.min(96, 11 + readyCount * 17);

  // 品牌区改为中性炭灰渐变：背景不带彩色，玻璃卡片只折射中性明暗；
  // 品牌主色保留在 Logo、按钮、链接与选中态上。
  const defaultBgGradient = useMemo(
    () => 'linear-gradient(135deg, #22272f 0%, #191d23 52%, #101318 100%)',
    [],
  );

  // 缓存 BrandPanel JSX：setAgreed 等状态变化不会触发 BackgroundMedia 重挂
  const brandPanel = useMemo(() => (
    <div
      className={isClassic ? 'servhub-login-brand' : undefined}
      style={{
        position: 'relative',
        flex: isMobile ? '0 0 auto' : '1 1 50%',
        minHeight: isMobile ? 220 : 0,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '48px 40px',
        background: defaultBgGradient,
        overflow: 'hidden',
      }}
    >
      {!isClassic && (
        <>
          <BackgroundMedia source={backgroundSource} onReady={() => setBackgroundReady(true)} />

          <div
            style={{
              position: 'absolute',
              inset: 0,
              background: 'rgba(0,0,0,0.45)',
              zIndex: 1,
            }}
          />

          {/* 装饰光斑：提升品牌区的现代层次感 */}
          <div
            aria-hidden
            style={{
              position: 'absolute',
              inset: 0,
              zIndex: 1,
              overflow: 'hidden',
              pointerEvents: 'none',
            }}
          >
            <div style={{ position: 'absolute', width: 280, height: 280, right: -60, top: -60, borderRadius: '50%', background: 'rgba(255,255,255,0.16)', filter: 'blur(8px)' }} />
            <div style={{ position: 'absolute', width: 200, height: 200, left: -40, bottom: -50, borderRadius: '50%', background: 'rgba(255,255,255,0.12)', filter: 'blur(6px)' }} />
            <div style={{ position: 'absolute', width: 120, height: 120, right: 40, bottom: 60, borderRadius: '50%', border: '1px solid rgba(255,255,255,0.25)' }} />
          </div>
        </>
      )}

      <div
        style={{
          position: 'relative',
          zIndex: 2,
          textAlign: 'center',
          maxWidth: 440,
          color: '#fff',
        }}
      >
        {visualLogoUrl ? (
          <img
            src={withBase(visualLogoUrl)}
            alt={branding.brandTitle}
            onLoad={markLogoReady}
            onError={markLogoReady}
            style={{
              // 横向字标按高度缩放：44px 高时宽约 176px，视觉比例更协调
              height: isMobile ? 38 : 44,
              width: 'auto',
              maxWidth: '100%',
              marginBottom: 20,
              // 默认字标即白色反白版无需处理；自定义登录 Logo 加轻微阴影保证可读性
              filter: usingDefaultLogo
                ? 'none'
                : isClassic
                  ? 'none'
                  : 'drop-shadow(0 2px 8px rgba(0,0,0,0.15))',
            }}
          />
        ) : null}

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
  ), [isMobile, defaultBgGradient, backgroundSource, visualLogoUrl, usingDefaultLogo, branding.brandTitle, subtitle, markLogoReady, isClassic]);

  if (isAuthenticated) {
    return <Navigate to="/" replace />;
  }

  const handleSubmit = async (values: { username: string; password: string }) => {
    if (!agreed) {
      setAgreementOpen(true);
      return;
    }
    setLoginError(null);
    try {
      const result = await login(values.username, values.password);
      // 命中两步验证策略时先不跳转，进入第二步校验
      if (result && typeof result === 'object' && 'twoFactorRequired' in result) {
        setTwoFactor(result as TwoFactorChallengePayload);
        return;
      }
      navigate(postLoginPath());
    } catch (err: any) {
      const msg = err?.message || '';
      if (msg.includes('401') || msg.includes('status code 401') || msg.includes('用户名或密码错误')) {
        setLoginError(t('用户名或密码错误'));
      } else if (msg.includes('登录失败次数过多')) {
        setLoginError(msg.includes('登录失败次数过多') && locale === 'en-US' ? t('登录失败次数过多，请稍后再试') : msg);
      } else {
        setLoginError(msg || t('登录失败，请检查用户名和密码'));
      }
    }
  };

  // 注意：这里必须是「JSX 变量」而不是内部定义的组件。
  // 若写成 const LoginFormPanel = () => (...)，每次父组件重渲染都会产生新的组件类型，
  // React 会卸载并重建整棵子树 —— 输入框失焦、已输入的验证码被清空，
  // 表现为「密码打着打着光标跳出去」「两步验证码要输好几遍」。
  const loginFormPanel = (
    <div
      className="servhub-login-panel"
      style={{
        flex: isMobile ? '0 0 auto' : '1 1 50%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: isMobile ? '32px 24px' : '48px',
        background: 'var(--servhub-surface, #fff)',
        minHeight: 0,
        overflowY: isMobile ? 'visible' : 'auto',
      }}
    >
      <div className="servhub-glass-panel servhub-login-card" style={{ width: '100%', maxWidth: 400 }}>
        {isMobile && (
          <div style={{ textAlign: 'center', marginBottom: 28 }}>
            {/* 白色卡片上用彩色 Logo：优先独立登录 Logo，未配置则跟随页眉 Logo */}
            {(customLoginLogo || branding.logoUrl) && (
              <img
                src={withBase(customLoginLogo || branding.logoUrl)}
                alt={branding.brandTitle}
                onLoad={markLogoReady}
                onError={markLogoReady}
                style={{ height: 36, width: 'auto', maxWidth: '100%', marginBottom: 12 }}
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
              {twoFactor ? t('安全验证') : t('欢迎回来')}
            </Title>
            <Text type="secondary">
              {twoFactor ? t('该账号已开启两步验证，请完成校验') : t('请输入您的账号信息')}
            </Text>
          </div>
        )}

        {twoFactor ? (
          <TwoFactorPanel
            challenge={twoFactor}
            onCancel={() => { setTwoFactor(null); setLoginError(null); }}
            onDone={() => navigate(postLoginPath())}
          />
        ) : (
          <>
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

        {branding.loginDemoHint?.trim() && branding.loginShowDefaultHint !== false && (
          <Alert
            type="info"
            showIcon
            message={t('演示账号')}
            description={
              <span style={{ whiteSpace: 'pre-wrap' }}>
                {locale === 'en-US'
                  ? branding.loginDemoHint.replace(/用户名：/g, 'Username: ').replace(/密码：/g, 'Password: ')
                  : branding.loginDemoHint}
              </span>
            }
            style={{ marginBottom: 18 }}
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
            rules={[{ required: true, message: t('请输入用户名') }]}
          >
            <Input
              name="servhub-login-username"
              autoComplete="off"
              data-lpignore="true"
              data-1p-ignore="true"
              prefix={<UserOutlined style={{ color: '#bfbfbf' }} />}
              placeholder={t('用户名')}
            />
          </Form.Item>

          <Form.Item
            name="password"
            rules={[{ required: true, message: t('请输入密码') }]}
          >
            <Input.Password
              name="servhub-login-password"
              autoComplete="new-password"
              data-lpignore="true"
              data-1p-ignore="true"
              prefix={<LockOutlined style={{ color: '#bfbfbf' }} />}
              placeholder={t('密码')}
            />
          </Form.Item>

          <Form.Item style={{ marginBottom: 12, marginTop: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <Checkbox
                checked={agreed}
                onChange={(e) => setAgreed(e.target.checked)}
              >
                {t('我已阅读并同意')}
                <a
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setAgreementOpen(true);
                  }}
                  style={{ marginLeft: 4 }} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
                >
                  {t('《用户使用协议》《隐私政策》《版权声明》')}
                </a>
              </Checkbox>
            </div>
          </Form.Item>
          <Form.Item style={{ marginBottom: 0 }}>
            <Button
              type="primary"
              htmlType="submit"
              size="large"
              block
              loading={loading}
              disabled={!agreed}
              style={{ height: 44, borderRadius: 10, fontWeight: 500 }}
            >
              {buttonText}
            </Button>
            <div style={{ marginTop: 12, textAlign: 'right' }}>
              <a
                onClick={(e) => { e.preventDefault(); setForgotOpen(true); }}
                style={{ fontSize: 13 }} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
              >
                {t('忘记密码？')}
              </a>
            </div>
          </Form.Item>
        </Form>
          </>
        )}
      </div>
    </div>
  );

  const defaultCopyright = `© ${new Date().getFullYear()} ${branding.brandTitle || 'ServHub'}. ${t('保留所有权利。')}`;
  const copyrightText = (branding.copyright || defaultCopyright).replace(/保留所有权利。/g, t('保留所有权利。'));

  return (
    <>
      <div style={{ position: 'fixed', top: 14, right: 16, zIndex: 40 }}>
        <Dropdown
          trigger={['click']}
          menu={{
            selectedKeys: [locale],
            items: LOCALE_OPTIONS.map((option) => ({
              key: option.value,
              label: option.value === 'zh-CN' ? '简体中文' : option.label,
              onClick: () => setLocale(option.value),
            })),
          }}
        >
          <Button size="small" icon={<GlobalOutlined />} aria-label={t('切换语言')} style={{ background: 'var(--servhub-surface, #fff)' }}>
            {locale === 'en-US' ? 'English' : '简体中文'}
          </Button>
        </Dropdown>
      </div>
      <StartupLoadingMask
        visible={!pageReady}
        status={pageReady ? '' : t('正在加载…')}
        progress={loadingProgress}
      />
      <div
      className={`servhub-login-page ${pageReady ? 'is-ready' : 'is-preparing'}`}
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: isMobile ? 'auto' : '100vh',
        minHeight: isMobile ? '100vh' : 0,
        overflow: isMobile ? 'visible' : 'hidden',
        background: 'var(--servhub-surface, #fff)',
      }}
    >
      <div
        style={{
          display: 'flex',
          flexDirection: isMobile ? 'column' : 'row',
          flex: 1,
          minHeight: 0,
          overflow: isMobile ? 'visible' : 'hidden',
        }}
      >
        {brandPanel}
        {loginFormPanel}
      </div>
      <footer
        style={{
          padding: '8px 16px',
          textAlign: 'center',
          fontSize: 12,
          color: 'var(--servhub-muted-foreground, rgba(0, 0, 0, 0.45))',
          background: 'var(--servhub-fill-soft, #fafafa)',
          borderTop: '1px solid var(--servhub-divider, #f0f0f0)',
          flexShrink: 0,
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
      <ForgotPasswordModal
        open={forgotOpen}
        onCancel={() => setForgotOpen(false)}
        defaultAccount={String(form.getFieldValue('username') ?? '')}
      />
      </div>
    </>
  );
}
