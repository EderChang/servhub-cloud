import { useMemo, useState } from 'react';
import { Button, Form, Input, Modal, Space, Tooltip, Typography, message } from 'antd';
import { MailOutlined, SendOutlined } from '@ant-design/icons';
import type { EmailTemplateConfig, EntityDef } from '@shared/types';
import { mailApi } from '../api';
import ServhubSelect from './ServhubSelect';

export interface MailFieldContext {
  entity: EntityDef;
  recordId: string;
  recordName?: string;
  data: Record<string, unknown>;
}

interface ComposerValues {
  templateId?: string;
  to: string;
  cc?: string;
  bcc?: string;
  subject: string;
  body: string;
}

function renderTemplate(template: string | undefined, context: Record<string, unknown>) {
  return String(template ?? '').replace(/{{\s*([\w.]+)\s*}}/g, (_match, path: string) => {
    const value = path.split('.').reduce<unknown>((current, key) => {
      if (current && typeof current === 'object') return (current as Record<string, unknown>)[key];
      return undefined;
    }, context);
    if (value === null || value === undefined) return '';
    return typeof value === 'object' ? JSON.stringify(value) : String(value);
  });
}

export default function EmailFieldValue({ email, context }: { email: string; context?: MailFieldContext }) {
  const [open, setOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [form] = Form.useForm<ComposerValues>();
  const templates = useMemo(
    () => (context?.entity.options?.emailTemplates ?? []) as EmailTemplateConfig[],
    [context?.entity.options?.emailTemplates],
  );
  const variables = useMemo<Record<string, unknown>>(() => ({
    ...(context?.data ?? {}),
    id: context?.recordId ?? '',
    name: context?.recordName ?? context?.data?.name ?? '',
    entityName: context?.entity.name ?? '',
    entityLabel: context?.entity.label ?? '',
  }), [context]);

  const applyTemplate = (templateId?: string) => {
    const template = templates.find((item) => item.id === templateId);
    if (!template) return;
    const toFromField = template.toField ? variables[template.toField] : undefined;
    form.setFieldsValue({
      templateId,
      to: String(toFromField || email),
      cc: renderTemplate(template.cc, variables),
      bcc: renderTemplate(template.bcc, variables),
      subject: renderTemplate(template.subject, variables),
      body: renderTemplate(template.body, variables),
    });
  };

  const showComposer = (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const first = templates[0];
    form.resetFields();
    form.setFieldsValue({ to: email, subject: '', body: '', templateId: first?.id });
    if (first) applyTemplate(first.id);
    setOpen(true);
  };

  const send = async () => {
    let values: ComposerValues;
    try { values = await form.validateFields(); } catch { return; }
    setSending(true);
    try {
      await mailApi.send({
        to: values.to,
        cc: values.cc,
        bcc: values.bcc,
        subject: renderTemplate(values.subject, variables),
        body: renderTemplate(values.body, variables),
        entityName: context?.entity.name,
        recordId: context?.recordId,
      });
      message.success('邮件已发送');
      setOpen(false);
    } catch (error) {
      const detail = error && typeof error === 'object'
        ? (error as { message?: unknown }).message
        : error;
      message.error(typeof detail === 'string' && detail.trim() ? detail : '邮件发送失败');
    } finally { setSending(false); }
  };

  return (
    <>
      <Tooltip title="使用共享邮箱发送邮件">
        <Button type="link" size="small" icon={<MailOutlined />} onClick={showComposer} style={{ paddingInline: 0 }}>
          {email}
        </Button>
      </Tooltip>
      <Modal title="发送邮件" open={open} onCancel={() => setOpen(false)} onOk={() => void send()} okText="发送" cancelText="取消" confirmLoading={sending} okButtonProps={{ icon: <SendOutlined /> }} width={720} destroyOnHidden>
        <Form form={form} layout="vertical">
          {templates.length > 0 && (
            <Form.Item name="templateId" label="实体邮件模板">
              <ServhubSelect allowClear placeholder="选择模板" options={templates.map((item) => ({ value: item.id, label: item.name }))} onChange={(value) => applyTemplate(value)} />
            </Form.Item>
          )}
          <Form.Item name="to" label="收件人" rules={[{ required: true, message: '请输入收件人' }]}><Input /></Form.Item>
          <Space size={16} style={{ width: '100%' }} align="start">
            <Form.Item name="cc" label="抄送" style={{ flex: 1 }}><Input placeholder="多个邮箱用逗号分隔" /></Form.Item>
            <Form.Item name="bcc" label="密送" style={{ flex: 1 }}><Input placeholder="多个邮箱用逗号分隔" /></Form.Item>
          </Space>
          <Form.Item name="subject" label="主题" rules={[{ required: true, message: '请输入邮件主题' }]}><Input /></Form.Item>
          <Form.Item name="body" label="正文" rules={[{ required: true, message: '请输入邮件正文' }]}><Input.TextArea rows={10} /></Form.Item>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>发送使用管理员配置的共享 SMTP 邮箱；发送前可直接修改所有内容。</Typography.Text>
        </Form>
      </Modal>
    </>
  );
}
