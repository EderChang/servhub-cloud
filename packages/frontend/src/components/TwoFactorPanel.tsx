import { useEffect, useState } from 'react';
import { Alert, Button, Divider, Input, QRCode, Segmented, Space, Spin, Typography, message } from 'antd';
import { ArrowLeftOutlined, KeyOutlined, LockOutlined, MailOutlined, SafetyOutlined } from '@ant-design/icons';
import { authApi, type TwoFactorChallengePayload } from '../api';
import { useAuthStore } from '../stores/auth';

const { Text, Paragraph } = Typography;

type VerifyMode = 'totp' | 'email' | 'recovery';

interface TwoFactorPanelProps {
  challenge: TwoFactorChallengePayload;
  onCancel: () => void;
  onDone: () => void;
}

/**
 * 登录第二步：动态验证码 / 邮箱验证码 / 恢复码。
 * 策略强制但尚未绑定时，先引导扫码绑定（微软、谷歌验证器通用 TOTP）。
 */
export default function TwoFactorPanel({ challenge, onCancel, onDone }: TwoFactorPanelProps) {
  const { completeTwoFactor, confirmTwoFactorBind, loading } = useAuthStore();
  const [stage, setStage] = useState<'verify' | 'bind'>(challenge.stage);
  const [challengeId, setChallengeId] = useState(challenge.challengeId);
  const [mode, setMode] = useState<VerifyMode>('totp');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [emailChallengeId, setEmailChallengeId] = useState<string | null>(null);
  const [emailHint, setEmailHint] = useState(challenge.emailHint);
  const [countdown, setCountdown] = useState(0);
  const [sending, setSending] = useState(false);

  const [bindInfo, setBindInfo] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [bindError, setBindError] = useState<string | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);

  useEffect(() => {
    if (stage !== 'bind' || bindInfo || !challengeId) return undefined;
    let active = true;
    authApi.beginTwoFactorBind(challengeId)
      .then((info) => { if (active) setBindInfo({ secret: info.secret, otpauthUrl: info.otpauthUrl }); })
      .catch((err) => { if (active) setBindError(err instanceof Error ? err.message : '获取绑定信息失败'); });
    return () => { active = false; };
  }, [stage, challengeId, bindInfo]);

  useEffect(() => {
    if (countdown <= 0) return undefined;
    const timer = window.setTimeout(() => setCountdown((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [countdown]);

  const handleVerify = async () => {
    setError(null);
    const targetChallenge = mode === 'email' ? emailChallengeId : challengeId;
    if (!targetChallenge) {
      setError('请先获取邮箱验证码');
      return;
    }
    if (!code.trim()) {
      setError('请输入验证码');
      return;
    }
    try {
      const result = await completeTwoFactor(targetChallenge, code.trim(), mode);
      if (result && typeof result === 'object' && 'twoFactorRequired' in result) {
        setStage('bind');
        setChallengeId(result.challengeId);
        setCode('');
        return;
      }
      onDone();
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : '验证失败，请重试');
      setCode('');
    }
  };

  const sendEmailCode = async () => {
    setSending(true);
    setError(null);
    try {
      const result = await authApi.sendTwoFactorEmailCode(challengeId);
      setEmailChallengeId(result.challengeId);
      setEmailHint(result.emailHint);
      setCountdown(60);
      message.success('验证码已发送，请查收邮箱');
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : '发送失败');
    } finally {
      setSending(false);
    }
  };

  const handleBindConfirm = async () => {
    setBindError(null);
    if (!code.trim()) {
      setBindError('请输入验证器中的 6 位动态码');
      return;
    }
    try {
      const result = await confirmTwoFactorBind(challengeId, code.trim());
      setRecoveryCodes(result.recoveryCodes);
      setCode('');
    } catch (err) {
      setBindError(err instanceof Error && err.message ? err.message : '绑定失败，请核对动态码');
    }
  };

  if (recoveryCodes) {
    return (
      <div>
        <Alert
          type="success"
          showIcon
          message="两步验证已开启"
          description="以下恢复码仅显示一次，请在断网/换手机的紧急情况下使用，每份只能用一次。"
          style={{ marginBottom: 16 }}
        />
        <div className="two-factor-recovery-grid">
          {recoveryCodes.map((item) => <code key={item}>{item}</code>)}
        </div>
        <Button type="primary" block size="large" style={{ marginTop: 16 }} onClick={onDone}>
          我已保存，进入工作台
        </Button>
      </div>
    );
  }

  if (stage === 'bind') {
    return (
      <div>
        <Space direction="vertical" size={4} style={{ marginBottom: 16, display: 'flex' }}>
          <Text strong style={{ fontSize: 16 }}>首次登录需绑定动态验证器</Text>
          <Text type="secondary" style={{ fontSize: 13 }}>
            使用微软 Authenticator、Google Authenticator 或任意 TOTP 应用扫描下方二维码
          </Text>
        </Space>

        {bindError && <Alert type="error" showIcon message={bindError} style={{ marginBottom: 16 }} />}

        {bindInfo ? (
          <>
            <div style={{ display: 'flex', justifyContent: 'center', padding: '4px 0 12px' }}>
              <QRCode value={bindInfo.otpauthUrl} size={168} bordered={false} />
            </div>
            <div style={{ marginBottom: 16 }}>
              <Text type="secondary" style={{ fontSize: 12 }}>无法扫码？手动输入密钥</Text>
              <Paragraph
                copyable={{ text: bindInfo.secret }}
                code
                style={{ margin: '6px 0 0', wordBreak: 'break-all', fontSize: 12 }}
              >
                {bindInfo.secret}
              </Paragraph>
            </div>
            <Input
              size="large"
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
              onPressEnter={handleBindConfirm}
              prefix={<KeyOutlined style={{ color: '#bfbfbf' }} />}
              placeholder="输入验证器中的 6 位动态码"
              maxLength={6}
            />
            <Button
              type="primary"
              block
              size="large"
              loading={loading}
              style={{ marginTop: 16, height: 44 }}
              onClick={handleBindConfirm}
            >
              完成绑定并登录
            </Button>
          </>
        ) : (
          <div style={{ display: 'grid', placeItems: 'center', height: 200 }}>
            {bindError ? <Text type="secondary">无法加载绑定信息，请返回重新登录</Text> : <Spin />}
          </div>
        )}

        <Button type="link" icon={<ArrowLeftOutlined />} onClick={onCancel} style={{ marginTop: 8, paddingLeft: 0 }}>
          返回重新登录
        </Button>
      </div>
    );
  }

  return (
    <div>
      <Space direction="vertical" size={4} style={{ marginBottom: 18, display: 'flex' }}>
        <Text strong style={{ fontSize: 16 }}>
          <SafetyOutlined style={{ marginRight: 8, color: '#0085d0' }} />
          账号已开启两步验证
        </Text>
        <Text type="secondary" style={{ fontSize: 13 }}>请完成安全校验后继续登录</Text>
      </Space>

      {error && <Alert type="error" showIcon message={error} style={{ marginBottom: 16 }} />}

      <Segmented
        block
        value={mode}
        onChange={(value) => { setMode(value as VerifyMode); setCode(''); setError(null); }}
        options={[
          { label: '动态验证码', value: 'totp' },
          { label: '邮箱验证码', value: 'email' },
          { label: '恢复码', value: 'recovery' },
        ]}
        style={{ marginBottom: 16 }}
      />

      {mode === 'email' && (
        <div style={{ marginBottom: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <Text type="secondary" style={{ fontSize: 12 }}>
            {emailChallengeId ? `已发送至 ${emailHint}` : `将发送至 ${emailHint}`}
          </Text>
          <Button size="small" loading={sending} disabled={countdown > 0} onClick={sendEmailCode}>
            {countdown > 0 ? `${countdown} 秒` : '获取验证码'}
          </Button>
        </div>
      )}

      <Input
        size="large"
        value={code}
        onChange={(event) => setCode(event.target.value.replace(/\s/g, '').slice(0, 16))}
        onPressEnter={handleVerify}
        prefix={mode === 'email' ? <MailOutlined style={{ color: '#bfbfbf' }} /> : mode === 'recovery' ? <KeyOutlined style={{ color: '#bfbfbf' }} /> : <LockOutlined style={{ color: '#bfbfbf' }} />}
        placeholder={mode === 'recovery' ? 'XXXXX-XXXXX' : mode === 'email' ? '6 位邮箱验证码' : '6 位动态验证码'}
        autoFocus
      />

      <Button
        type="primary"
        block
        size="large"
        loading={loading}
        style={{ marginTop: 16, height: 44 }}
        onClick={handleVerify}
      >
        验证并登录
      </Button>

      <Divider style={{ margin: '16px 0 8px' }} />
      <Button type="link" icon={<ArrowLeftOutlined />} onClick={onCancel} style={{ paddingLeft: 0 }}>
        返回重新登录
      </Button>
    </div>
  );
}
