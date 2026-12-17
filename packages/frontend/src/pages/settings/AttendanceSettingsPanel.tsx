import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Form, Radio, Space, Typography, message } from 'antd';
import { ReloadOutlined, SaveOutlined, ClockCircleOutlined, CheckCircleOutlined } from '@ant-design/icons';
import { hrmsApi } from '../../api';

const { Title, Text, Paragraph } = Typography;

type WorkHoursMode = 'session_based' | 'first_last_check';

const modeOptions = [
  {
    value: 'session_based' as WorkHoursMode,
    label: '会话累计模式',
    description: '累加每次签入会话的有效时长，自动扣除小休、饭点等状态的时间',
  },
  {
    value: 'first_last_check' as WorkHoursMode,
    label: '首末次签入签出模式',
    description: '按每日首次签入时间到最后一次签出时间计算总时长，扣除小休、饭点等排除时间',
  },
];

export default function AttendanceSettingsPanel() {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [mode, setMode] = useState<WorkHoursMode>('session_based');
  const [form] = Form.useForm();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await hrmsApi.getWorkHoursCalculationMode();
      setMode(result.mode);
      form.setFieldsValue({ mode: result.mode });
    } catch (err) {
      const error = err as { message?: string };
      message.error(error.message ?? '加载工时计算模式失败');
    } finally {
      setLoading(false);
    }
  }, [form]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async () => {
    try {
      const values = await form.validateFields();
      setSaving(true);
      const result = await hrmsApi.updateWorkHoursCalculationMode(values.mode);
      setMode(result.mode);
      message.success('工时计算模式已更新');
    } catch (err) {
      const error = err as { message?: string };
      message.error(error.message ?? '保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <div style={{ marginBottom: 16 }}>
        <Title level={5} style={{ margin: 0 }}>工时计算模式</Title>
        <Text type="secondary">选择员工有效工时的计算方式，更改后立即生效</Text>
      </div>

      <Card>
        <Form form={form} layout="vertical" initialValues={{ mode: 'session_based' }}>
          <Form.Item
            name="mode"
            label="计算模式"
            rules={[{ required: true, message: '请选择计算模式' }]}
          >
            <Radio.Group
              onChange={(e) => setMode(e.target.value)}
              style={{ width: '100%' }}
            >
              <Space direction="vertical" size={12} style={{ width: '100%' }}>
                {modeOptions.map((option) => (
                  <Radio
                    key={option.value}
                    value={option.value}
                    style={{
                      width: '100%',
                      padding: '16px 20px',
                      border: mode === option.value ? '2px solid #0085d0' : '1px solid #d9d9d9',
                      borderRadius: 8,
                      marginInlineEnd: 0,
                      backgroundColor: mode === option.value ? '#e6f4ff' : '#fff',
                      transition: 'all 0.2s',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, paddingLeft: 8 }}>
                      <div style={{ marginTop: 2 }}>
                        {option.value === 'session_based' ? (
                          <ClockCircleOutlined style={{ fontSize: 20, color: '#0085d0' }} />
                        ) : (
                          <CheckCircleOutlined style={{ fontSize: 20, color: '#5e9a22' }} />
                        )}
                      </div>
                      <div style={{ flex: 1 }}>
                        <Text strong style={{ fontSize: 15 }}>{option.label}</Text>
                        <Paragraph type="secondary" style={{ margin: '4px 0 0 0', fontSize: 13 }}>
                          {option.description}
                        </Paragraph>
                      </div>
                    </div>
                  </Radio>
                ))}
              </Space>
            </Radio.Group>
          </Form.Item>

          <Alert
            type="info"
            showIcon
            message="模式说明"
            description={
              <ul style={{ margin: '8px 0 0 0', paddingLeft: 20 }}>
                <li><Text strong>会话累计模式</Text>：员工一天内可能多次签入签出，仅统计实际在线的时长，中间离开的时间不计入工时。适用于弹性工作制或需要精确统计有效工作时间的场景。</li>
                <li><Text strong>首末次签入签出模式</Text>：从当天第一次签入到最后一次签出的总时长，扣除小休、饭点时间。适用于传统坐班制，以在岗时长作为工时统计标准。</li>
              </ul>
            }
            style={{ marginBottom: 16 }}
          />

          <Space>
            <Button
              type="primary"
              icon={<SaveOutlined />}
              loading={saving}
              onClick={handleSave}
            >
              保存设置
            </Button>
            <Button
              icon={<ReloadOutlined />}
              loading={loading}
              onClick={load}
            >
              重新加载
            </Button>
          </Space>
        </Form>
      </Card>
    </div>
  );
}
