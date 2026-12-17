import { useCallback, useEffect, useMemo, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { Button, Checkbox, Form, Input, Typography, Alert, Grid, Tooltip } from 'antd';
import { LockOutlined, UserOutlined, ApartmentOutlined, QuestionCircleOutlined } from '@ant-design/icons';
import { useAuthStore } from '../stores/auth';
import { settingsApi, tenantsApi } from '../api';
import { DEFAULT_NAVIGATION_SETTINGS } from '../navigation/config';
import AgreementModal from '../components/AgreementModal';
import BackgroundMedia from '../components/BackgroundMedia';
import ForgotPasswordModal from '../components/ForgotPasswordModal';
import TwoFactorPanel from '../components/TwoFactorPanel';
import StartupLoadingMask, { type StartupStage } from '../components/StartupLoadingMask';
import BrandMark from '../components/BrandMark';
import { useThemeStore } from '../stores/theme';
import type { TwoFactorChallengePayload } from '../api';

const { Title, Text, Paragraph } = Typography;
const { useBreakpoint } = Grid;

export default function Login() {
  const navigate = useNavigate();
  const screens = useBreakpoint();
  const isMobile = !screens.md;
  const { login, isAuthenticated, loading } = useAuthStore();
  const scheme = useThemeStore((state) => state.scheme);
  const isCmcc = scheme === 'cmcc';
  const [form] = Form.useForm<{ username: string; password: string; tenantCode?: string }>();
  /** 多租户模式：显示可选的租户标识输入，帮助定位账号所属租户 */
  const [multiTenant, setMultiTenant] = useState(false);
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
          link.href = value.faviconUrl || value.logoUrl || '';
        }
      })
      .catch(() => undefined)
      .finally(() => setBrandingReady(true));
  }, []);

  // 探测运行模式：multi 才显示租户标识输入（失败默认 single，不影响私有化登录）
  useEffect(() => {
    void tenantsApi
      .mode()
      .then((res) => setMultiTenant(res.multi === true))
      .catch(() => setMultiTenant(false));
  }, []);

  const subtitle = branding.loginSubtitle || '一站式客服与工单数字化管理平台';
  const buttonText = branding.loginButtonText || '登录';
  const backgroundSource = branding.loginBackgroundUrl || '';
  const resourcesReady = documentReady && fontsReady && brandingReady && logoReady && backgroundReady;
  const pageReady = minimumDelayDone && (resourcesReady || fallbackDelayDone);

  useEffect(() => {
    setBackgroundReady(!backgroundSource);
    return undefined;
  }, [backgroundSource]);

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
    setLogoReady(!branding.logoUrl);
  }, [branding.logoUrl, brandingReady]);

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
  const loadingStatus = !documentReady
    ? '正在加载页面资源'
    : !brandingReady
      ? '正在同步企业品牌配置'
      : !fontsReady || !logoReady
        ? '正在准备工作台界面'
        : !backgroundReady
          ? '正在缓冲高清背景视频'
          : '正在建立安全登录环境';
  const loadingDetail = !backgroundReady && backgroundSource
    ? '视频达到稳定播放状态后将自动进入登录页'
    : '正在校验资源完整性，请稍候';

  // 遮罩上的三步状态必须反映真实进度，避免出现“已完成”但其实还在加载的情况
  const startupStage: StartupStage = !documentReady || !brandingReady
    ? 'identity'
    : !fontsReady || !logoReady
      ? 'permission'
      : !backgroundReady
        ? 'warmup'
        : 'done';

  // 品牌区改为中性炭灰渐变：背景不带彩色，玻璃卡片只折射中性明暗；
  // 品牌主色保留在 Logo、按钮、链接与选中态上。
  const defaultBgGradient = useMemo(
    () => 'linear-gradient(135deg, #22272f 0%, #191d23 52%, #101318 100%)',
    [],
  );

  // 缓存 BrandPanel JSX：setAgreed 等状态变化不会触发 BackgroundMedia 重挂
  const brandPanel = useMemo(() => (
    <div
      className={isCmcc ? 'servhub-login-brand' : undefined}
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
      {!isCmcc && (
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
        {branding.logoUrl ? (
          <img
            src={branding.logoUrl}
            alt={branding.brandTitle}
            onLoad={markLogoReady}
            onError={markLogoReady}
            style={{
              height: 64,
              width: 'auto',
              marginBottom: 24,
              filter: isCmcc ? 'none' : 'drop-shadow(0 2px 8px rgba(0,0,0,0.15))',
            }}
          />
        ) : isCmcc ? (
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 22 }}>
            <BrandMark size={64} variant="light" />
          </div>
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
  ), [isMobile, defaultBgGradient, backgroundSource, branding.logoUrl, branding.brandTitle, subtitle, markLogoReady, isCmcc]);

  if (isAuthenticated) {
    return <Navigate to="/" replace />;
  }

  const handleSubmit = async (values: { username: string; password: string; tenantCode?: string }) => {
    if (!agreed) {
      setAgreementOpen(true);
      return;
    }
    setLoginError(null);
    // 兜底：表单值若因浏览器自动填充 / 组件包裹等原因没同步，直接读输入框可见值。
    // 用户看得见的租户标识必须被提交，否则后端始终认为「未指定租户」。
    const domTenantCode = (
      document.querySelector('input[name="servhub-login-tenant"]') as HTMLInputElement | null
    )?.value?.trim();
    const tenantCode = (values.tenantCode?.trim() || domTenantCode || '').trim().toLowerCase();
    // 多租户模式：随请求头与请求体一起提交，登录成功后由服务端下发的真实归属覆盖
    if (multiTenant && tenantCode) {
      sessionStorage.setItem('tenantId', tenantCode);
    } else {
      sessionStorage.removeItem('tenantId');
    }
    try {
      const result = await login(values.username, values.password, tenantCode || undefined);
      // 命中两步验证策略时先不跳转，进入第二步校验
      if (result && typeof result === 'object' && 'twoFactorRequired' in result) {
        setTwoFactor(result as TwoFactorChallengePayload);
        return;
      }
      navigate('/');
    } catch (err: any) {
      const msg = err?.message || '';
      if (msg.includes('多个租户') || (multiTenant && msg.includes('租户'))) {
        // 后端明确要求补租户标识时透出提示；若用户已经填了标识，补一句可操作说明
        setLoginError(
          msg.includes('多个租户') && tenantCode
            ? `${msg}（已填写租户标识仍未生效，请核对租户管理中的短码）`
            : msg,
        );
      } else if (msg.includes('401') || msg.includes('status code 401')) {
        setLoginError('用户名或密码错误');
      } else {
        setLoginError('登录失败，请检查用户名和密码');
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
            {branding.logoUrl && (
              <img
                src={branding.logoUrl}
                alt={branding.brandTitle}
                onLoad={markLogoReady}
                onError={markLogoReady}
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
              {twoFactor ? '安全验证' : '欢迎回来'}
            </Title>
            <Text type="secondary">
              {twoFactor ? '该账号已开启两步验证，请完成校验' : '请输入您的账号信息'}
            </Text>
          </div>
        )}

        {twoFactor ? (
          <TwoFactorPanel
            challenge={twoFactor}
            onCancel={() => { setTwoFactor(null); setLoginError(null); }}
            onDone={() => navigate('/')}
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

        <Form
          form={form}
          layout="vertical"
          onFinish={handleSubmit}
          autoComplete="off"
          size="large"
          style={{ marginTop: 4 }}
        >
          {multiTenant && (
            <Form.Item
              name="tenantCode"
              style={{ marginBottom: 16 }}
              normalize={(v: string) => (v ?? '').trim().toLowerCase()}
            >
              {/* Form.Item 的直接子元素必须是 Input：若套一层 Tooltip，
                  value/onChange 会被注入到 Tooltip 上，输入框里的值永远进不了表单状态。 */}
              <Input
                name="servhub-login-tenant"
                autoComplete="off"
                data-lpignore="true"
                data-1p-ignore="true"
                prefix={<ApartmentOutlined style={{ color: '#bfbfbf' }} />}
                suffix={
                  <Tooltip title="平台主账号填 main（也可用 default / _default / 平台 / 主租户）；租户账号填租户管理里的短码；留空则按用户名自动匹配">
                    <QuestionCircleOutlined style={{ color: '#bfbfbf' }} />
                  </Tooltip>
                }
                placeholder="租户标识（选填，主账号填 main）"
                allowClear
              />
            </Form.Item>
          )}
          <Form.Item
            name="username"
            rules={[{ required: true, message: '请输入用户名' }]}
          >
            <Input
              name="servhub-login-username"
              autoComplete="off"
              data-lpignore="true"
              data-1p-ignore="true"
              prefix={<UserOutlined style={{ color: '#bfbfbf' }} />}
              placeholder="用户名"
            />
          </Form.Item>

          <Form.Item
            name="password"
            rules={[{ required: true, message: '请输入密码' }]}
          >
            <Input.Password
              name="servhub-login-password"
              autoComplete="new-password"
              data-lpignore="true"
              data-1p-ignore="true"
              prefix={<LockOutlined style={{ color: '#bfbfbf' }} />}
              placeholder="密码"
            />
          </Form.Item>

          <Form.Item style={{ marginBottom: 12, marginTop: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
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
                style={{ fontSize: 13 }}
              >
                忘记密码？
              </a>
            </div>
          </Form.Item>
        </Form>
          </>
        )}
      </div>
    </div>
  );

  const defaultCopyright = `© ${new Date().getFullYear()} ${branding.brandTitle || 'ServHub'}. 保留所有权利。`;
  const copyrightText = branding.copyright || defaultCopyright;
  // 启动遮罩的品牌文案保持固定，避免品牌配置异步加载完成时卡片文字跳变
  const bootBrand = '客策 ServHub';

  return (
    <>
      <StartupLoadingMask
        visible={!pageReady}
        brandTitle={bootBrand}
        status={loadingStatus}
        detail={loadingDetail}
        progress={loadingProgress}
        stage={pageReady ? 'done' : startupStage}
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
