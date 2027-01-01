import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { App, Button, Card, Form, Input, Typography, Alert, Result, Spin, Divider, Space } from 'antd';
import { KeyOutlined, LockOutlined, SafetyOutlined, UnlockOutlined } from '@ant-design/icons';
import { licenseApi, type EmergencyLicenseChallenge, type LicenseStatus, settingsApi } from '../api';
import { DEFAULT_NAVIGATION_SETTINGS } from '../navigation/config';
import BackgroundMedia from '../components/BackgroundMedia';
import SupportContact from '../components/SupportContact';
import { withBase } from '../utils/basePath';
import { useI18n } from '../i18n';

interface Branding {
  brandTitle: string;
  browserTitle?: string;
  loginSubtitle?: string;
  loginBackgroundUrl?: string;
  copyright?: string;
}

export default function Activation() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { message } = App.useApp();
  const [form] = Form.useForm<{ code: string }>();
  const [unlockForm] = Form.useForm<{ maintenancePassword: string }>();
  const [status, setStatus] = useState<LicenseStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [activating, setActivating] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [emergencyAvailable, setEmergencyAvailable] = useState(false);
  const [emergencyLoading, setEmergencyLoading] = useState(false);
  const [emergencyActivating, setEmergencyActivating] = useState(false);
  const [emergencyCode, setEmergencyCode] = useState('');
  const [emergencyChallenge, setEmergencyChallenge] = useState<EmergencyLicenseChallenge | null>(null);
  const [brandingReady, setBrandingReady] = useState(false);
  const [backgroundReady, setBackgroundReady] = useState(false);
  const [branding, setBranding] = useState<Branding>({
    ...DEFAULT_NAVIGATION_SETTINGS,
  });

  useEffect(() => {
    void settingsApi
      .publicBranding()
      .then((b) => setBranding((prev) => ({ ...prev, ...b })))
      .catch(() => undefined)
      .finally(() => setBrandingReady(true));
    void checkStatus();
  }, []);

  useEffect(() => {
    document.title = `${t('系统激活')} - ${branding.browserTitle || DEFAULT_NAVIGATION_SETTINGS.browserTitle}`;
  }, [branding.browserTitle, t]);

  const backgroundSource = withBase(branding.loginBackgroundUrl || '');

  useEffect(() => {
    setBackgroundReady(!backgroundSource);
    return undefined;
  }, [backgroundSource]);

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
      message.success(t('系统激活成功！即将跳转登录页'));
      setTimeout(() => navigate('/login', { replace: true }), 1000);
    } catch (e: any) {
      const response = e?.response?.data;
      const errorCode = response?.error?.code || response?.code;
      if (errorCode === 'LICENSE_SERVICE_UNAVAILABLE') {
        setEmergencyAvailable(true);
        void loadEmergencyChallenge();
      }
      const msg =
        response?.error?.message ||
        response?.message ||
        (e?.response?.status >= 500 ? t('激活服务暂时不可用，请确认后端服务已启动后重试') : e?.message) ||
        t('激活失败，请检查激活码是否正确');
      message.error(msg);
    } finally {
      setActivating(false);
    }
  };

  const handleUnlock = async (values: { maintenancePassword: string }) => {
    setUnlocking(true);
    try {
      await licenseApi.unlockConfig(values.maintenancePassword);
      unlockForm.resetFields();
      message.success(t('授权配置锁已解除，正在重新校验系统授权'));
      await checkStatus();
    } catch (error: any) {
      const response = error?.response?.data;
      message.error(response?.error?.message || response?.message || error?.message || t('解锁失败'));
    } finally {
      setUnlocking(false);
    }
  };

  const loadEmergencyChallenge = async () => {
    setEmergencyLoading(true);
    try {
      setEmergencyChallenge(await licenseApi.getEmergencyChallenge());
    } catch {
      message.error(t('无法获取当前安装实例标识，请检查后端服务'));
    } finally {
      setEmergencyLoading(false);
    }
  };

  const handleEmergencyActivate = async () => {
    const code = emergencyCode.trim();
    if (!code) {
      message.warning(t('请输入应急授权码'));
      return;
    }
    setEmergencyActivating(true);
    try {
      const result = await licenseApi.activateEmergency(code);
      message.success(t('应急授权已激活，有效期至 {time}', { time: new Date(result.expiresAt).toLocaleString() }));
      setTimeout(() => navigate('/login', { replace: true }), 1000);
    } catch (e: any) {
      const response = e?.response?.data;
      message.error(response?.error?.message || response?.message || e?.message || t('应急授权激活失败'));
    } finally {
      setEmergencyActivating(false);
    }
  };

  const showLoading = loading || !brandingReady || !backgroundReady;
  const loadingMask = showLoading ? (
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
        <div style={{ marginTop: 14, fontSize: 14 }}>{t('页面加载中...')}</div>
      </div>
    </div>
  ) : null;

  const backgroundLayer = (
    <>
      <BackgroundMedia source={backgroundSource} onReady={() => setBackgroundReady(true)} />
      {backgroundSource && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: 'rgba(0,0,0,0.45)',
            zIndex: 1,
          }}
        />
      )}
    </>
  );

  if (status?.status === 'config_locked') {
    return (
      <div
        className="login-bg"
        style={{
          position: 'relative',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          alignItems: 'center',
          overflow: 'hidden',
          padding: '24px 16px 64px',
        }}
      >
        {loadingMask}
        {backgroundLayer}
        <Card
          style={{ width: 'min(460px, 100%)', boxShadow: '0 8px 32px rgba(0,0,0,0.22)', borderRadius: 12, zIndex: 2 }}
          styles={{ body: { padding: 'clamp(24px, 6vw, 34px)' } }}
        >
          <div style={{ textAlign: 'center', marginBottom: 20 }}>
            <LockOutlined style={{ fontSize: 48, color: '#cf1322', marginBottom: 12 }} />
            <Typography.Title level={3} style={{ marginBottom: 6 }}>{t('授权配置已锁定')}</Typography.Title>
            <Typography.Text type="secondary">
              {t('系统检测到已激活实例的授权服务器配置完整性异常，业务功能已停止。')}
            </Typography.Text>
          </div>
          <Alert
            type="error"
            showIcon
            message={t('需要厂商维护授权')}
            description={t('请先恢复官方部署配置，再输入厂商维护口令解除锁定。连续输错会触发临时冷却。')}
            style={{ marginBottom: 20 }}
          />
          <Form form={unlockForm} layout="vertical" onFinish={handleUnlock} autoComplete="off">
            <Form.Item
              name="maintenancePassword"
              label={t('厂商维护口令')}
              rules={[{ required: true, message: t('请输入厂商维护口令') }, { min: 8, message: t('维护口令格式不正确') }]}
            >
              <Input.Password
                prefix={<UnlockOutlined />}
                size="large"
                maxLength={128}
                autoComplete="new-password"
                placeholder={t('请输入维护口令')}
              />
            </Form.Item>
            <Button type="primary" danger htmlType="submit" size="large" block loading={unlocking}>
              {t('验证并解除锁定')}
            </Button>
          </Form>
          <SupportContact compact style={{ marginTop: 18 }} />
        </Card>
      </div>
    );
  }

  // 授权已过期或撤销
  if (status?.activated && status?.status !== 'active') {
    return (
      <div
        className="login-bg"
        style={{
          position: 'relative',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          alignItems: 'center',
          overflow: 'hidden',
          padding: '24px 16px 64px',
        }}
      >
        {loadingMask}
        {backgroundLayer}
        <Card
          style={{
            width: 'min(440px, 100%)',
            boxShadow: '0 8px 32px rgba(0,0,0,0.22)',
            borderRadius: 12,
            zIndex: 2,
          }}
          styles={{ body: { padding: 'clamp(24px, 6vw, 32px)' } }}
        >
          <Result
            status="warning"
            title={t('授权已失效')}
            subTitle={
              status.status === 'expired'
                ? t('系统授权已到期，请联系管理员续费后重新激活。')
                : t('系统授权已被撤销，请联系管理员获取新的激活码。')
            }
            extra={
              <Button type="primary" onClick={() => setStatus({ activated: false, status: 'none' })}>
                {t('重新激活')}
              </Button>
            }
          />
          <SupportContact compact style={{ marginTop: 8 }} />
        </Card>
      </div>
    );
  }

  const defaultCopyright = `© ${new Date().getFullYear()} ${branding.brandTitle || 'ServHub'}. ${t('保留所有权利。')}`;
  const copyrightText = branding.copyright || defaultCopyright;

  return (
    <div
      className="login-bg"
      style={{
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        alignItems: 'center',
        overflow: 'hidden',
        padding: '24px 16px 64px',
      }}
    >
      {loadingMask}
      {backgroundLayer}
      <Card
        style={{
          width: 'min(460px, 100%)',
          boxShadow: '0 8px 32px rgba(0,0,0,0.22)',
          borderRadius: 12,
          zIndex: 2,
        }}
        styles={{ body: { padding: 'clamp(24px, 6vw, 34px)' } }}
      >
        <div style={{ textAlign: 'center', marginBottom: 24 }}>
          <SafetyOutlined style={{ fontSize: 48, color: '#0085d0', marginBottom: 12 }} />
          <Typography.Title level={3} style={{ marginBottom: 6, lineHeight: 1.3 }}>
            {t('系统激活')}
          </Typography.Title>
          <Typography.Text type="secondary" style={{ display: 'block', lineHeight: 1.7, textWrap: 'balance' }}>
            {status?.edition === 'free'
              ? t('输入商业授权激活码即可升级席位上限并解锁 OEM 贴牌；不激活也可直接返回登录页使用免费版（免费版与商业授权版都会采集实例、设备与使用者基础信息回传授权服务器）')
              : t('请输入从管理员处获取的激活码以继续使用')}
          </Typography.Text>
        </div>

        {status?.edition === 'free' && (
          <Alert
            type="success"
            showIcon
            message={t('当前为开源免费版（{limit} 个有效账号以内永久免费）', { limit: status.freeSeatLimit ?? 10 })}
            description={
              status.clientKeyConfigured === false
                ? t('免费版不含 OEM 贴牌。激活商业授权需要 Client Key 与激活码：请管理员登录后到「系统设置 → 授权管理」同时填写 Client Key 与激活码完成激活。')
                : t('免费版不含 OEM 贴牌：品牌标题、登录页主副标题、浏览器标签页名称与页脚版权固定为系统默认。商业授权按激活码席位上限放行，并解锁 OEM 贴牌。')
            }
            style={{ marginBottom: 16 }}
          />
        )}

        <Alert
          type="info"
          showIcon
          message={<span style={{ whiteSpace: 'nowrap' }}>{t('激活码格式：XXXX-XXXX-XXXX-XXXX')}</span>}
          description={
            <span style={{ lineHeight: 1.7 }}>
              {t('如未获取激活码或需开通商业授权，请联系授权方：')}
              <span style={{ whiteSpace: 'nowrap' }}>{t('微信 unknownuser0726 / 电话 18848275667')}</span>
            </span>
          }
          style={{ marginBottom: 20 }}
        />

        <Form form={form} layout="vertical" onFinish={handleActivate} autoComplete="off">
          <Form.Item
            name="code"
            label={t('激活码')}
            rules={[
              { required: true, message: t('请输入激活码') },
              { min: 4, message: t('激活码格式不正确') },
            ]}
          >
            <Input
              prefix={<KeyOutlined />}
              placeholder={t('如：ABCD-1234-EFGH-5678')}
              size="large"
              maxLength={100}
              style={{
                textTransform: 'uppercase',
                letterSpacing: '0.04em',
                fontSize: 15,
              }}
            />
          </Form.Item>

          <Form.Item style={{ marginBottom: 8 }}>
            <Button type="primary" htmlType="submit" size="large" block loading={activating}>
              {t('激活系统')}
            </Button>
          </Form.Item>

          <div style={{ textAlign: 'center' }}>
            <Typography.Text type="secondary" style={{ fontSize: 12, lineHeight: 1.6 }}>
              <span style={{ whiteSpace: 'nowrap' }}>{t('已在管理后台激活？')}</span>{' '}
              <a onClick={checkStatus} style={{ cursor: 'pointer', whiteSpace: 'nowrap' }} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}>
                {t('刷新状态')}
              </a>
            </Typography.Text>
          </div>

          {status?.edition === 'free' && (
            <Button
              type="link"
              block
              style={{ marginTop: 8 }}
              onClick={() => navigate('/login', { replace: true })}
            >
              {t('暂不激活，返回登录页使用免费版')}
            </Button>
          )}
        </Form>

        {emergencyAvailable && (
          <div>
            <Divider plain style={{ margin: '20px 0 16px' }}>
              {t('应急离线授权')}
            </Divider>
            <Alert
              type="warning"
              showIcon
              message={t('仅在授权服务器网络不可达时使用')}
              description={t('应急码绑定当前安装实例、只能兑换一次，兑换成功后有效 7 天。授权服务器可达时系统会拒绝兑换。')}
              style={{ marginBottom: 16 }}
            />
            <Space direction="vertical" size={12} style={{ width: '100%' }}>
              <div>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {t('当前安装实例 ID')}
                </Typography.Text>
                <div
                  style={{
                    marginTop: 4,
                    padding: '8px 10px',
                    background: 'var(--servhub-fill)',
                    borderRadius: 6,
                  }}
                >
                  {emergencyLoading ? (
                    <Spin size="small" />
                  ) : emergencyChallenge ? (
                    <Typography.Text copyable={{ text: emergencyChallenge.installationId }} code>
                      {emergencyChallenge.installationId}
                    </Typography.Text>
                  ) : (
                    <Button type="link" size="small" onClick={loadEmergencyChallenge} style={{ padding: 0 }}>
                      {t('获取安装实例 ID')}
                    </Button>
                  )}
                </div>
              </div>
              <Input.TextArea
                value={emergencyCode}
                onChange={(event) => setEmergencyCode(event.target.value)}
                placeholder={t('粘贴以 EMG1. 开头的应急授权码')}
                autoSize={{ minRows: 3, maxRows: 6 }}
                maxLength={4096}
              />
              <Button
                block
                danger
                loading={emergencyActivating}
                disabled={!emergencyChallenge}
                onClick={handleEmergencyActivate}
              >
                {t('激活 7 天应急授权')}
              </Button>
            </Space>
          </div>
        )}
        <SupportContact compact style={{ marginTop: 18 }} />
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
          color: backgroundSource ? 'rgba(255,255,255,0.7)' : 'rgba(0,0,0,0.45)',
          background: backgroundSource ? 'rgba(0,0,0,0.3)' : '#fafafa',
          borderTop: '1px solid rgba(0,0,0,0.06)',
          zIndex: 10,
        }}
      >
        <span style={{ lineHeight: 1.5 }}>{copyrightText}</span>
      </footer>
    </div>
  );
}
