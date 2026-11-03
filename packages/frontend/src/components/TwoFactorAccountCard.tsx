import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Button, Card, Descriptions, Input, Modal, QRCode, Segmented, Space, Spin, Tag, Typography, message,
} from 'antd';
import { KeyOutlined, SafetyOutlined } from '@ant-design/icons';
import { authApi, type TwoFactorStatus } from '../api';

const { Text, Paragraph } = Typography;

type SetupMethod = 'totp' | 'email';

/**
 * 个人中心的两步验证入口：绑定 / 更换 / 关闭 / 重置恢复码。
 * 管理员在「设置 - 两步验证」里控制是否允许开启以及哪些角色必须开启。
 */
export default function TwoFactorAccountCard() {
  const [status, setStatus] = useState<TwoFactorStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [setupOpen, setSetupOpen] = useState(false);
  const [method, setMethod] = useState<SetupMethod>('totp');
  const [secret, setSecret] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [emailHint, setEmailHint] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [disableOpen, setDisableOpen] = useState(false);
  const [regenOpen, setRegenOpen] = useState(false);
  const [regenPassword, setRegenPassword] = useState('');
  const [password, setPassword] = useState('');

  const load = useCallback(() => {
    setLoading(true);
    authApi.twoFactorStatus()
      .then(setStatus)
      .catch(() => message.error('两步验证状态加载失败'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load]);

  const openSetup = async (next: SetupMethod) => {
    setError(null);
    setCode('');
    setRecoveryCodes(null);
    setSecret(null);
    setEmailHint('');
    setMethod(next);
    setSetupOpen(true);
    setBusy(true);
    try {
      const result = await authApi.setupTwoFactor(next);
      if (result.method === 'totp') setSecret({ secret: result.secret, otpauthUrl: result.otpauthUrl });
      else setEmailHint(result.emailHint);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : '初始化失败');
    } finally {
      setBusy(false);
    }
  };

  const submitActivate = async () => {
    setError(null);
    if (!code.trim()) {
      setError('请输入验证码');
      return;
    }
    setBusy(true);
    try {
      const result = await authApi.activateTwoFactor(method, code.trim());
      setRecoveryCodes(result.recoveryCodes);
      load();
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : '验证失败，请核对验证码');
    } finally {
      setBusy(false);
    }
  };

  const submitDisable = async () => {
    setBusy(true);
    try {
      await authApi.disableTwoFactor(password);
      message.success('已关闭两步验证');
      setDisableOpen(false);
      setPassword('');
      load();
    } catch (err) {
      message.error(err instanceof Error && err.message ? err.message : '关闭失败');
    } finally {
      setBusy(false);
    }
  };

  const submitRegenerate = async () => {
    setBusy(true);
    try {
      const result = await authApi.regenerateRecoveryCodes(regenPassword);
      setRecoveryCodes(result.recoveryCodes);
      setSetupOpen(true);
      setSecret(null);
      setRegenOpen(false);
      setRegenPassword('');
      load();
    } catch (err) {
      message.error(err instanceof Error && err.message ? err.message : '生成失败');
    } finally {
      setBusy(false);
    }
  };

  const policyDisabled = status?.policy.mode === 'disabled';

  return (
    <Card
      title={<Space><SafetyOutlined />两步验证</Space>}
      style={{ marginTop: 16 }}
      extra={status?.enabled
        ? <Tag color="green">已开启</Tag>
        : <Tag>{policyDisabled ? '管理员已关闭' : status?.required ? '必须开启' : '未开启'}</Tag>}
    >
      <Spin spinning={loading}>
        <Descriptions column={1} size="small" bordered>
          <Descriptions.Item label="状态">
            {status?.enabled ? '已开启' : '未开启'}
            {status?.required && !status.enabled && (
              <Text type="danger" style={{ marginLeft: 8 }}>管理员要求必须开启后才能继续使用</Text>
            )}
          </Descriptions.Item>
          <Descriptions.Item label="验证方式">
            {status?.method === 'totp' ? '验证器动态码（TOTP）' : status?.method === 'email' ? '邮箱验证码' : '-'}
          </Descriptions.Item>
          <Descriptions.Item label="绑定时间">
            {status?.confirmedAt ? new Date(status.confirmedAt).toLocaleString() : '-'}
          </Descriptions.Item>
          <Descriptions.Item label="恢复码剩余">
            {status?.enabled ? `${status.remainingRecoveryCodes} / 8` : '-'}
          </Descriptions.Item>
        </Descriptions>

        {policyDisabled ? (
          <Alert
            style={{ marginTop: 16 }}
            type="info"
            showIcon
            message="管理员已关闭全站两步验证"
            description="如需开启，请联系管理员在「设置 - 两步验证」中把策略改为「可选」。"
          />
        ) : (
          <Space style={{ marginTop: 16 }} wrap>
            {!status?.enabled && (
              <>
                <Button type="primary" onClick={() => openSetup('totp')}>使用验证器开启</Button>
                <Button onClick={() => openSetup('email')} disabled={status?.policy.emailEnabled === false}>
                  使用邮箱验证码开启
                </Button>
              </>
            )}
            {status?.enabled && (
              <>
                <Button onClick={() => openSetup(status.method === 'email' ? 'email' : 'totp')}>更换验证方式</Button>
                <Button onClick={() => setRegenOpen(true)}>重新生成恢复码</Button>
                <Button danger onClick={() => setDisableOpen(true)}>关闭两步验证</Button>
              </>
            )}
          </Space>
        )}
      </Spin>

      <Modal
        title={status?.enabled ? '更换两步验证方式' : '开启两步验证'}
        open={setupOpen}
        onCancel={() => setSetupOpen(false)}
        footer={recoveryCodes
          ? [<Button key="ok" type="primary" onClick={() => { setSetupOpen(false); setRecoveryCodes(null); }}>我已保存</Button>]
          : [
            <Button key="cancel" onClick={() => setSetupOpen(false)}>取消</Button>,
            <Button key="submit" type="primary" loading={busy} onClick={submitActivate}>确认</Button>,
          ]}
      >
        {recoveryCodes ? (
          <>
            <Alert
              type="success"
              showIcon
              message="两步验证已生效"
              description="以下恢复码仅显示一次，请离线保存。每个恢复码只能使用一次。"
              style={{ marginBottom: 16 }}
            />
            <div className="two-factor-recovery-grid">
              {recoveryCodes.map((item) => <code key={item}>{item}</code>)}
            </div>
          </>
        ) : (
          <>
            {error && <Alert type="error" showIcon message={error} style={{ marginBottom: 16 }} />}
            <Segmented
              block
              value={method}
              onChange={(value) => { setSetupOpen(false); void openSetup(value as SetupMethod); }}
              options={[
                { label: '验证器动态码', value: 'totp' },
                { label: '邮箱验证码', value: 'email', disabled: status?.policy.emailEnabled === false },
              ]}
              style={{ marginBottom: 16 }}
            />
            {busy && !secret && !emailHint && <div style={{ display: 'grid', placeItems: 'center', height: 160 }}><Spin /></div>}
            {method === 'totp' && secret && (
              <>
                <Paragraph type="secondary" style={{ fontSize: 12 }}>
                  用微软 Authenticator、Google Authenticator 扫描二维码，或手动输入密钥
                </Paragraph>
                <div style={{ display: 'flex', justifyContent: 'center', paddingBottom: 12 }}>
                  <QRCode value={secret.otpauthUrl} size={168} bordered={false} />
                </div>
                <Paragraph copyable={{ text: secret.secret }} code style={{ fontSize: 12, wordBreak: 'break-all' }}>
                  {secret.secret}
                </Paragraph>
              </>
            )}
            {method === 'email' && emailHint && (
              <Alert
                type="info"
                showIcon
                style={{ marginBottom: 16 }}
                message={`验证码已发送至 ${emailHint}`}
                action={<Button size="small" onClick={() => openSetup('email')}>重新发送</Button>}
              />
            )}
            <Input
              size="large"
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\s/g, '').slice(0, 16))}
              onPressEnter={submitActivate}
              prefix={<KeyOutlined style={{ color: '#bfbfbf' }} />}
              placeholder="输入 6 位验证码"
            />
          </>
        )}
      </Modal>

      <Modal
        title="重新生成恢复码"
        open={regenOpen}
        onCancel={() => setRegenOpen(false)}
        onOk={submitRegenerate}
        confirmLoading={busy}
        okText="生成"
      >
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 16 }}
          message="旧的恢复码会立即失效"
          description="请确认已把新恢复码保存到安全位置。"
        />
        <Input.Password
          autoFocus
          value={regenPassword}
          onChange={(event) => setRegenPassword(event.target.value)}
          placeholder="请输入当前登录密码"
        />
      </Modal>

      <Modal
        title="关闭两步验证"
        open={disableOpen}
        onCancel={() => setDisableOpen(false)}
        onOk={submitDisable}
        confirmLoading={busy}
        okText="确认关闭"
        okButtonProps={{ danger: true }}
      >
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 16 }}
          message="关闭后账号仅凭密码即可登录，安全性会下降"
        />
        <Input.Password
          autoFocus
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          placeholder="请输入当前登录密码"
        />
      </Modal>
    </Card>
  );
}
