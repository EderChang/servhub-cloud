import { useState } from 'react';
import {
  Button,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Radio,
  Select,
  Switch,
  Table,
  Tag,
  message,
} from 'antd';
import { DeleteOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons';
import { leaveApi, type WorkbenchLeaveType } from '../../api';

interface LeaveTypeSettingsProps {
  open: boolean;
  types: WorkbenchLeaveType[];
  onClose: () => void;
  onRefresh: () => void | Promise<void>;
}

interface FormValues {
  name: string;
  deductMethod: 'none' | 'ratio' | 'full';
  payRatioPercent: number;
  deductDays: number;
  maxDaysPerYear: number;
  description?: string;
  color: string;
  isActive: boolean;
}

const COLORS = ['#5e9a22', '#0098ad', '#0085d0', '#d08a0a', '#7f4f21', '#a6165f', '#0098ad', '#595959'];

function describe(type: WorkbenchLeaveType): string {
  if (type.deductMethod === 'none') return '带薪，不扣工资';
  if (type.deductMethod === 'full') {
    return type.deductDays && type.deductDays !== 1
      ? `无薪，每天扣 ${type.deductDays} 倍日薪`
      : '无薪，按天全额扣减';
  }
  return `按 ${Math.round(type.payRatio * 100)}% 计薪`;
}

/**
 * 请假类型与工资计算方式配置。
 * 规则变化只影响之后提交的请假：请假单会快照当时的计薪比例与扣款方式。
 */
export default function LeaveTypeSettings({
  open,
  types,
  onClose,
  onRefresh,
}: LeaveTypeSettingsProps) {
  const [editing, setEditing] = useState<WorkbenchLeaveType | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form] = Form.useForm<FormValues>();
  const deductMethod = Form.useWatch('deductMethod', form) ?? 'none';

  const openEditor = (type?: WorkbenchLeaveType) => {
    setEditing(type ?? null);
    form.setFieldsValue({
      name: type?.name ?? '',
      deductMethod: (type?.deductMethod as FormValues['deductMethod']) ?? 'ratio',
      payRatioPercent: Math.round((type?.payRatio ?? 1) * 100),
      deductDays: type?.deductDays ?? 1,
      maxDaysPerYear: type?.maxDaysPerYear ?? 0,
      description: type?.description ?? '',
      color: type?.color ?? '#0085d0',
      isActive: type?.isActive ?? true,
    });
    setEditorOpen(true);
  };

  const save = async () => {
    let values: FormValues;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    const payload: Record<string, unknown> = {
      name: values.name,
      deductMethod: values.deductMethod,
      payRatio: values.deductMethod === 'full' ? 0 : values.payRatioPercent / 100,
      deductDays: values.deductDays,
      maxDaysPerYear: values.maxDaysPerYear,
      description: values.description ?? '',
      color: values.color,
      isActive: values.isActive,
      paid: values.deductMethod !== 'full',
    };
    setBusy(true);
    try {
      if (editing) await leaveApi.updateType(editing.id, payload);
      else await leaveApi.createType(payload);
      message.success(editing ? '类型已更新' : '类型已新增');
      setEditorOpen(false);
      await onRefresh();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '保存失败');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (type: WorkbenchLeaveType) => {
    try {
      await leaveApi.removeType(type.id);
      message.success('已删除');
      await onRefresh();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '删除失败');
    }
  };

  return (
    <>
      <Modal
        title="请假类型与工资计算方式"
        open={open}
        onCancel={onClose}
        footer={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => openEditor()}>
            新增类型
          </Button>
        }
        width={760}
      >
        <p className="wb-composer__hint" style={{ marginTop: 0 }}>
          计薪规则用于工资核算：<b>不扣工资</b>=全额发放；<b>按比例计薪</b>=按比例扣减日薪；
          <b>全额扣减</b>=请假当天不计薪。修改只影响之后提交的请假。
        </p>
        <Table
          rowKey="id"
          size="small"
          dataSource={types}
          pagination={false}
          columns={[
            {
              title: '类型',
              dataIndex: 'name',
              render: (_, record) => (
                <span>
                  <i
                    className="wb-leave__color"
                    style={{ background: record.color }}
                  />
                  {record.name}
                </span>
              ),
            },
            {
              title: '工资计算方式',
              render: (_, record) => <Tag bordered={false}>{describe(record)}</Tag>,
            },
            {
              title: '年度上限',
              dataIndex: 'maxDaysPerYear',
              render: (value: number) => (value > 0 ? `${value} 天` : '不限'),
            },
            { title: '说明', dataIndex: 'description', ellipsis: true },
            {
              title: '操作',
              width: 110,
              render: (_, record) => (
                <div style={{ display: 'flex', gap: 2 }}>
                  <Button type="text" size="small" icon={<EditOutlined />} onClick={() => openEditor(record)} />
                  <Popconfirm
                    title="删除该类型？"
                    okText="删除"
                    cancelText="取消"
                    onConfirm={() => void remove(record)}
                  >
                    <Button type="text" size="small" danger icon={<DeleteOutlined />} />
                  </Popconfirm>
                </div>
              ),
            },
          ]}
        />
      </Modal>

      <Modal
        title={editing ? `编辑「${editing.name}」` : '新增请假类型'}
        open={editorOpen}
        onCancel={() => setEditorOpen(false)}
        onOk={() => void save()}
        confirmLoading={busy}
        okText="保存"
        destroyOnClose
      >
        <Form form={form} layout="vertical">
          <Form.Item name="name" label="类型名称" rules={[{ required: true, message: '请填写类型名称' }]}>
            <Input maxLength={20} placeholder="如：事假 / 病假 / 年假" />
          </Form.Item>
          <Form.Item name="deductMethod" label="工资计算方式" rules={[{ required: true }]}>
            <Radio.Group optionType="button" buttonStyle="solid">
              <Radio.Button value="none">不扣工资</Radio.Button>
              <Radio.Button value="ratio">按比例计薪</Radio.Button>
              <Radio.Button value="full">全额扣减</Radio.Button>
            </Radio.Group>
          </Form.Item>
          {deductMethod === 'ratio' && (
            <Form.Item name="payRatioPercent" label="计薪比例（%）" tooltip="70 表示请假期间按 70% 计薪，扣除 30% 日薪">
              <InputNumber min={0} max={100} step={5} style={{ width: 160 }} addonAfter="%" />
            </Form.Item>
          )}
          {deductMethod !== 'none' && (
            <Form.Item
              name="deductDays"
              label="每天折算扣款系数"
              tooltip="1=按整天扣；0.5=按半天扣；0=不扣"
            >
              <InputNumber min={0} max={5} step={0.5} style={{ width: 160 }} />
            </Form.Item>
          )}
          <Form.Item name="maxDaysPerYear" label="年度上限（天）" tooltip="0 表示不限制">
            <InputNumber min={0} max={366} style={{ width: 160 }} />
          </Form.Item>
          <Form.Item name="color" label="标识颜色">
            <Select
              options={COLORS.map((color) => ({
                value: color,
                label: (
                  <span>
                    <i
                      className="wb-leave__color"
                      style={{ background: color, marginRight: 8 }}
                    />
                    {color}
                  </span>
                ),
              }))}
            />
          </Form.Item>
          <Form.Item name="description" label="说明（选填）">
            <Input maxLength={200} placeholder="展示给员工看的规则说明" />
          </Form.Item>
          <Form.Item name="isActive" label="启用" valuePropName="checked">
            <Switch />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
