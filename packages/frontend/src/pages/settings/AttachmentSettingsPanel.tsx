import { useEffect, useState } from 'react';
import { Button, Card, Form, InputNumber, Space, Typography, message } from 'antd';
import { SaveOutlined } from '@ant-design/icons';
import { attachmentsApi } from '../../api';
import HelpTip from '../../components/HelpTip';

const { Text, Title } = Typography;

export default function AttachmentSettingsPanel() {
  const [form] = Form.useForm<{ maxSizeMb: number }>();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [hardMaxSizeMb, setHardMaxSizeMb] = useState(200);

  useEffect(() => {
    void attachmentsApi
      .getConfig()
      .then((config) => {
        setHardMaxSizeMb(config.hardMaxSizeMb);
        form.setFieldsValue({ maxSizeMb: config.maxSizeMb });
      })
      .finally(() => setLoading(false));
  }, [form]);

  const save = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      const config = await attachmentsApi.updateConfig(values.maxSizeMb);
      form.setFieldsValue({ maxSizeMb: config.maxSizeMb });
      message.success(`附件大小限制已更新为 ${config.maxSizeMb}MB`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card loading={loading} style={{ maxWidth: 720 }}>
      <Space direction="vertical" size={18} style={{ width: '100%' }}>
        <div>
          <Title level={5} style={{ margin: 0, display: 'inline-flex', alignItems: 'center' }}>
            附件上传
            <HelpTip title="该限制适用于所有实体记录、通知铃声、登录/激活背景及其他附件上传入口。附件按记录独立保存，不写入字段 JSON；删除附件会同时删除服务器中的物理文件。" />
          </Title>
        </div>
        <Form form={form} layout="vertical">
          <Form.Item
            name="maxSizeMb"
            label={(
              <Space size={4}>
                单个附件最大大小
                <HelpTip title={`可设置 1–${hardMaxSizeMb}MB；一次最多上传 10 个文件。`} />
              </Space>
            )}
            rules={[{ required: true, message: '请设置附件大小' }]}
          >
            <InputNumber min={1} max={hardMaxSizeMb} suffix="MB" style={{ width: 220 }} />
          </Form.Item>
          <Button
            type="primary"
            icon={<SaveOutlined />}
            loading={saving}
            onClick={() => void save()}
          >
            保存附件设置
          </Button>
        </Form>
      </Space>
    </Card>
  );
}
