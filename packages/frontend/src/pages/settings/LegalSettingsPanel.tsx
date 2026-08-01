import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Form, Input, Space, Spin, Typography, message } from 'antd';
import { ReloadOutlined, SaveOutlined } from '@ant-design/icons';
import { settingsApi, type NavigationSettings } from '../../api';
import { normalizeNavigationSettings } from '../../navigation/config';
import {
  DEFAULT_AGREEMENT_VERSION,
  DEFAULT_COPYRIGHT_STATEMENT_CONTENT,
  DEFAULT_PRIVACY_POLICY_CONTENT,
  DEFAULT_USER_AGREEMENT_CONTENT,
} from '../../components/AgreementModal';

const { Text, Title } = Typography;

interface LegalFormValues {
  agreementVersion: string;
  userAgreementContent: string;
  privacyPolicyContent: string;
  copyrightStatementContent: string;
}

export default function LegalSettingsPanel() {
  const [form] = Form.useForm<LegalFormValues>();
  const [config, setConfig] = useState<NavigationSettings | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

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
  }, [load]);

  const save = async () => {
    if (!config) return;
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
            <Title level={5} style={{ margin: 0 }}>登录协议管理</Title>
            <Text type="secondary">修改登录页展示的用户协议、隐私政策和版权声明。</Text>
          </div>
          <Space>
            <Button icon={<ReloadOutlined />} onClick={() => void load()}>重新加载</Button>
            <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={() => void save()}>
              保存协议
            </Button>
          </Space>
        </div>

        <Alert
          type="info"
          showIcon
          message="用户可直接在登录页勾选同意；点击协议名称时可查看这里维护的完整内容。"
          style={{ marginBottom: 16 }}
        />

        <Form form={form} layout="vertical">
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
