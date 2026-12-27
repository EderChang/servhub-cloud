// 考核规则配置（原「人事管理 → 薪酬与绩效 → 考核规则配置」）
//
// 绩效口径已统一到运营管理「绩效与结算」，这里复用人事的规则数据表：
// 规则决定绩效得分如何换算为奖金（指标权重 + 奖金基数 + 系数 + 应出勤天数）。
import { useCallback, useEffect, useState } from 'react';
import {
  Button,
  Card,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  Typography,
  message,
  type TableColumnsType,
} from 'antd';
import { DeleteOutlined, EditOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { useAuthStore } from '../../stores/auth';
import { managementRequest, type Project, type Rule, type Snapshot } from '../hrms/management-api';
import HelpTip from '../../components/HelpTip';

const { Text } = Typography;

interface RuleFormValues {
  projectId: string;
  month: string;
  bonusBase: number;
  coefficient: number;
  workingDays: number;
  indicators: Array<{ key: string; name: string; weight: number }>;
}

export default function HrmsRulesCard({ onChanged }: { onChanged?: () => void } = {}) {
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const canEdit = hasPermission('HrmsManagement', 'update');

  const [rules, setRules] = useState<Rule[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState<Rule | null>(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<RuleFormValues>();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const snapshot = await managementRequest<Snapshot>('snapshot');
      setRules(snapshot.rules ?? []);
      setProjects(snapshot.projects ?? []);
    } catch {
      // 错误提示由请求层统一处理
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openEditor = (rule?: Rule) => {
    setEditing(rule ?? null);
    form.setFieldsValue(
      rule
        ? {
            projectId: rule.projectId,
            month: rule.month,
            bonusBase: rule.bonusBase,
            coefficient: rule.coefficient,
            workingDays: rule.workingDays,
            indicators: rule.indicators,
          }
        : {
            projectId: projects[0]?.id,
            month: new Date().toISOString().slice(0, 7),
            bonusBase: 0,
            coefficient: 1,
            workingDays: 22,
            indicators: [{ key: 'quality', name: '质量', weight: 100 }],
          },
    );
    setOpen(true);
  };

  const submit = async () => {
    const values = await form.validateFields();
    const total = (values.indicators ?? []).reduce((sum, item) => sum + (item.weight ?? 0), 0);
    if (total !== 100) {
      message.warning(`指标权重合计需为 100%，当前 ${total}%`);
      return;
    }
    setSaving(true);
    try {
      const payload = {
        projectId: values.projectId,
        month: values.month,
        indicators: values.indicators,
        bonusBase: values.bonusBase ?? 0,
        coefficient: values.coefficient ?? 1,
        workingDays: values.workingDays ?? 22,
      };
      if (editing) {
        await managementRequest(`rules/${editing.id}`, 'PATCH', payload);
      } else {
        // 规则以「项目 + 月份」唯一，重复保存会覆盖同一条
        await managementRequest('rules', 'POST', payload);
      }
      message.success(editing ? '考核规则已更新' : '考核规则已保存');
      onChanged?.();
      setOpen(false);
      await load();
    } catch (error) {
      // 已评分周期的规则不允许改动，这里把后端原因原样展示
      message.error((error as { message?: string }).message || '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const remove = async (rule: Rule) => {
    try {
      await managementRequest(`rules/${rule.id}`, 'DELETE');
      message.success('考核规则已删除');
      onChanged?.();
      await load();
    } catch (error) {
      message.error((error as { message?: string }).message || '删除失败');
    }
  };

  const columns: TableColumnsType<Rule> = [
    {
      title: '项目',
      dataIndex: 'projectId',
      render: (value: string) => projects.find((item) => item.id === value)?.name ?? '—',
    },
    { title: '周期', dataIndex: 'month', width: 100 },
    {
      title: '考核指标',
      render: (_, item) => (
        <Space size={4} wrap>
          {(item.indicators ?? []).map((indicator) => (
            <Tag key={indicator.key} bordered={false}>
              {indicator.name} {indicator.weight}%
            </Tag>
          ))}
        </Space>
      ),
    },
    { title: '奖金基数', dataIndex: 'bonusBase', width: 110, render: (value: number) => `¥${value ?? 0}` },
    { title: '系数', dataIndex: 'coefficient', width: 80 },
    { title: '应出勤', dataIndex: 'workingDays', width: 90, render: (value: number) => `${value ?? 0} 天` },
    {
      title: '操作',
      width: 110,
      render: (_, item) => (
        <Space>
          <Button size="small" icon={<EditOutlined />} disabled={!canEdit} onClick={() => openEditor(item)} />
          <Popconfirm title="删除该考核规则？" onConfirm={() => void remove(item)} disabled={!canEdit}>
            <Button size="small" danger icon={<DeleteOutlined />} disabled={!canEdit} />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <Card
      title={<Space size={4}>考核规则配置<HelpTip title="按「项目 + 月份」配置指标权重、奖金基数、系数与应出勤天数，绩效录入与工资核算都按此口径计算。" /></Space>}
      extra={
        <Space>
          <Button size="small" icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>
            刷新
          </Button>
          <Button
            size="small"
            type="primary"
            icon={<PlusOutlined />}
            disabled={!canEdit}
            onClick={() => openEditor()}
          >
            新增考核规则
          </Button>
        </Space>
      }
    >
      <Table<Rule>
        style={{ marginTop: 12 }}
        rowKey="id"
        size="small"
        loading={loading}
        dataSource={rules}
        columns={columns}
        pagination={{ pageSize: 10, hideOnSinglePage: true }}
        scroll={{ x: 'max-content' }}
        locale={{ emptyText: '还没有配置考核规则' }}
      />

      <Modal wrapClassName="ops-vi"
        title={editing ? '编辑考核规则' : '新增考核规则'}
        open={open}
        onCancel={() => setOpen(false)}
        onOk={() => void submit()}
        confirmLoading={saving}
        okText="保存"
        cancelText="取消"
        width={680}
        forceRender
        destroyOnHidden
      >
        <Form form={form} layout="vertical">
          <Space size={12} wrap>
            <Form.Item name="projectId" label="项目" rules={[{ required: true, message: '请选择项目' }]} style={{ minWidth: 220 }}>
              <Select
                showSearch
                optionFilterProp="label"
                options={projects.map((item) => ({ value: item.id, label: item.name }))}
                placeholder="选择项目"
              />
            </Form.Item>
            <Form.Item name="month" label="周期" rules={[{ required: true, message: '请填写周期' }]}>
              <Input placeholder="2026-11" style={{ width: 140 }} />
            </Form.Item>
            <Form.Item name="workingDays" label="应出勤天数">
              <InputNumber min={1} max={31} addonAfter="天" style={{ width: 150 }} />
            </Form.Item>
          </Space>

          <Space size={12} wrap>
            <Form.Item name="bonusBase" label="奖金基数">
              <InputNumber min={0} addonBefore="¥" style={{ width: 160 }} />
            </Form.Item>
            <Form.Item name="coefficient" label="系数">
              <InputNumber min={0} max={100} step={0.1} style={{ width: 150 }} />
            </Form.Item>
            <Form.Item shouldUpdate noStyle>
              {() => {
                const indicators: Array<{ weight?: number }> = form.getFieldValue('indicators') ?? [];
                const total = indicators.reduce((sum, item) => sum + (item.weight ?? 0), 0);
                return (
                  <Form.Item label="权重合计">
                    <Text type={total === 100 ? 'success' : 'danger'}>{total}%</Text>
                  </Form.Item>
                );
              }}
            </Form.Item>
          </Space>

          <Form.List name="indicators">
            {(fields, { add, remove: removeField }) => (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <Text strong>考核指标</Text>
                {fields.map((item) => (
                  <Space key={item.key} align="baseline">
                    <Form.Item
                      name={[item.name, 'key']}
                      rules={[{ required: true, message: 'Key' }]}
                      style={{ marginBottom: 0 }}
                    >
                      <Input placeholder="key" style={{ width: 120 }} />
                    </Form.Item>
                    <Form.Item
                      name={[item.name, 'name']}
                      rules={[{ required: true, message: '名称' }]}
                      style={{ marginBottom: 0 }}
                    >
                      <Input placeholder="指标名称" style={{ width: 180 }} />
                    </Form.Item>
                    <Form.Item
                      name={[item.name, 'weight']}
                      rules={[{ required: true, message: '权重' }]}
                      style={{ marginBottom: 0 }}
                    >
                      <InputNumber min={0} max={100} addonAfter="%" style={{ width: 130 }} />
                    </Form.Item>
                    <Button type="text" danger icon={<DeleteOutlined />} onClick={() => removeField(item.name)} />
                  </Space>
                ))}
                <Button
                  icon={<PlusOutlined />}
                  onClick={() => add({ key: '', name: '', weight: 0 })}
                  style={{ alignSelf: 'flex-start' }}
                >
                  添加指标
                </Button>
              </div>
            )}
          </Form.List>
        </Form>
      </Modal>
    </Card>
  );
}
