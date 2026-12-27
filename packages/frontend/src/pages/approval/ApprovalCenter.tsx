import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Button, Card, Col, Descriptions, Divider, Drawer, Form, Input, Modal, Popconfirm,
  Radio, Row, Select, Space, Spin, Switch, Table, Tabs, Tag, Timeline, Typography, message,
} from 'antd';
import type { TableColumnsType } from 'antd';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import {
  approvalApi, rolesApi, teamsApi, usersApi,
  type ApprovalField, type ApprovalFlow, type ApprovalInstance, type ApprovalLevel, type UserWithRelations,
} from '../../api';
import ServhubSelect from '../../components/ServhubSelect';
import { useAuthStore } from '../../stores/auth';
import { formatDateTime, fromNow, fullName } from '../../utils';

const { Text, Paragraph } = Typography;
const { TextArea } = Input;

const STATUS_META: Record<string, { label: string; color: string }> = {
  draft: { label: '草稿', color: 'default' },
  pending: { label: '审批中', color: 'processing' },
  approved: { label: '已通过', color: 'success' },
  rejected: { label: '已拒绝', color: 'error' },
  rolled_back: { label: '已退回', color: 'warning' },
  cancelled: { label: '已撤回', color: 'default' },
};
const ACTION_LABEL: Record<string, string> = {
  submit: '提交申请', approve: '同意', reject: '拒绝', rollback: '退回', cancel: '撤回申请',
  transfer: '转交', add_sign: '加签', comment: '评论', urge: '催办', draft: '保存草稿',
};
const FIELD_TYPE_OPTIONS = [
  { value: 'text', label: '单行文本' }, { value: 'textarea', label: '多行文本' },
  { value: 'number', label: '数字' }, { value: 'amount', label: '金额' },
  { value: 'date', label: '日期' }, { value: 'datetime', label: '日期时间' },
  { value: 'select', label: '下拉单选' }, { value: 'multiselect', label: '下拉多选' },
  { value: 'radio', label: '单选按钮' }, { value: 'checkbox', label: '复选框' }, { value: 'switch', label: '开关' },
  { value: 'user', label: '人员单选' }, { value: 'userMulti', label: '人员多选' },
  { value: 'divider', label: '分割线' }, { value: 'description', label: '说明文字' },
];
const APPROVER_TYPE_OPTIONS = [
  { value: 'user', label: '指定成员' }, { value: 'team', label: '指定团队' }, { value: 'role', label: '指定角色' },
];

function userLabel(u: { id: string; username: string; firstName?: string | null; lastName?: string | null }) {
  return `${fullName(u) || u.username}（${u.username}）`;
}

export default function ApprovalCenter() {
  const me = useAuthStore((s) => s.user);
  const [flows, setFlows] = useState<ApprovalFlow[]>([]);
  const [pending, setPending] = useState<ApprovalInstance[]>([]);
  const [submitted, setSubmitted] = useState<ApprovalInstance[]>([]);
  const [ccList, setCcList] = useState<ApprovalInstance[]>([]);
  const [allList, setAllList] = useState<ApprovalInstance[]>([]);
  const [users, setUsers] = useState<UserWithRelations[]>([]);
  const [teams, setTeams] = useState<Array<{ id: string; name: string }>>([]);
  const [roles, setRoles] = useState<Array<{ id: string; name: string; label?: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('pending');
  const [keyword, setKeyword] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('');

  const [submitOpen, setSubmitOpen] = useState(false);
  const [submitForm] = Form.useForm();
  const [submitFlowId, setSubmitFlowId] = useState<string | undefined>();
  const [submitting, setSubmitting] = useState(false);

  const [flowOpen, setFlowOpen] = useState(false);
  const [flowForm] = Form.useForm();
  const [editingFlow, setEditingFlow] = useState<ApprovalFlow | null>(null);
  const [savingFlow, setSavingFlow] = useState(false);

  const [detail, setDetail] = useState<ApprovalInstance | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailSource, setDetailSource] = useState('pending');
  const [comment, setComment] = useState('');
  const [acting, setActing] = useState(false);

  const [actionModal, setActionModal] = useState<'transfer' | 'addSign' | 'rollback' | null>(null);
  const [actionForm] = Form.useForm();
  const watchedLevels = Form.useWatch('levels', flowForm) as Array<Record<string, any>> | undefined;
  const watchedFields = Form.useWatch('formFields', flowForm) as Array<Record<string, any>> | undefined;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [flowRes, pendingRes, submittedRes, ccRes, allRes, userRes, teamRes, roleRes] = await Promise.all([
        approvalApi.getFlows(),
        approvalApi.pending(),
        approvalApi.submitted(),
        approvalApi.ccMe(),
        approvalApi.instances().catch(() => []),
        usersApi.listAll().catch(() => []),
        teamsApi.list({ pageSize: 200 }).then((r: any) => r?.items ?? []).catch(() => []),
        rolesApi.list({ pageSize: 200 }).then((r: any) => r?.items ?? []).catch(() => []),
      ]);
      setFlows(flowRes ?? []);
      setPending(pendingRes ?? []);
      setSubmitted(submittedRes ?? []);
      setCcList(ccRes ?? []);
      setAllList(allRes ?? []);
      setUsers(userRes ?? []);
      setTeams(teamRes ?? []);
      setRoles(roleRes ?? []);
    } catch (e: any) {
      message.error(e?.message ?? '加载审批数据失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const userOptions = useMemo(
    () => users.map((u) => ({ value: u.id, label: userLabel(u) })),
    [users],
  );
  const userMap = useMemo(() => new Map(users.map((u) => [u.id, userLabel(u)])), [users]);
  const teamMap = useMemo(() => new Map(teams.map((t) => [t.id, t.name])), [teams]);
  const roleMap = useMemo(() => new Map(roles.map((r) => [r.id, r.label || r.name])), [roles]);
  const flowMap = useMemo(() => new Map(flows.map((f) => [f.id, f])), [flows]);
  const selectedFlow = submitFlowId ? flowMap.get(submitFlowId) : undefined;

  const openSubmit = () => {
    submitForm.resetFields();
    setSubmitFlowId(undefined);
    submitForm.setFieldsValue({ priority: 'normal' });
    setSubmitOpen(true);
  };

  const doSubmit = async (draft: boolean) => {
    try {
      const values = await submitForm.validateFields();
      if (!values.flowId) { message.warning('请选择审批流程'); return; }
      setSubmitting(true);
      const created = await approvalApi.submit({
        flowId: values.flowId,
        title: values.title,
        content: values.content,
        priority: values.priority,
        ccUserIds: values.ccUserIds,
        formData: values.formData ?? {},
        draft,
      });
      message.success(draft ? '草稿已保存' : '审批已提交');
      setSubmitOpen(false);
      await load();
      if (!draft) { setDetail(created); setDetailSource('submitted'); setDetailOpen(true); }
    } catch (e: any) {
      if (e?.errorFields) return;
      message.error(e?.message ?? '提交失败');
    } finally {
      setSubmitting(false);
    }
  };

  const openFlowEditor = (flow?: ApprovalFlow) => {
    setEditingFlow(flow ?? null);
    flowForm.resetFields();
    if (flow) {
      flowForm.setFieldsValue({
        name: flow.name,
        category: flow.category,
        description: flow.description,
        allowWithdraw: flow.settings?.allowWithdraw !== false,
        allowTransfer: flow.settings?.allowTransfer !== false,
        allowAddSign: flow.settings?.allowAddSign !== false,
        allowUrge: flow.settings?.allowUrge !== false,
        levels: flow.levels.map((l) => ({ ...l, mode: l.mode ?? 'any', allowRollback: l.allowRollback !== false })),
        formFields: (flow.formFields ?? []).map((f) => ({
          ...f,
          optionsText: (f.options ?? []).map((o) => o.value).join('\n'),
        })),
      });
    } else {
      flowForm.setFieldsValue({
        allowWithdraw: true, allowTransfer: true, allowAddSign: true, allowUrge: true,
        levels: [{ name: '审批', approverType: 'user', approverIds: [], mode: 'any', allowRollback: true }],
        formFields: [],
      });
    }
    setFlowOpen(true);
  };

  const saveFlow = async () => {
    try {
      const v = await flowForm.validateFields();
      const formFields: ApprovalField[] = (v.formFields ?? []).map((f: any) => ({
        id: f.id,
        label: f.label,
        type: f.type,
        ...(f.required ? { required: true } : {}),
        ...(f.placeholder ? { placeholder: f.placeholder } : {}),
        ...(f.help ? { help: f.help } : {}),
        ...(['select', 'multiselect', 'radio'].includes(f.type)
          ? {
              options: String(f.optionsText ?? '')
                .split(/\n|,/)
                .map((line) => line.trim())
                .filter(Boolean)
                .map((item) => ({ label: item, value: item })),
            }
          : {}),
      }));
      setSavingFlow(true);
      await approvalApi.saveFlow({
        ...(editingFlow ? { id: editingFlow.id } : {}),
        name: v.name,
        category: v.category,
        description: v.description,
        levels: v.levels,
        formFields,
        settings: {
          allowWithdraw: v.allowWithdraw !== false,
          allowTransfer: v.allowTransfer !== false,
          allowAddSign: v.allowAddSign !== false,
          allowUrge: v.allowUrge !== false,
        },
      });
      message.success('审批流程已保存');
      setFlowOpen(false);
      await load();
    } catch (e: any) {
      if (e?.errorFields) return;
      message.error(e?.message ?? '保存失败');
    } finally {
      setSavingFlow(false);
    }
  };

  const openDetail = async (row: ApprovalInstance, source: string) => {
    setDetailSource(source);
    setComment('');
    setDetailOpen(true);
    try {
      setDetail(await approvalApi.detail(row.id));
    } catch (e: any) {
      setDetail(row);
      message.error(e?.message ?? '加载审批详情失败');
    }
  };

  const refreshDetail = async (id: string) => {
    try { setDetail(await approvalApi.detail(id)); } catch { /* ignore */ }
    await load();
  };

  const doApprove = async (action: 'approve' | 'reject') => {
    if (!detail) return;
    if (action === 'reject' && !comment.trim()) { message.warning('拒绝时请填写审批意见'); return; }
    setActing(true);
    try {
      await (action === 'approve' ? approvalApi.approve(detail.id, comment.trim() || undefined) : approvalApi.reject(detail.id, comment.trim()));
      message.success(action === 'approve' ? '已同意' : '已拒绝');
      setComment('');
      await refreshDetail(detail.id);
    } catch (e: any) { message.error(e?.message ?? '操作失败'); } finally { setActing(false); }
  };

  const doCancel = async () => {
    if (!detail) return;
    setActing(true);
    try {
      await approvalApi.cancel(detail.id);
      message.success(detail.status === 'draft' ? '草稿已删除' : '已撤回');
      setDetailOpen(false);
      await load();
    } catch (e: any) { message.error(e?.message ?? '操作失败'); } finally { setActing(false); }
  };

  const doUrge = async () => {
    if (!detail) return;
    try {
      await approvalApi.urge(detail.id);
      message.success('已发送催办通知');
      await refreshDetail(detail.id);
    } catch (e: any) { message.error(e?.message ?? '催办失败'); }
  };

  const doSubmitDraft = async () => {
    if (!detail) return;
    setActing(true);
    try {
      await approvalApi.submitDraft(detail.id);
      message.success('审批已提交');
      await refreshDetail(detail.id);
    } catch (e: any) { message.error(e?.message ?? '提交失败'); } finally { setActing(false); }
  };

  const doComment = async () => {
    if (!detail || !comment.trim()) { message.warning('请输入评论内容'); return; }
    try {
      await approvalApi.comment(detail.id, comment.trim());
      setComment('');
      message.success('评论已发送');
      await refreshDetail(detail.id);
    } catch (e: any) { message.error(e?.message ?? '评论失败'); }
  };

  const submitActionModal = async () => {
    if (!detail || !actionModal) return;
    try {
      const v = await actionForm.validateFields();
      setActing(true);
      if (actionModal === 'transfer') {
        await approvalApi.transfer(detail.id, v.toUserId, v.comment);
        message.success('已转交');
      } else if (actionModal === 'addSign') {
        await approvalApi.addSign(detail.id, v.userIds, v.position ?? 'before', v.comment);
        message.success('已加签');
      } else {
        await approvalApi.rollback(detail.id, v.comment, v.targetLevel);
        message.success('已退回');
      }
      setActionModal(null);
      await refreshDetail(detail.id);
    } catch (e: any) {
      if (e?.errorFields) return;
      message.error(e?.message ?? '操作失败');
    } finally { setActing(false); }
  };

  const filterList = (list: ApprovalInstance[]) => {
    const kw = keyword.trim().toLowerCase();
    return list.filter((item) => {
      if (statusFilter && item.status !== statusFilter) return false;
      if (!kw) return true;
      return [item.title, item.serialNo, item.flowName, item.submittedByName]
        .filter(Boolean)
        .some((text) => String(text).toLowerCase().includes(kw));
    });
  };

  const currentLevel = detail?.levels?.find((l) => l.level === detail.currentLevel);
  const approverNames = (lv?: ApprovalLevel) => {
    if (!lv) return '—';
    return lv.approverIds.map((id) =>
      lv.approverType === 'user' ? (userMap.get(id) ?? id)
        : lv.approverType === 'team' ? (teamMap.get(id) ?? id)
          : (roleMap.get(id) ?? id)).join('、') || '—';
  };

  const instanceColumns: TableColumnsType<ApprovalInstance> = useMemo(() => [
    {
      title: '单号 / 标题', key: 'title', width: 280,
      render: (_, r) => (
        <Space direction="vertical" size={0}>
          <Space size={6}>
            {r.priority === 'urgent' && <Tag color="red">加急</Tag>}
            <Text strong style={{ cursor: 'pointer' }} onClick={() => void openDetail(r, activeTab)}>{r.title}</Text>
          </Space>
          <Text type="secondary" style={{ fontSize: 12 }}>{r.serialNo || r.id} · {r.flowName || r.flowId}</Text>
        </Space>
      ),
    },
    { title: '申请人', dataIndex: 'submittedByName', width: 120, render: (v) => v || '—' },
    {
      title: '状态', dataIndex: 'status', width: 100,
      render: (s: string) => <Tag color={STATUS_META[s]?.color}>{STATUS_META[s]?.label || s}</Tag>,
    },
    {
      title: '当前节点', key: 'level', width: 190,
      render: (_, r) => r.status === 'pending' ? `第 ${r.currentLevel}/${r.totalLevels} 级 · ${approverNames(r.levels.find((l) => l.level === r.currentLevel))}` : '—',
    },
    {
      title: '提交时间', dataIndex: 'submittedAt', width: 150,
      render: (v: string) => <span title={formatDateTime(v)}>{fromNow(v)}</span>,
    },
    {
      title: '操作', key: 'actions', width: 170, fixed: 'right',
      render: (_, r) => (
        <Space size={4}>
          <Button size="small" type="link" onClick={() => void openDetail(r, activeTab)}>查看</Button>
          {r.status === 'pending' && activeTab === 'pending' && <Button size="small" type="primary" onClick={() => void openDetail(r, activeTab)}>审批</Button>}
          {r.status === 'draft' && r.submittedById === me?.id && (
            <Button size="small" type="primary" onClick={async () => { try { await approvalApi.submitDraft(r.id); message.success('已提交'); await load(); } catch (e: any) { message.error(e?.message ?? '提交失败'); } }}>提交</Button>
          )}
        </Space>
      ),
    },
  ], [activeTab, me?.id, userMap, teamMap, roleMap]);

  const flowColumns: TableColumnsType<ApprovalFlow> = [
    { title: '流程名称', dataIndex: 'name', width: 200, render: (v, r) => <Space direction="vertical" size={0}><Text strong>{v}</Text><Text type="secondary" style={{ fontSize: 12 }}>{r.category || '未分类'} · {r.id}</Text></Space> },
    { title: '审批节点', key: 'levels', render: (_, r) => r.levels.map((l) => <Tag key={l.level}>{l.level}. {l.name || approverNames(l)}{l.mode === 'all' ? '（会签）' : '（或签）'}</Tag>) },
    { title: '自定义字段', key: 'fields', width: 130, render: (_, r) => `${(r.formFields ?? []).filter((f) => !['divider', 'description'].includes(f.type)).length} 个` },
    { title: '更新时间', dataIndex: 'updatedAt', width: 160, render: (v) => formatDateTime(v) },
    {
      title: '操作', key: 'ops', width: 150, render: (_, r) => (
        <Space>
          <Button type="link" size="small" onClick={() => openFlowEditor(r)}>编辑</Button>
          <Popconfirm title="删除该审批流程？" onConfirm={() => void approvalApi.deleteFlow(r.id).then(() => { message.success('已删除'); return load(); }).catch((e) => message.error(e?.message ?? '删除失败'))}>
            <Button type="link" size="small" danger>删除</Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const renderCustomField = (field: ApprovalField) => {
    if (field.type === 'divider') return <Divider style={{ margin: '8px 0' }} />;
    if (field.type === 'description') return <Alert type="info" showIcon message={field.label} description={field.help} style={{ marginBottom: 12 }} />;
    const placeholder = field.placeholder || `请输入${field.label}`;
    let control: React.ReactNode;
    if (field.type === 'textarea') control = <TextArea rows={3} placeholder={placeholder} />;
    else if (field.type === 'number' || field.type === 'amount') control = <Input type="number" placeholder={placeholder} />;
    else if (field.type === 'date') control = <Input type="date" />;
    else if (field.type === 'datetime') control = <Input type="datetime-local" />;
    else if (field.type === 'select' || field.type === 'radio') control = <ServhubSelect style={{ width: '100%' }} placeholder={`请选择${field.label}`} options={(field.options ?? []).map((o) => ({ value: o.value, label: o.label }))} />;
    else if (field.type === 'multiselect') control = <Select mode="multiple" style={{ width: '100%' }} placeholder={`请选择${field.label}`} options={(field.options ?? []).map((o) => ({ value: o.value, label: o.label }))} />;
    else if (field.type === 'checkbox') control = <Switch checkedChildren="是" unCheckedChildren="否" />;
    else if (field.type === 'switch') control = <Switch checkedChildren="开" unCheckedChildren="关" />;
    else if (field.type === 'user') control = <Select showSearch optionFilterProp="label" style={{ width: '100%' }} placeholder="请选择人员" options={userOptions} />;
    else if (field.type === 'userMulti') control = <Select mode="multiple" showSearch optionFilterProp="label" style={{ width: '100%' }} placeholder="请选择人员" options={userOptions} />;
    else control = <Input placeholder={placeholder} />;
    return (
      <Col xs={24} md={field.type === 'textarea' ? 24 : 12} key={field.id}>
        <Form.Item
          name={['formData', field.id]}
          label={field.label}
          valuePropName={['checkbox', 'switch'].includes(field.type) ? 'checked' : 'value'}
          tooltip={field.help}
          rules={field.required ? [{ required: true, message: `请填写${field.label}` }] : []}
        >
          {control}
        </Form.Item>
      </Col>
    );
  };

  const renderFormData = (inst: ApprovalInstance) => {
    const fields = inst.formSchema ?? [];
    if (!fields.length) return null;
    return (
      <Descriptions size="small" column={2} bordered style={{ marginBottom: 16 }}>
        {fields.map((f) => {
          if (f.type === 'divider') return null;
          if (f.type === 'description') return <Descriptions.Item key={f.id} label={f.label} span={2}>{f.help || '—'}</Descriptions.Item>;
          const raw = inst.formData?.[f.id];
          let text = '—';
          if (raw !== undefined && raw !== null && raw !== '') {
            if (Array.isArray(raw)) text = raw.map((v) => (f.type === 'userMulti' || f.type === 'user' ? (userMap.get(String(v)) ?? String(v)) : String(v))).join('、');
            else if (f.type === 'user') text = userMap.get(String(raw)) ?? String(raw);
            else if (f.type === 'checkbox' || f.type === 'switch') text = raw ? '是' : '否';
            else if ((f.type === 'select' || f.type === 'radio') && f.options) text = f.options.find((o) => o.value === String(raw))?.label ?? String(raw);
            else text = String(raw);
          }
          return <Descriptions.Item key={f.id} label={f.label}>{text}</Descriptions.Item>;
        })}
      </Descriptions>
    );
  };

  const canAct = detail?.status === 'pending' && detailSource === 'pending';
  const isApplicant = detail && me && detail.submittedById === me.id;

  return (
    <div>
      <Card
        title="OA 审批中心"
        extra={
          <Space>
            <Button icon={<ReloadOutlined />} onClick={() => void load()}>刷新</Button>
            <Button type="primary" icon={<PlusOutlined />} onClick={openSubmit}>发起审批</Button>
          </Space>
        }
      >
        <Space wrap style={{ marginBottom: 12 }}>
          <Input.Search allowClear placeholder="搜索标题 / 单号 / 申请人" style={{ width: 240 }} value={keyword} onChange={(e) => setKeyword(e.target.value)} />
          <ServhubSelect
            style={{ width: 140 }}
            value={statusFilter}
            options={[{ value: '', label: '全部状态' }, ...Object.entries(STATUS_META).map(([value, meta]) => ({ value, label: meta.label }))]}
            onChange={(v) => setStatusFilter(String(v ?? ''))}
          />
        </Space>
        <Spin spinning={loading}>
          <Tabs
            activeKey={activeTab}
            onChange={setActiveTab}
            items={[
              { key: 'pending', label: `待我审批 (${pending.length})`, children: <Table rowKey="id" size="small" columns={instanceColumns} dataSource={filterList(pending)} pagination={{ pageSize: 10 }} scroll={{ x: 980 }} /> },
              { key: 'submitted', label: `我发起的 (${submitted.length})`, children: <Table rowKey="id" size="small" columns={instanceColumns} dataSource={filterList(submitted)} pagination={{ pageSize: 10 }} scroll={{ x: 980 }} /> },
              { key: 'cc', label: `抄送我的 (${ccList.length})`, children: <Table rowKey="id" size="small" columns={instanceColumns} dataSource={filterList(ccList)} pagination={{ pageSize: 10 }} scroll={{ x: 980 }} /> },
              { key: 'all', label: `全部审批 (${allList.length})`, children: <Table rowKey="id" size="small" columns={instanceColumns} dataSource={filterList(allList)} pagination={{ pageSize: 10 }} scroll={{ x: 980 }} /> },
              { key: 'flows', label: `流程管理 (${flows.length})`, children: (
                <div>
                  <Button type="primary" icon={<PlusOutlined />} style={{ marginBottom: 10 }} onClick={() => openFlowEditor()}>新建审批流程</Button>
                  <Table rowKey="id" size="small" columns={flowColumns} dataSource={flows} pagination={{ pageSize: 10 }} scroll={{ x: 980 }} />
                </div>
              ) },
            ]}
          />
        </Spin>
      </Card>

      {/* 发起审批 */}
      <Modal title="发起审批" open={submitOpen} width={860} onCancel={() => setSubmitOpen(false)} destroyOnClose footer={[
        <Button key="draft" loading={submitting} onClick={() => void doSubmit(true)}>保存草稿</Button>,
        <Button key="cancel" onClick={() => setSubmitOpen(false)}>取消</Button>,
        <Button key="submit" type="primary" loading={submitting} onClick={() => void doSubmit(false)}>提交审批</Button>,
      ]}>
        <Form form={submitForm} layout="vertical" preserve={false}>
          <Row gutter={12}>
            <Col xs={24} md={12}>
              <Form.Item name="flowId" label="审批流程" rules={[{ required: true, message: '请选择审批流程' }]}>
                <ServhubSelect style={{ width: '100%' }} placeholder="请选择审批流程" options={flows.map((f) => ({ value: f.id, label: `${f.category ? `[${f.category}] ` : ''}${f.name}` }))} onChange={(v) => { setSubmitFlowId(v ? String(v) : undefined); submitForm.setFieldValue('formData', {}); }} />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item name="priority" label="优先级" initialValue="normal">
                <Radio.Group options={[{ value: 'normal', label: '普通' }, { value: 'urgent', label: '加急' }]} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="title" label="审批标题" rules={[{ required: true, message: '请输入审批标题' }]}>
            <Input placeholder="如：12 月差旅报销申请" maxLength={100} showCount />
          </Form.Item>
          <Form.Item name="content" label="申请说明">
            <TextArea rows={3} placeholder="补充说明（可选）" maxLength={2000} />
          </Form.Item>
          {selectedFlow ? (
            <>
              <Divider orientation="left" style={{ margin: '8px 0 12px', fontSize: 13 }}>表单信息</Divider>
              <Row gutter={12}>{(selectedFlow.formFields ?? []).map(renderCustomField)}</Row>
              {!(selectedFlow.formFields ?? []).length && <Text type="secondary">该流程未配置自定义字段，可直接填写标题与说明提交。</Text>}
            </>
          ) : null}
          <Form.Item name="ccUserIds" label="抄送人" style={{ marginTop: 8 }}>
            <Select mode="multiple" showSearch optionFilterProp="label" allowClear placeholder="审批提交后抄送给相关人员（可选）" options={userOptions} />
          </Form.Item>
        </Form>
      </Modal>

      {/* 新建/编辑流程 */}
      <Modal title={editingFlow ? '编辑审批流程' : '新建审批流程'} open={flowOpen} width={920} onCancel={() => setFlowOpen(false)} onOk={() => void saveFlow()} okText="保存流程" confirmLoading={savingFlow} destroyOnClose>
        <Form form={flowForm} layout="vertical" preserve={false}>
          <Row gutter={12}>
            <Col xs={24} md={12}><Form.Item name="name" label="流程名称" rules={[{ required: true, message: '请输入流程名称' }]}><Input placeholder="如：费用报销审批" maxLength={50} /></Form.Item></Col>
            <Col xs={24} md={6}><Form.Item name="category" label="分类"><Input placeholder="人事 / 财务 / 行政" maxLength={30} /></Form.Item></Col>
            <Col xs={24} md={6}><Form.Item name="description" label="说明"><Input placeholder="流程用途说明" maxLength={100} /></Form.Item></Col>
          </Row>

          <Divider orientation="left" style={{ fontSize: 13 }}>审批节点</Divider>
          <Form.List name="levels" rules={[{ validator: async (_, list) => { if (!list?.length) throw new Error('至少需要 1 个审批级别'); if (list.length > 10) throw new Error('最多 10 个审批级别'); } }]}>
            {(fields, { add, remove }, { errors }) => (
              <>
                {fields.map((field, idx) => {
                  const type = watchedLevels?.[field.name]?.approverType ?? 'user';
                  const options = type === 'team' ? teams.map((t) => ({ value: t.id, label: t.name })) : type === 'role' ? roles.map((r) => ({ value: r.id, label: r.label || r.name })) : userOptions;
                  return (
                    <Card key={field.key} size="small" style={{ marginBottom: 10 }} bodyStyle={{ padding: 12 }}>
                      <Row gutter={10} align="middle">
                        <Col flex="42px"><Tag>{idx + 1}</Tag></Col>
                        <Col flex="160px"><Form.Item name={[field.name, 'name']} style={{ marginBottom: 0 }}><Input placeholder="节点名称（可选）" /></Form.Item></Col>
                        <Col flex="130px"><Form.Item name={[field.name, 'approverType']} rules={[{ required: true }]} style={{ marginBottom: 0 }}><ServhubSelect style={{ width: '100%' }} options={APPROVER_TYPE_OPTIONS} onChange={() => flowForm.setFieldValue(['levels', field.name, 'approverIds'], [])} /></Form.Item></Col>
                        <Col flex="auto"><Form.Item name={[field.name, 'approverIds']} rules={[{ required: true, message: '请选择审批人' }]} style={{ marginBottom: 0 }}><Select mode="multiple" showSearch optionFilterProp="label" style={{ width: '100%' }} placeholder="选择审批人" options={options} /></Form.Item></Col>
                        <Col flex="120px"><Form.Item name={[field.name, 'mode']} style={{ marginBottom: 0 }}><ServhubSelect style={{ width: '100%' }} options={[{ value: 'any', label: '或签' }, { value: 'all', label: '会签' }]} /></Form.Item></Col>
                        <Col flex="none"><Form.Item name={[field.name, 'allowRollback']} valuePropName="checked" style={{ marginBottom: 0 }}><Switch checkedChildren="可退回" unCheckedChildren="禁退回" /></Form.Item></Col>
                        <Col flex="none"><Button type="text" danger disabled={fields.length <= 1} onClick={() => remove(field.name)}>删除</Button></Col>
                      </Row>
                    </Card>
                  );
                })}
                <Form.ErrorList errors={errors} />
                {fields.length < 10 && <Button type="dashed" block onClick={() => add({ approverType: 'user', approverIds: [], mode: 'any', allowRollback: true })}>+ 添加审批节点</Button>}
              </>
            )}
          </Form.List>

          <Divider orientation="left" style={{ fontSize: 13, marginTop: 18 }}>自定义表单字段</Divider>
          <Form.List name="formFields">
            {(fields, { add, remove }) => (
              <>
                {fields.map((field, idx) => {
                  const type = watchedFields?.[field.name]?.type ?? 'text';
                  return (
                    <Card key={field.key} size="small" style={{ marginBottom: 10 }} bodyStyle={{ padding: 12 }}>
                      <Row gutter={10} align="middle">
                        <Col flex="42px"><Tag>{idx + 1}</Tag></Col>
                        <Col flex="140px"><Form.Item name={[field.name, 'id']} rules={[{ required: true, message: '字段标识必填' }, { pattern: /^[A-Za-z_][A-Za-z0-9_]{0,31}$/, message: '字母开头，字母数字下划线' }]} style={{ marginBottom: 0 }}><Input placeholder="字段标识 key" /></Form.Item></Col>
                        <Col flex="150px"><Form.Item name={[field.name, 'label']} rules={[{ required: true, message: '字段名称必填' }]} style={{ marginBottom: 0 }}><Input placeholder="显示名称" /></Form.Item></Col>
                        <Col flex="150px"><Form.Item name={[field.name, 'type']} style={{ marginBottom: 0 }}><ServhubSelect style={{ width: '100%' }} options={FIELD_TYPE_OPTIONS} /></Form.Item></Col>
                        <Col flex="auto"><Form.Item name={[field.name, 'placeholder']} style={{ marginBottom: 0 }}><Input placeholder="占位提示（可选）" /></Form.Item></Col>
                        {['select', 'multiselect', 'radio'].includes(type) ? (
                          <Col flex="220px"><Form.Item name={[field.name, 'optionsText']} rules={[{ required: true, message: '请填写选项，每行一个' }]} style={{ marginBottom: 0 }}><Input.TextArea rows={2} placeholder="选项，每行一个" /></Form.Item></Col>
                        ) : null}
                        <Col flex="none"><Form.Item name={[field.name, 'required']} valuePropName="checked" style={{ marginBottom: 0 }}><Switch checkedChildren="必填" unCheckedChildren="选填" /></Form.Item></Col>
                        <Col flex="none"><Button type="text" danger onClick={() => remove(field.name)}>删除</Button></Col>
                      </Row>
                    </Card>
                  );
                })}
                <Button type="dashed" block onClick={() => add({ id: `field_${fields.length + 1}`, label: '', type: 'text', required: false })}>+ 添加自定义字段</Button>
              </>
            )}
          </Form.List>

          <Divider orientation="left" style={{ fontSize: 13, marginTop: 18 }}>流程行为</Divider>
          <Row gutter={16}>
            <Col><Form.Item name="allowWithdraw" label="允许申请人撤回" valuePropName="checked"><Switch /></Form.Item></Col>
            <Col><Form.Item name="allowTransfer" label="允许转交" valuePropName="checked"><Switch /></Form.Item></Col>
            <Col><Form.Item name="allowAddSign" label="允许加签" valuePropName="checked"><Switch /></Form.Item></Col>
            <Col><Form.Item name="allowUrge" label="允许催办" valuePropName="checked"><Switch /></Form.Item></Col>
          </Row>
        </Form>
      </Modal>

      {/* 审批详情 */}
      <Drawer title={detail ? `${detail.serialNo || ''} ${detail.title}` : '审批详情'} width={760} open={detailOpen} onClose={() => { setDetailOpen(false); setDetail(null); }} destroyOnClose>
        {detail ? (
          <Spin spinning={acting}>
            <Descriptions size="small" column={2} bordered style={{ marginBottom: 16 }}>
              <Descriptions.Item label="状态"><Tag color={STATUS_META[detail.status]?.color}>{STATUS_META[detail.status]?.label || detail.status}</Tag>{detail.priority === 'urgent' && <Tag color="red">加急</Tag>}</Descriptions.Item>
              <Descriptions.Item label="流程">{detail.flowName || detail.flowId}</Descriptions.Item>
              <Descriptions.Item label="申请人">{detail.submittedByName || '—'}</Descriptions.Item>
              <Descriptions.Item label="当前节点">{detail.status === 'pending' ? `第 ${detail.currentLevel}/${detail.totalLevels} 级` : '—'}</Descriptions.Item>
              <Descriptions.Item label="提交时间">{formatDateTime(detail.submittedAt)}</Descriptions.Item>
              <Descriptions.Item label="完成时间">{detail.finishedAt ? formatDateTime(detail.finishedAt) : '—'}</Descriptions.Item>
              <Descriptions.Item label="当前审批人" span={2}>{detail.status === 'pending' ? approverNames(currentLevel) : '—'}</Descriptions.Item>
              {detail.ccUserIds?.length ? <Descriptions.Item label="抄送人" span={2}>{detail.ccUserIds.map((id) => userMap.get(id) ?? id).join('、')}</Descriptions.Item> : null}
              {detail.content ? <Descriptions.Item label="申请说明" span={2}>{detail.content}</Descriptions.Item> : null}
            </Descriptions>

            {renderFormData(detail)}

            <Divider orientation="left" style={{ fontSize: 13 }}>审批流程</Divider>
            <div style={{ marginBottom: 16 }}>
              {detail.levels.map((lv) => (
                <Tag key={lv.level} color={lv.level === detail.currentLevel && detail.status === 'pending' ? 'processing' : lv.level < detail.currentLevel ? 'success' : 'default'}>
                  {lv.level}. {lv.name || '审批'} · {approverNames(lv)}{lv.mode === 'all' ? '（会签）' : '（或签）'}
                </Tag>
              ))}
            </div>

            <Divider orientation="left" style={{ fontSize: 13 }}>审批动态</Divider>
            <Timeline
              items={detail.steps.map((step) => ({
                color: step.action === 'reject' ? 'red' : step.action === 'approve' ? 'green' : step.action === 'cancel' || step.action === 'rollback' ? 'orange' : 'blue',
                children: (
                  <div>
                    <Text strong>{step.userName}</Text> <Tag>{ACTION_LABEL[step.action] || step.action}</Tag>
                    {step.targetUserName ? <span> → {step.targetUserName}</span> : null}
                    <span style={{ color: '#888', marginLeft: 8, fontSize: 12 }}>{formatDateTime(step.at)}</span>
                    {step.comment ? <Paragraph style={{ margin: '4px 0 0' }}>{step.comment}</Paragraph> : null}
                  </div>
                ),
              }))}
            />

            {detail.status !== 'draft' && detail.status !== 'cancelled' && detail.status ? (
              <div style={{ marginTop: 12 }}>
                <TextArea rows={2} placeholder="填写审批意见 / 评论（拒绝时必填）" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={500} />
                <Space wrap style={{ marginTop: 10 }}>
                  {canAct && (
                    <>
                      <Button type="primary" onClick={() => void doApprove('approve')} loading={acting}>同意</Button>
                      <Button danger onClick={() => void doApprove('reject')} loading={acting}>拒绝</Button>
                      <Button onClick={() => { actionForm.resetFields(); actionForm.setFieldsValue({ targetLevel: detail.levels.filter((l) => l.level < detail.currentLevel).sort((a, b) => b.level - a.level)[0]?.level }); setActionModal('rollback'); }}>退回</Button>
                      <Button onClick={() => { actionForm.resetFields(); actionForm.setFieldsValue({ position: 'before' }); setActionModal('transfer'); }}>转交</Button>
                      <Button onClick={() => { actionForm.resetFields(); actionForm.setFieldsValue({ position: 'before' }); setActionModal('addSign'); }}>加签</Button>
                    </>
                  )}
                  {isApplicant && detail.status === 'pending' && <Button onClick={() => void doUrge()}>催办</Button>}
                  {detail.status === 'pending' && <Button onClick={() => void doComment()}>发表评论</Button>}
                  {isApplicant && detail.status === 'pending' && (
                    <Popconfirm title="确认撤回该申请？" onConfirm={() => void doCancel()}><Button danger>撤回</Button></Popconfirm>
                  )}
                </Space>
              </div>
            ) : null}
            {detail.status === 'draft' && isApplicant ? (
              <Space style={{ marginTop: 12 }}>
                <Button type="primary" loading={acting} onClick={() => void doSubmitDraft()}>提交审批</Button>
                <Popconfirm title="删除该草稿？" onConfirm={() => void doCancel()}><Button danger>删除草稿</Button></Popconfirm>
              </Space>
            ) : null}
          </Spin>
        ) : null}
      </Drawer>

      {/* 转交 / 加签 / 退回 弹窗 */}
      <Modal
        title={actionModal === 'transfer' ? '转交审批' : actionModal === 'addSign' ? '加签' : '退回审批'}
        open={actionModal !== null}
        onCancel={() => setActionModal(null)}
        onOk={() => void submitActionModal()}
        confirmLoading={acting}
        destroyOnClose
      >
        <Form form={actionForm} layout="vertical" preserve={false}>
          {actionModal === 'transfer' && (
            <Form.Item name="toUserId" label="转交给" rules={[{ required: true, message: '请选择转交对象' }]}>
              <Select showSearch optionFilterProp="label" placeholder="选择成员" options={userOptions} />
            </Form.Item>
          )}
          {actionModal === 'addSign' && (
            <>
              <Form.Item name="userIds" label="加签人" rules={[{ required: true, message: '请选择加签人' }]}>
                <Select mode="multiple" showSearch optionFilterProp="label" placeholder="选择成员" options={userOptions} />
              </Form.Item>
              <Form.Item name="position" label="加签位置" initialValue="before">
                <Radio.Group options={[{ value: 'before', label: '当前节点会签（共同审批）' }, { value: 'after', label: '下一节点加签' }]} />
              </Form.Item>
            </>
          )}
          {actionModal === 'rollback' && (
            <Form.Item name="targetLevel" label="退回至" rules={[{ required: true, message: '请选择退回节点' }]}>
              <ServhubSelect style={{ width: '100%' }} options={(detail?.levels ?? []).filter((l) => l.level < (detail?.currentLevel ?? 1)).sort((a, b) => b.level - a.level).map((l) => ({ value: String(l.level), label: `第 ${l.level} 级${l.name ? ` · ${l.name}` : ''}` }))} />
            </Form.Item>
          )}
          <Form.Item name="comment" label="说明 / 审批意见">
            <TextArea rows={3} placeholder="可选" maxLength={500} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
