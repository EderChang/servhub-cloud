import { useEffect, useState } from 'react';
import {
  Checkbox,
  DatePicker,
  Form,
  InputNumber,
  Modal,
  Space,
  Tag,
  TimePicker,
  Typography,
  message,
} from 'antd';
import dayjs from 'dayjs';
import { analysisApi, type WorkHoursSetting } from '../../../api/analysis';

interface WorkHoursSettingsModalProps {
  open: boolean;
  onClose: () => void;
  onSaved?: () => void;
}

const WEEKDAY_OPTIONS = [
  { label: '周日', value: 0 },
  { label: '周一', value: 1 },
  { label: '周二', value: 2 },
  { label: '周三', value: 3 },
  { label: '周四', value: 4 },
  { label: '周五', value: 5 },
  { label: '周六', value: 6 },
];

const DEFAULT_SETTING: WorkHoursSetting = {
  workdays: [1, 2, 3, 4, 5],
  dailyStartTime: '09:00',
  dailyEndTime: '18:00',
  breakMinutes: 0,
  holidays: [],
  extraWorkdays: [],
  timezone: 'Asia/Shanghai',
};

// 字符串时间 <-> dayjs 的转换辅助
const parseTimeStr = (s?: string | null): dayjs.Dayjs | null => {
  if (!s) return null;
  const d = dayjs(s, 'HH:mm');
  return d.isValid() ? d : null;
};
const formatTime = (d: dayjs.Dayjs | null | undefined, fallback: string): string => {
  if (!d || !d.isValid()) return fallback;
  return d.format('HH:mm');
};

function DateListEditor({
  value,
  onChange,
  placeholder,
}: {
  value?: string[];
  onChange?: (next: string[]) => void;
  placeholder: string;
}) {
  const list = value ?? [];
  const handleChange = (next: string[]) => onChange?.(next);
  const handleAdd = (d: dayjs.Dayjs | null) => {
    if (!d) return;
    const key = d.format('YYYY-MM-DD');
    if (!list.includes(key)) handleChange([...list, key].sort((a, b) => a.localeCompare(b)));
  };
  const handleRemove = (key: string) => handleChange(list.filter((v) => v !== key));
  return (
    <Space direction="vertical" size={8} style={{ width: '100%' }}>
      <DatePicker
        value={null}
        onChange={handleAdd}
        placeholder={placeholder}
        allowClear
        style={{ width: '100%' }}
      />
      <Space wrap size={[4, 4]}>
        {list.length === 0 ? (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            暂无
          </Typography.Text>
        ) : (
          list.map((d) => (
            <Tag key={d} closable onClose={() => handleRemove(d)} color="blue">
              {d}
            </Tag>
          ))
        )}
      </Space>
    </Space>
  );
}

export default function WorkHoursSettingsModal({
  open,
  onClose,
  onSaved,
}: WorkHoursSettingsModalProps) {
  const [form] = Form.useForm<WorkHoursSetting>();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    analysisApi
      .getWorkHours()
      .then((res) => {
        if (!active) return;
        const merged = { ...DEFAULT_SETTING, ...res };
        form.setFieldsValue({
          ...merged,
          dailyStartTime: (parseTimeStr(merged.dailyStartTime) ?? parseTimeStr(DEFAULT_SETTING.dailyStartTime)) as unknown as string,
          dailyEndTime: (parseTimeStr(merged.dailyEndTime) ?? parseTimeStr(DEFAULT_SETTING.dailyEndTime)) as unknown as string,
        });
      })
      .catch(() => {
        if (active) {
          form.setFieldsValue({
            ...DEFAULT_SETTING,
            dailyStartTime: parseTimeStr(DEFAULT_SETTING.dailyStartTime) as unknown as string,
            dailyEndTime: parseTimeStr(DEFAULT_SETTING.dailyEndTime) as unknown as string,
          });
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, form]);

  const handleSave = async () => {
    try {
      const values = await form.validateFields();
      setSaving(true);
      // 将 dayjs 时间转为字符串后提交
      const payload: Partial<WorkHoursSetting> = {
        ...values,
        dailyStartTime: formatTime(values.dailyStartTime as unknown as dayjs.Dayjs, DEFAULT_SETTING.dailyStartTime),
        dailyEndTime: formatTime(values.dailyEndTime as unknown as dayjs.Dayjs, DEFAULT_SETTING.dailyEndTime),
      };
      await analysisApi.saveWorkHours(payload);
      message.success('工作时间设置已保存');
      onSaved?.();
      onClose();
    } catch (e: unknown) {
      if (e instanceof Error) message.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title="工作时间设置"
      open={open}
      onCancel={onClose}
      onOk={handleSave}
      confirmLoading={saving}
      destroyOnHidden
      width={520}
    >
      <Form
        form={form}
        layout="vertical"
        initialValues={{
          ...DEFAULT_SETTING,
          dailyStartTime: parseTimeStr(DEFAULT_SETTING.dailyStartTime) as unknown as string,
          dailyEndTime: parseTimeStr(DEFAULT_SETTING.dailyEndTime) as unknown as string,
        }}
        disabled={loading}
      >
        <Form.Item
          name="workdays"
          label="工作日"
          rules={[{ required: true, message: '请至少选择一个工作日' }]}
        >
          <Checkbox.Group options={WEEKDAY_OPTIONS} />
        </Form.Item>
        <Space size="large" style={{ display: 'flex' }}>
          <Form.Item
            name="dailyStartTime"
            label="每日上班时间"
            rules={[{ required: true, message: '请选择上班时间' }]}
          >
            <TimePicker format="HH:mm" minuteStep={5} />
          </Form.Item>
          <Form.Item
            name="dailyEndTime"
            label="每日下班时间"
            rules={[{ required: true, message: '请选择下班时间' }]}
          >
            <TimePicker format="HH:mm" minuteStep={5} />
          </Form.Item>
          <Form.Item name="breakMinutes" label="每日休息时长(分钟)">
            <InputNumber min={0} max={600} style={{ width: 120 }} />
          </Form.Item>
        </Space>
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: -8 }}>
          SLA 启用“按工作时间计时”时，将依据此配置计算工作分钟数，不再依赖班表。仅在工单覆盖完整工作日时扣减休息时长。
        </Typography.Paragraph>
        <Form.Item name="holidays" label="法定假日">
          <DateListEditor placeholder="选择假日日期" />
        </Form.Item>
        <Form.Item name="extraWorkdays" label="调休工作日">
          <DateListEditor placeholder="选择调休日期" />
        </Form.Item>
      </Form>
    </Modal>
  );
}
