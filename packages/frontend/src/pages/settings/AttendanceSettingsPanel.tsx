import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Form, Radio, Space, Switch, Typography, message } from 'antd';
import { ReloadOutlined, SaveOutlined, ClockCircleOutlined, CheckCircleOutlined, IdcardOutlined } from '@ant-design/icons';
import { hrmsApi, settingsApi } from '../../api';
import HelpTip from '../../components/HelpTip';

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
  const [nameSplitEnabled, setNameSplitEnabled] = useState(false);
  const [nameSplitSaving, setNameSplitSaving] = useState(false);
  const [nameSplitLoaded, setNameSplitLoaded] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [result, personnel] = await Promise.all([
        hrmsApi.getWorkHoursCalculationMode(),
        settingsApi.getPersonnel().catch(() => ({ nameSplitEnabled: false })),
      ]);
      setMode(result.mode);
      form.setFieldsValue({ mode: result.mode });
      setNameSplitEnabled(Boolean(personnel.nameSplitEnabled));
      setNameSplitLoaded(true);
    } catch (err) {
      const error = err as { message?: string };
      message.error(error.message ?? '加载工时计算模式失败');
    } finally {
      setLoading(false);
    }
  }, [form]);

  const handleNameSplitChange = async (checked: boolean) => {
    setNameSplitEnabled(checked);
    setNameSplitSaving(true);
    try {
      const saved = await settingsApi.updatePersonnel({ nameSplitEnabled: checked });
      setNameSplitEnabled(Boolean(saved.nameSplitEnabled));
      message.success(saved.nameSplitEnabled ? '已开启：人员姓名分开填写（姓 / 名）' : '已关闭：人员姓名合并为一个输入框');
    } catch (err) {
      const error = err as { message?: string };
      setNameSplitEnabled(!checked);
      message.error(error.message ?? '保存失败');
    } finally {
      setNameSplitSaving(false);
    }
  };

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
        <Title level={5} style={{ margin: 0, display: 'inline-flex', alignItems: 'center' }}>
          工时计算模式
          <HelpTip title="选择员工有效工时的计算方式，更改后立即生效。" />
        </Title>
      </div>

      <Card>
        <Form form={form} layout="vertical" initialValues={{ mode: 'session_based' }}>
          <Form.Item
            name="mode"
            label={(
              <Space size={4}>
                计算模式
                <HelpTip
                  title={(
                    <div>
                      <div><strong>会话累计模式</strong>：一天内多次签入签出时，仅统计实际在线时长，离开时间不计入工时，适合弹性工作制。</div>
                      <div style={{ marginTop: 6 }}><strong>首末次签入签出模式</strong>：统计当天首次签入到最后一次签出的总时长，扣除小休、饭点时间，适合传统坐班制。</div>
                    </div>
                  )}
                />
              </Space>
            )}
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
                      </div>
                    </div>
                  </Radio>
                ))}
              </Space>
            </Radio.Group>
          </Form.Item>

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

      <div style={{ margin: '24px 0 16px' }}>
        <Title level={5} style={{ margin: 0, display: 'inline-flex', alignItems: 'center' }}>
          人员姓名填写
          <HelpTip title="控制人员管理中姓名使用分开的「姓 / 名」填写，或合并为一个「姓名」输入框，更改后立即生效。" />
        </Title>
      </div>
      <Card>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
          <Space align="start" size={12}>
            <IdcardOutlined style={{ fontSize: 20, color: 'var(--servhub-primary)', marginTop: 2 }} />
            <div>
              <Text strong style={{ fontSize: 15 }}>分开填写姓与名</Text>
            </div>
          </Space>
          <Switch
            checked={nameSplitEnabled}
            loading={!nameSplitLoaded || nameSplitSaving}
            onChange={(checked) => void handleNameSplitChange(checked)}
            aria-label="分开填写姓与名"
          />
        </div>
      </Card>
    </div>
  );
}
