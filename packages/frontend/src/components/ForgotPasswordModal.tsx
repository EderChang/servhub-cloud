import { useEffect, useState } from 'react';
import { Alert, Button, Form, Input, Modal, Result, Space, Steps, Typography, message } from 'antd';
import { LockOutlined, MailOutlined, SafetyOutlined, UserOutlined } from '@ant-design/icons';
import { authApi } from '../api';
import { useI18n } from '../i18n';

const { Text } = Typography;

interface ForgotPasswordModalProps {
  open: boolean;
  onCancel: () => void;
  /** 登录页已填的用户名，打开弹窗时带过去省一次输入 */
  defaultAccount?: string;
}

/**
 * 忘记密码：邮箱验证码自助重置。
 * 管理员后台重置走用户管理里的「重置密码」，两条路径互不依赖。
 */
export default function ForgotPasswordModal({ open, onCancel, defaultAccount }: ForgotPasswordModalProps) {
  const { t } = useI18n();
  const [form] = Form.useForm();
  const [step, setStep] = useState(0);
  const [loading, setLoading] = useState(false);
  const [account, setAccount] = useState('');
  const [emailReady, setEmailReady] = useState(true);
  const [countdown, setCountdown] = useState(0);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!open) return;
    setStep(0);
    setDone(false);
    setCountdown(0);
    form.setFieldsValue({ account: defaultAccount ?? '', code: '', newPassword: '', confirmPassword: '' });
  }, [open, defaultAccount]);

  useEffect(() => {
    if (countdown <= 0) return undefined;
    const timer = window.setTimeout(() => setCountdown((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [countdown]);

  const sendCode = async () => {
    const value = String(form.getFieldValue('account') ?? account ?? '').trim();
    if (!value) {
      message.warning(t('请先填写用户名或注册邮箱'));
      return;
    }
    setLoading(true);
    try {
      const result = await authApi.forgotPassword(value);
      setAccount(value);
      const ready = result.emailReady !== false;
      setEmailReady(ready);
      if (!ready) {
        // 未启用 SMTP 时停留在第一步，避免用户进到输入验证码的无效页面
        setStep(0);
        setCountdown(0);
        message.warning(t('当前未配置邮件服务，验证码无法发出，请联系管理员重置密码'));
        return;
      }
      setStep(1);
      setCountdown(60);
      message.success(result.message || t('验证码已发送，请查收邮件'));
    } catch (error) {
      message.error(error instanceof Error && error.message ? error.message : t('发送失败，请稍后重试'));
    } finally {
      setLoading(false);
    }
  };

  const submitReset = async () => {
    const values = await form.validateFields(['code', 'newPassword', 'confirmPassword']);
    if (values.newPassword !== values.confirmPassword) {
      message.error(t('两次输入的新密码不一致'));
      return;
    }
    setLoading(true);
    try {
      await authApi.resetPassword({ account, code: String(values.code).trim(), newPassword: values.newPassword });
      setDone(true);
    } catch (error) {
      message.error(error instanceof Error && error.message ? error.message : t('重置失败，请检查验证码'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      open={open}
      onCancel={onCancel}
      title={<Space><SafetyOutlined />{t('找回登录密码')}</Space>}
      width={460}
      footer={done
        ? [<Button key="close" type="primary" onClick={onCancel}>{t('返回登录')}</Button>]
        : [
          <Button key="cancel" onClick={onCancel}>{t('取消')}</Button>,
          step === 0
            ? <Button key="send" type="primary" loading={loading} onClick={sendCode}>{t('发送验证码')}</Button>
            : <Button key="submit" type="primary" loading={loading} onClick={submitReset}>{t('重置密码')}</Button>,
        ]}
    >
      {done ? (
        <Result
          status="success"
          title={t('密码已重置')}
          subTitle={t('请使用新密码重新登录，原登录会话已全部失效。')}
        />
      ) : (
        <>
          <Steps
            size="small"
            current={step}
            style={{ marginBottom: 20 }}
            items={[{ title: t('验证账号') }, { title: t('设置新密码') }]}
          />
          <Form form={form} layout="vertical">
            {step === 0 && (
              <>
                <Form.Item
                  label={t('用户名或注册邮箱')}
                  name="account"
                  rules={[{ required: true, message: t('请输入用户名或注册邮箱') }]}
                  extra={t('验证码会发送到该账号绑定的邮箱，未绑定邮箱的账号请联系管理员重置')}
                >
                  <Input size="large" prefix={<UserOutlined />} placeholder={t('admin 或 admin@example.com')} />
                </Form.Item>
                {!emailReady && (
                  <Alert
                    type="warning"
                    showIcon
                    message={t('当前未配置邮件服务')}
                    description={t('系统还没有启用 SMTP，验证码无法发出。请联系管理员在「设置 - 邮件服务」中启用，或由管理员在用户管理中直接重置密码。')}
                  />
                )}
              </>
            )}

            {step === 1 && (
              <>
                <Alert
                  type="info"
                  showIcon
                  style={{ marginBottom: 16 }}
                  message={t('验证码已发送至 {account} 绑定的邮箱', { account })}
                />
                <Form.Item
                  label={t('邮箱验证码')}
                  name="code"
                  rules={[{ required: true, message: t('请输入邮箱验证码') }]}
                >
                  <Input size="large" prefix={<MailOutlined />} placeholder={t('6 位数字验证码')} maxLength={8} />
                </Form.Item>
                <Form.Item
                  label={t('新密码')}
                  name="newPassword"
                  rules={[{ required: true, min: 8, message: t('新密码至少 8 位') }]}
                >
                  <Input.Password size="large" prefix={<LockOutlined />} placeholder={t('至少 8 位')} />
                </Form.Item>
                <Form.Item
                  label={t('确认新密码')}
                  name="confirmPassword"
                  rules={[{ required: true, message: t('请再次输入新密码') }]}
                >
                  <Input.Password size="large" prefix={<LockOutlined />} placeholder={t('再次输入新密码')} />
                </Form.Item>
                <Space size={12}>
                  <Button size="small" disabled={countdown > 0} onClick={sendCode}>
                    {countdown > 0 ? t('{seconds} 秒后可重发', { seconds: countdown }) : t('重新发送验证码')}
                  </Button>
                  <Text type="secondary" style={{ fontSize: 12 }}>{t('验证码 10 分钟内有效')}</Text>
                </Space>
              </>
            )}
          </Form>
        </>
      )}
    </Modal>
  );
}
