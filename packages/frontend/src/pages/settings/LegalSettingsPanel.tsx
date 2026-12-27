import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, Button, Form, Input, Space, Spin, Typography, message } from 'antd';
import { ReloadOutlined, SaveOutlined } from '@ant-design/icons';
import { licenseApi, settingsApi, type NavigationSettings } from '../../api';
import { normalizeNavigationSettings } from '../../navigation/config';
import {
  DEFAULT_AGREEMENT_VERSION,
  DEFAULT_COPYRIGHT_STATEMENT_CONTENT,
  DEFAULT_PRIVACY_POLICY_CONTENT,
  DEFAULT_USER_AGREEMENT_CONTENT,
} from '../../components/AgreementModal';
import HelpTip from '../../components/HelpTip';

const { Text, Title } = Typography;

interface LegalFormValues {
  agreementVersion: string;
  userAgreementContent: string;
  privacyPolicyContent: string;
  copyrightStatementContent: string;
}

export default function LegalSettingsPanel() {
  const navigate = useNavigate();
  const [form] = Form.useForm<LegalFormValues>();
  const [config, setConfig] = useState<NavigationSettings | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [legalLocked, setLegalLocked] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const next = normalizeNavigationSettings(await settingsApi.getNavigation());
      setConfig(next);
      form.setFieldsValue({
        agreementVersion: next.agreementVersion || DEFAULT_AGREEMENT_VERSION,
        userAgreementContent: next.userAgreementContent || DEFAULT_USER_AGREEMENT_CONTENT,
        privacyPolicyContent: next.privacyPolicyContent || DEFAULT_PRIVACY_POLICY_CONTENT,
        copyrightStatementContent:
          next.copyrightStatementContent || DEFAULT_COPYRIGHT_STATEMENT_CONTENT,
      });
    } catch (error) {
      const err = error as { message?: string };
      message.error(err.message || '协议配置加载失败');
    } finally {
      setLoading(false);
    }
  }, [form]);

  useEffect(() => {
    void load();
    void licenseApi
      .getStatus()
      .then((status) => setLegalLocked(status.oemAllowed === false || status.edition === 'free'))
      .catch(() => setLegalLocked(false));
  }, [load]);

  const save = async () => {
    if (!config) return;
    if (legalLocked) {
      message.warning('免费版不允许修改用户协议、隐私政策与版权声明，请激活商业授权后再编辑');
      return;
    }
    const values = await form.validateFields();
    setSaving(true);
    try {
      const saved = await settingsApi.updateNavigation({
        ...config,
        agreementVersion: values.agreementVersion.trim(),
        userAgreementContent: values.userAgreementContent.trim(),
        privacyPolicyContent: values.privacyPolicyContent.trim(),
        copyrightStatementContent: values.copyrightStatementContent.trim(),
      });
      setConfig(normalizeNavigationSettings(saved));
      message.success('协议内容已保存，登录页刷新后生效');
    } catch (error) {
      const err = error as { message?: string };
      message.error(err.message || '协议内容保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Spin spinning={loading}>
      <div style={{ maxWidth: 980 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginBottom: 12 }}>
          <div>
            <Title level={5} style={{ margin: 0, display: 'inline-flex', alignItems: 'center' }}>
              登录协议管理
              <HelpTip title="修改登录页展示的用户协议、隐私政策和版权声明。用户直接在登录页勾选同意，点击协议名称可查看这里的完整内容。" />
            </Title>
          </div>
          <Space>
            <Button icon={<ReloadOutlined />} onClick={() => void load()}>重新加载</Button>
            <Button
              type="primary"
              icon={<SaveOutlined />}
              loading={saving}
              disabled={legalLocked}
              onClick={() => void save()}
            >
              保存协议
            </Button>
          </Space>
        </div>

        {legalLocked && (
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 14 }}
            message="免费版不允许修改用户协议、隐私政策与版权声明"
            description="开源免费版的协议版本、用户协议、隐私政策与版权声明固定为系统默认内容，不可修改、删除或替换；激活商业授权后可自定义并保存。"
            action={
              <Button type="link" size="small" onClick={() => navigate('/activate')}>
                去激活
              </Button>
            }
          />
        )}

        <Form form={form} layout="vertical" disabled={legalLocked}>
          <Form.Item
            name="agreementVersion"
            label="协议版本日期"
            rules={[{ required: true, message: '请输入协议版本日期' }]}
          >
            <Input maxLength={40} placeholder="例如：2026-08-01" style={{ maxWidth: 260 }} />
          </Form.Item>
          <Form.Item
            name="userAgreementContent"
            label="用户使用协议"
            rules={[{ required: true, message: '请输入用户使用协议' }]}
          >
            <Input.TextArea rows={12} maxLength={200000} showCount />
          </Form.Item>
          <Form.Item
            name="privacyPolicyContent"
            label="隐私政策"
            rules={[{ required: true, message: '请输入隐私政策' }]}
          >
            <Input.TextArea rows={12} maxLength={200000} showCount />
          </Form.Item>
          <Form.Item
            name="copyrightStatementContent"
            label="版权声明"
            rules={[{ required: true, message: '请输入版权声明' }]}
          >
            <Input.TextArea rows={12} maxLength={200000} showCount />
          </Form.Item>
        </Form>
      </div>
    </Spin>
  );
}
