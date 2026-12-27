import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  DatePicker,
  Descriptions,
  Drawer,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
  Typography,
  message,
} from 'antd';
import { DeleteOutlined, PlusOutlined, SaveOutlined } from '@ant-design/icons';
import dayjs, { Dayjs } from 'dayjs';
import { extrasRequest } from './management-api';

const dateText = (value?: string | null) => (value ? dayjs(value).format('YYYY-MM-DD') : '—');

const CONTRACT_TYPE_LABELS: Record<string, string> = {
  labor: '劳动合同', intern: '实习协议', service: '劳务合同', dispatch: '派遣协议', other: '其他',
};
const CONTRACT_STATUS_LABELS: Record<string, string> = {
  active: '履行中', expired: '已到期', terminated: '已终止', pending: '待生效',
};
const CHANGE_TYPE_LABELS: Record<string, string> = {
  onboard: '入职', regularize: '转正', transfer: '调岗', promotion: '晋升', salary: '调薪', leave: '离职', contract: '合同', other: '其他',
};
const EDUCATION_OPTIONS = ['高中及以下', '大专', '本科', '硕士', '博士', '其他'].map((value) => ({ value, label: value }));
const MARITAL_OPTIONS = ['未婚', '已婚', '离异', '其他'].map((value) => ({ value, label: value }));

function statusTag(status: string) {
  const color = status === 'active' || status === 'approved' ? 'green'
    : status === 'pending' ? 'gold'
      : status === 'rejected' || status === 'terminated' ? 'red'
        : 'default';
  return <Tag color={color}>{CONTRACT_STATUS_LABELS[status] ?? status}</Tag>;
}

/** 员工 360° 档案抽屉：档案信息 / 劳动合同 / 异动记录 / 转正与离职办理 */
export function EmployeeProfileDrawer({
  employeeId,
  open,
  onClose,
  onChanged,
  departments = [],
}: {
  employeeId: string | null;
  open: boolean;
  onClose: () => void;
  onChanged: () => void;
  departments?: Array<{ id: string; name: string }>;
}) {
  const [loading, setLoading] = useState(false);
  const [profile, setProfile] = useState<Record<string, any> | null>(null);
  const [saving, setSaving] = useState(false);
  const [infoForm] = Form.useForm();
  const [contractOpen, setContractOpen] = useState(false);
  const [contractForm] = Form.useForm();
  const [changeOpen, setChangeOpen] = useState(false);
  const [changeForm] = Form.useForm();
  const [actionForm] = Form.useForm();
  const [activeTab, setActiveTab] = useState('info');

  const load = useCallback(async () => {
    if (!employeeId) return;
    setLoading(true);
    try {
      const result = await extrasRequest<Record<string, any>>(`profile/${employeeId}`);
      setProfile(result);
      const emp = result.employee ?? {};
      infoForm.setFieldsValue({
        ...emp,
        birthDate: emp.birthDate ? dayjs(emp.birthDate) : null,
        hireDate: emp.hireDate ? dayjs(emp.hireDate) : null,
        probationEndDate: emp.probationEndDate ? dayjs(emp.probationEndDate) : null,
        specialAdditionalDeduction: Number(emp.specialAdditionalDeduction ?? 0),
      });
    } catch {
      // HTTP 层统一提示
    } finally {
      setLoading(false);
    }
  }, [employeeId, infoForm]);

  useEffect(() => {
    if (open && employeeId) {
      setActiveTab('info');
      void load();
    } else if (!open) {
      setProfile(null);
    }
  }, [open, employeeId, load]);

  const saveInfo = async () => {
    if (!employeeId) return;
    const values = await infoForm.validateFields();
    setSaving(true);
    try {
      await extrasRequest(`profile/${employeeId}`, 'PATCH', {
        idCard: values.idCard || null,
        birthDate: values.birthDate ? values.birthDate.format('YYYY-MM-DD') : null,
        address: values.address || null,
        education: values.education || null,
        maritalStatus: values.maritalStatus || null,
        bankName: values.bankName || null,
        bankAccount: values.bankAccount || null,
        emergencyContact: values.emergencyContact || null,
        emergencyPhone: values.emergencyPhone || null,
        workLocation: values.workLocation || null,
        probationEndDate: values.probationEndDate ? values.probationEndDate.format('YYYY-MM-DD') : null,
        hireDate: values.hireDate ? values.hireDate.format('YYYY-MM-DD') : null,
        socialInsuranceBase: values.socialInsuranceBase ?? null,
        housingFundBase: values.housingFundBase ?? null,
        specialAdditionalDeduction: Number(values.specialAdditionalDeduction ?? 0),
      });
      message.success('档案已保存');
      await load();
      onChanged();
    } finally {
      setSaving(false);
    }
  };

  const saveContract = async () => {
    if (!employeeId) return;
    const values = await contractForm.validateFields();
    setSaving(true);
    try {
      await extrasRequest(`employees/${employeeId}/contracts`, 'POST', {
        ...values,
        startDate: values.startDate.format('YYYY-MM-DD'),
        endDate: values.endDate.format('YYYY-MM-DD'),
        probationMonths: Number(values.probationMonths ?? 0),
      });
      message.success('合同已登记');
      setContractOpen(false);
      contractForm.resetFields();
      await load();
      onChanged();
    } finally {
      setSaving(false);
    }
  };

  const saveChange = async () => {
    if (!employeeId) return;
    const values = await changeForm.validateFields();
    setSaving(true);
    try {
      await extrasRequest(`employees/${employeeId}/changes`, 'POST', {
        ...values,
        effectiveDate: values.effectiveDate.format('YYYY-MM-DD'),
      });
      message.success('异动已记录');
      setChangeOpen(false);
      changeForm.resetFields();
      await load();
      onChanged();
    } finally {
      setSaving(false);
    }
  };

  const doAction = async (action: 'regularize' | 'terminate') => {
    if (!employeeId) return;
    const values = await actionForm.validateFields();
    setSaving(true);
    try {
      if (action === 'regularize') {
        await extrasRequest(`employees/${employeeId}/regularize`, 'POST', {
          regularDate: values.date.format('YYYY-MM-DD'),
          remark: values.remark || '',
        });
        message.success('已办理转正');
      } else {
        await extrasRequest(`employees/${employeeId}/terminate`, 'POST', {
          leaveDate: values.date.format('YYYY-MM-DD'),
          leaveReason: values.remark || '个人原因',
        });
        message.success('已办理离职，账号与后续排班已同步停用');
        onClose();
      }
      actionForm.resetFields();
      await load();
      onChanged();
    } finally {
      setSaving(false);
    }
  };

  const employee = profile?.employee ?? {};
  const contracts: Array<Record<string, any>> = profile?.contracts ?? [];
  const changes: Array<Record<string, any>> = profile?.changes ?? [];
  const pendingRequests: Array<Record<string, any>> = (profile?.requests ?? []).filter((item: Record<string, any>) => item.status === 'pending');

  return (
    <Drawer
      title={`员工档案 · ${employee.name ?? ''}`}
      open={open}
      onClose={onClose}
      width={920}
      destroyOnHidden
      styles={{ body: { paddingTop: 12 } }}
    >
      <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        items={[
          {
            key: 'info',
            label: '档案信息',
            children: (
              <Form form={infoForm} layout="vertical">
                <div className="hrms-form-grid">
                  <Form.Item name="idCard" label="身份证号"><Input maxLength={18} placeholder="用于合同与个税申报" /></Form.Item>
                  <Form.Item name="birthDate" label="出生日期"><DatePicker style={{ width: '100%' }} /></Form.Item>
                  <Form.Item name="education" label="学历"><Select allowClear options={EDUCATION_OPTIONS} /></Form.Item>
                  <Form.Item name="maritalStatus" label="婚姻状况"><Select allowClear options={MARITAL_OPTIONS} /></Form.Item>
                  <Form.Item name="hireDate" label="入职日期"><DatePicker style={{ width: '100%' }} /></Form.Item>
                  <Form.Item name="probationEndDate" label="试用期结束日期"><DatePicker style={{ width: '100%' }} /></Form.Item>
                  <Form.Item name="workLocation" label="工作地点"><Input /></Form.Item>
                  <Form.Item name="emergencyContact" label="紧急联系人"><Input /></Form.Item>
                  <Form.Item name="emergencyPhone" label="紧急联系电话"><Input /></Form.Item>
                  <Form.Item name="bankName" label="开户行"><Input /></Form.Item>
                  <Form.Item name="bankAccount" label="银行卡号"><Input /></Form.Item>
                  <Form.Item name="address" label="居住地址"><Input /></Form.Item>
                  <Form.Item name="socialInsuranceBase" label="社保缴费基数（元，空为岗位底薪）"><InputNumber min={0} style={{ width: '100%' }} /></Form.Item>
                  <Form.Item name="housingFundBase" label="公积金缴费基数（元，空为岗位底薪）"><InputNumber min={0} style={{ width: '100%' }} /></Form.Item>
                  <Form.Item name="specialAdditionalDeduction" label="每月专项附加扣除合计（元）"><InputNumber min={0} max={100000} style={{ width: '100%' }} /></Form.Item>
                </div>
                <Space>
                  <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={() => void saveInfo()}>保存档案</Button>
                  <Typography.Text type="secondary">社保/公积金基数与专项附加扣除会影响工资表中的五险一金与累计预扣个税。</Typography.Text>
                </Space>
              </Form>
            ),
          },
          {
            key: 'contract',
            label: `劳动合同（${contracts.length}）`,
            children: (
              <>
                <Space style={{ marginBottom: 12 }}>
                  <Button type="primary" icon={<PlusOutlined />} onClick={() => { contractForm.setFieldsValue({ type: 'labor', probationMonths: 3, startDate: dayjs(), endDate: dayjs().add(3, 'year') }); setContractOpen(true); }}>登记合同</Button>
                </Space>
                {contracts.length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无劳动合同" /> : (
                  <Table
                    rowKey="id"
                    size="small"
                    pagination={false}
                    dataSource={contracts}
                    columns={[
                      { title: '合同编号', dataIndex: 'contractNo' },
                      { title: '类型', dataIndex: 'type', render: (v: string) => CONTRACT_TYPE_LABELS[v] ?? v },
                      { title: '开始日期', dataIndex: 'startDate', render: dateText },
                      { title: '结束日期', dataIndex: 'endDate', render: dateText },
                      { title: '试用期', dataIndex: 'probationMonths', render: (v: number) => (v ? `${v} 个月` : '无') },
                      { title: '状态', dataIndex: 'status', render: statusTag },
                      { title: '操作', render: (_: unknown, record: Record<string, any>) => (
                        <Popconfirm title="删除该合同记录？" onConfirm={() => void extrasRequest(`employees/${employeeId}/contracts/${record.id}`, 'DELETE').then(async () => { message.success('已删除'); await load(); onChanged(); })}>
                          <Button size="small" danger icon={<DeleteOutlined />} />
                        </Popconfirm>
                      ) },
                    ]}
                  />
                )}
              </>
            ),
          },
          {
            key: 'changes',
            label: `异动记录（${changes.length}）`,
            children: (
              <>
                <Alert type="info" showIcon style={{ marginBottom: 12 }} message="记录入职、转正、调岗、晋升、调薪、合同与离职等关键节点，便于追溯。" action={<Button size="small" onClick={() => { changeForm.setFieldsValue({ type: 'transfer', effectiveDate: dayjs() }); setChangeOpen(true); }}>登记异动</Button>} />
                {changes.length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无异动记录" /> : (
                  <Table
                    rowKey="id"
                    size="small"
                    pagination={{ pageSize: 10 }}
                    dataSource={changes}
                    columns={[
                      { title: '生效日期', dataIndex: 'effectiveDate', render: dateText },
                      { title: '类型', dataIndex: 'type', render: (v: string) => <Tag>{CHANGE_TYPE_LABELS[v] ?? v}</Tag> },
                      { title: '事项', dataIndex: 'title' },
                      { title: '备注', dataIndex: 'remark', render: (v: string) => v || '—' },
                    ]}
                  />
                )}
              </>
            ),
          },
          {
            key: 'action',
            label: '转正与离职',
            children: (
              <Space direction="vertical" size={16} style={{ width: '100%' }}>
                <Descriptions size="small" column={2} bordered>
                  <Descriptions.Item label="当前状态">{employee.isActive ? '在职' : '离职'}</Descriptions.Item>
                  <Descriptions.Item label="转正日期">{dateText(employee.regularDate)}</Descriptions.Item>
                  <Descriptions.Item label="离职日期">{dateText(employee.leaveDate)}</Descriptions.Item>
                  <Descriptions.Item label="离职原因">{employee.leaveReason || '—'}</Descriptions.Item>
                  <Descriptions.Item label="待审批考勤申请">{pendingRequests.length} 条</Descriptions.Item>
                  <Descriptions.Item label="岗位底薪">{employee.position?.baseSalary != null ? `¥${employee.position.baseSalary}` : '—'}</Descriptions.Item>
                </Descriptions>
                <Form form={actionForm} layout="vertical" initialValues={{ date: dayjs() }}>
                  <div className="hrms-form-grid">
                    <Form.Item name="date" label="生效日期" rules={[{ required: true, message: '请选择日期' }]}><DatePicker style={{ width: '100%' }} /></Form.Item>
                    <Form.Item name="remark" label="说明 / 离职原因"><Input maxLength={200} /></Form.Item>
                  </div>
                  <Space wrap>
                    <Popconfirm title="确认为该员工办理转正？" onConfirm={() => void doAction('regularize')}>
                      <Button loading={saving} disabled={!employee.isActive}>办理转正</Button>
                    </Popconfirm>
                    <Popconfirm title="确认办理离职？离职后账号停用、未来排班与待审批申请会自动处理。" onConfirm={() => void doAction('terminate')}>
                      <Button danger loading={saving} disabled={!employee.isActive}>办理离职</Button>
                    </Popconfirm>
                  </Space>
                </Form>
              </Space>
            ),
          },
        ]}
      />

      <Modal title="登记劳动合同" open={contractOpen} onCancel={() => setContractOpen(false)} onOk={() => void saveContract()} confirmLoading={saving} destroyOnHidden>
        <Form form={contractForm} layout="vertical">
          <div className="hrms-form-grid">
            <Form.Item name="contractNo" label="合同编号" rules={[{ required: true, message: '请填写合同编号' }]}><Input /></Form.Item>
            <Form.Item name="type" label="合同类型" rules={[{ required: true }]}><Select options={Object.entries(CONTRACT_TYPE_LABELS).map(([value, label]) => ({ value, label }))} /></Form.Item>
            <Form.Item name="startDate" label="开始日期" rules={[{ required: true }]}><DatePicker style={{ width: '100%' }} /></Form.Item>
            <Form.Item name="endDate" label="结束日期" rules={[{ required: true }]}><DatePicker style={{ width: '100%' }} /></Form.Item>
            <Form.Item name="probationMonths" label="试用期（月）"><InputNumber min={0} max={12} style={{ width: '100%' }} /></Form.Item>
            <Form.Item name="remark" label="备注"><Input /></Form.Item>
          </div>
        </Form>
      </Modal>

      <Modal title="登记人事异动" open={changeOpen} onCancel={() => setChangeOpen(false)} onOk={() => void saveChange()} confirmLoading={saving} destroyOnHidden>
        <Form form={changeForm} layout="vertical">
          <div className="hrms-form-grid">
            <Form.Item name="type" label="异动类型" rules={[{ required: true }]}>
              <Select options={['regularize', 'transfer', 'promotion', 'salary', 'other'].map((value) => ({ value, label: CHANGE_TYPE_LABELS[value] }))} />
            </Form.Item>
            <Form.Item name="effectiveDate" label="生效日期" rules={[{ required: true }]}><DatePicker style={{ width: '100%' }} /></Form.Item>
            <Form.Item name="title" label="事项标题"><Input placeholder="如：调至交付二部" /></Form.Item>
            <Form.Item name="baseSalaryAdjust" label="调整后岗位底薪（元，可选）"><InputNumber min={0} style={{ width: '100%' }} /></Form.Item>
            <Form.Item name="departmentId" label="调整后部门（可选）">
              <Select allowClear options={departments.map((item) => ({ value: item.id, label: item.name }))} />
            </Form.Item>
            <Form.Item name="remark" label="备注"><Input /></Form.Item>
          </div>
        </Form>
      </Modal>
    </Drawer>
  );
}

/** 假期余额面板：展示年假/调休额度与已用天数，可按司龄生成或手工调整总额度 */
export function LeaveBalancePanel({
  year,
  balances,
  onRefresh,
}: {
  year: number;
  balances: Array<Record<string, any>>;
  onRefresh: () => void | Promise<void>;
}) {
  const [savingId, setSavingId] = useState<string | null>(null);
  const rows = useMemo(() => (balances ?? []).filter((item) => item.typeCode === 'annual' || item.typeCode === 'compensatory'), [balances]);
  const generate = async () => {
    try {
      const result = await extrasRequest<{ generated: number }>('leave-balances/generate', 'POST', { year });
      message.success(`已按司龄生成 ${result.generated} 人的年假额度`);
      await onRefresh();
    } catch { /* 提示由请求层处理 */ }
  };
  const updateTotal = async (row: Record<string, any>, totalDays: number) => {
    setSavingId(row.id);
    try {
      await extrasRequest('leave-balances', 'PUT', { employeeId: row.employeeId, typeId: row.typeId, year, totalDays });
      message.success('额度已更新');
      await onRefresh();
    } finally {
      setSavingId(null);
    }
  };
  return (
    <Card size="small" className="hrms-table-card" title="假期余额" extra={<Button size="small" onClick={() => void generate()}>按司龄生成年假</Button>}>
      {rows.length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无假期余额，可点击右上角按司龄生成年假" /> : (
        <Table
          rowKey="id"
          size="small"
          pagination={{ pageSize: 8 }}
          dataSource={rows}
          columns={[
            { title: '员工', render: (_, row: Record<string, any>) => row.employeeName || row.employeeId },
            { title: '假期类型', dataIndex: 'typeName' },
            { title: '年度', dataIndex: 'year' },
            { title: '总额度（天）', dataIndex: 'totalDays', render: (value: number, row: Record<string, any>) => (
              <InputNumber size="small" min={0} max={366} defaultValue={value} disabled={savingId === row.id} style={{ width: 88 }} onBlur={(event) => { const next = Number(event.target.value); if (!Number.isNaN(next) && next !== value) void updateTotal(row, next); }} />
            ) },
            { title: '已使用（天）', dataIndex: 'usedDays' },
            { title: '剩余（天）', dataIndex: 'remainingDays', render: (value: number) => <Typography.Text strong>{value}</Typography.Text> },
          ]}
        />
      )}
    </Card>
  );
}

/** 节假日与月结锁面板（人事设置页） */
export function HolidayAndLockPanel({
  year,
  month,
  holidays,
  lockedMonths,
  onRefresh,
}: {
  year: number;
  month: string;
  holidays: Array<Record<string, any>>;
  lockedMonths: string[];
  onRefresh: () => void | Promise<void>;
}) {
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const locked = lockedMonths.includes(month);
  const addHoliday = async () => {
    const values = await form.validateFields();
    setBusy(true);
    try {
      await extrasRequest('holidays', 'POST', {
        date: values.date.format('YYYY-MM-DD'),
        name: values.name,
        isWorkday: Boolean(values.isWorkday),
      });
      form.resetFields();
      message.success('已保存节假日');
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };
  const toggleLock = async () => {
    setBusy(true);
    try {
      if (locked) await extrasRequest(`month-locks/${month}`, 'DELETE');
      else await extrasRequest(`month-locks/${month}/lock`, 'POST');
      message.success(locked ? `已解锁 ${month}` : `${month} 已月结锁定`);
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card size="small" className="hrms-setting-card" title="节假日与考勤月结">
      <Space direction="vertical" size={14} style={{ width: '100%' }}>
        <Space wrap align="center">
          <Typography.Text strong>{month}</Typography.Text>
          {locked ? <Tag color="red">已月结锁定</Tag> : <Tag color="green">可编辑</Tag>}
          <Button loading={busy} onClick={() => void toggleLock()}>{locked ? '解锁本月' : '锁定本月（月结）'}</Button>
          <Typography.Text type="secondary">锁定后该月工资生成/确认、请假与考勤申请审批均会被阻止，避免月结后数据变动。</Typography.Text>
        </Space>
        <Form form={form} layout="inline" initialValues={{ isWorkday: false }}>
          <Form.Item name="date" rules={[{ required: true, message: '选择日期' }]}><DatePicker /></Form.Item>
          <Form.Item name="name" rules={[{ required: true, message: '填写名称' }]}><Input placeholder="节假日名称" style={{ width: 160 }} /></Form.Item>
          <Form.Item name="isWorkday" valuePropName="checked" label="调休补班"><Switch /></Form.Item>
          <Form.Item><Button type="primary" icon={<PlusOutlined />} loading={busy} onClick={() => void addHoliday()}>添加</Button></Form.Item>
        </Form>
        {holidays.length === 0 ? <Typography.Text type="secondary">尚未配置 {year} 年节假日；法定节假日不计入请假天数，调休补班日计入。</Typography.Text> : (
          <Table
            rowKey="id"
            size="small"
            pagination={false}
            dataSource={holidays}
            columns={[
              { title: '日期', dataIndex: 'date', render: dateText },
              { title: '名称', dataIndex: 'name' },
              { title: '类型', dataIndex: 'isWorkday', render: (value: boolean) => (value ? <Tag color="blue">调休补班</Tag> : <Tag>法定节假日</Tag>) },
              { title: '操作', render: (_: unknown, row: Record<string, any>) => (
                <Popconfirm title="删除该节假日？" onConfirm={() => void extrasRequest(`holidays/${row.id}`, 'DELETE').then(async () => { message.success('已删除'); await onRefresh(); })}>
                  <Button size="small" danger icon={<DeleteOutlined />} />
                </Popconfirm>
              ) },
            ]}
          />
        )}
      </Space>
    </Card>
  );
}

const PAYROLL_CONFIG_FIELDS: Array<{ key: string; label: string; type: 'percent' | 'money' }> = [
  { key: 'pensionPersonal', label: '养老保险（个人）', type: 'percent' },
  { key: 'pensionCompany', label: '养老保险（公司）', type: 'percent' },
  { key: 'medicalPersonal', label: '医疗保险（个人）', type: 'percent' },
  { key: 'medicalCompany', label: '医疗保险（公司）', type: 'percent' },
  { key: 'unemploymentPersonal', label: '失业保险（个人）', type: 'percent' },
  { key: 'unemploymentCompany', label: '失业保险（公司）', type: 'percent' },
  { key: 'injuryCompany', label: '工伤保险（公司）', type: 'percent' },
  { key: 'maternityCompany', label: '生育保险（公司）', type: 'percent' },
  { key: 'housingFundPersonal', label: '住房公积金（个人）', type: 'percent' },
  { key: 'housingFundCompany', label: '住房公积金（公司）', type: 'percent' },
  { key: 'socialBaseMin', label: '社保/公积金基数下限（元）', type: 'money' },
  { key: 'socialBaseMax', label: '社保/公积金基数上限（元，0 为不限）', type: 'money' },
  { key: 'taxThreshold', label: '个税起征点（元/月）', type: 'money' },
];

/** 五险一金与个税配置按钮 */
export function PayrollConfigButton({ onSaved }: { onSaved: () => void | Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();
  const openModal = async () => {
    setOpen(true);
    setLoading(true);
    try {
      const config = await extrasRequest<Record<string, number>>('payroll-config');
      const values: Record<string, number> = {};
      for (const field of PAYROLL_CONFIG_FIELDS) {
        const raw = Number(config[field.key] ?? 0);
        values[field.key] = field.type === 'percent' ? Math.round(raw * 10000) / 100 : raw;
      }
      form.setFieldsValue(values);
    } finally {
      setLoading(false);
    }
  };
  const save = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      const payload: Record<string, number> = {};
      for (const field of PAYROLL_CONFIG_FIELDS) {
        const raw = Number(values[field.key] ?? 0);
        payload[field.key] = field.type === 'percent' ? raw / 100 : raw;
      }
      await extrasRequest('payroll-config', 'PUT', payload);
      message.success('薪酬配置已保存');
      setOpen(false);
      await onSaved();
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <Button onClick={() => void openModal()}>五险一金与个税配置</Button>
      <Modal title="薪酬合规配置" open={open} onCancel={() => setOpen(false)} onOk={() => void save()} confirmLoading={saving} width={720} destroyOnHidden>
        <Alert type="info" showIcon style={{ marginBottom: 12 }} message="比例按百分比填写（如 8 表示 8%）；社保/公积金基数在员工档案未单独设置时取岗位底薪，并受上下限约束；个税按累计预扣法计算。" />
        {loading ? <Typography.Text type="secondary">加载中...</Typography.Text> : (
          <Form form={form} layout="vertical">
            <div className="hrms-form-grid">
              {PAYROLL_CONFIG_FIELDS.map((field) => (
                <Form.Item key={field.key} name={field.key} label={field.label} rules={[{ required: true, message: '请填写' }]}>
                  <InputNumber min={0} max={field.type === 'percent' ? 100 : undefined} precision={2} addonAfter={field.type === 'percent' ? '%' : '元'} style={{ width: '100%' }} />
                </Form.Item>
              ))}
            </div>
          </Form>
        )}
      </Modal>
    </>
  );
}

/** 绩效复核弹窗触发按钮：自评 / 上级评 / 复核分与评语 */
export function PerformanceReviewButton({
  employeeId,
  employeeName,
  month,
  indicators,
  performance,
  onDone,
}: {
  employeeId: string;
  employeeName: string;
  month: string;
  indicators: Array<{ key: string; name: string; weight: number }>;
  performance?: Record<string, any> | null;
  onDone: () => void | Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [selfScores, setSelfScores] = useState<Record<string, number>>({});
  const [managerScores, setManagerScores] = useState<Record<string, number>>({});
  const [form] = Form.useForm();
  const parseScores = (raw: unknown): Record<string, number> => {
    if (!raw) return {};
    if (typeof raw === 'string') { try { return JSON.parse(raw); } catch { return {}; } }
    return raw as Record<string, number>;
  };
  const openModal = () => {
    setSelfScores(parseScores(performance?.selfScores));
    setManagerScores(parseScores(performance?.managerScores));
    form.setFieldsValue({
      reviewScore: performance?.reviewScore ?? performance?.finalScore ?? undefined,
      comment: performance?.comment ?? '',
      reviewComment: performance?.reviewComment ?? '',
    });
    setOpen(true);
  };
  const complete = (scores: Record<string, number>) => indicators.length > 0 && indicators.every((item) => typeof scores[item.key] === 'number');
  const submit = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      await extrasRequest('performance-reviews', 'POST', {
        employeeId,
        month,
        ...(complete(selfScores) ? { selfScores } : {}),
        ...(complete(managerScores) ? { managerScores } : {}),
        ...(values.reviewScore != null ? { reviewScore: values.reviewScore } : {}),
        comment: values.comment || '',
        reviewComment: values.reviewComment || '',
      });
      message.success('绩效评估已保存');
      setOpen(false);
      await onDone();
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <Button size="small" onClick={openModal}>评估</Button>
      <Modal title={`绩效评估 · ${employeeName} · ${month}`} open={open} onCancel={() => setOpen(false)} onOk={() => void submit()} confirmLoading={saving} width={760} destroyOnHidden>
        <Alert type="info" showIcon style={{ marginBottom: 12 }} message="自评与上级评分均需完整填写全部指标才会提交；复核分将作为最终得分并写入绩效奖金核算。" />
        <Table
          rowKey="key"
          size="small"
          pagination={false}
          dataSource={indicators}
          columns={[
            { title: '指标', dataIndex: 'name' },
            { title: '权重', dataIndex: 'weight', render: (v: number) => `${v}%` },
            { title: '自评（0-100）', render: (_: unknown, row: { key: string }) => (
              <InputNumber min={0} max={100} size="small" style={{ width: 96 }} value={selfScores[row.key]} onChange={(value) => setSelfScores((current) => ({ ...current, [row.key]: Number(value ?? 0) }))} />
            ) },
            { title: '上级评（0-100）', render: (_: unknown, row: { key: string }) => (
              <InputNumber min={0} max={100} size="small" style={{ width: 96 }} value={managerScores[row.key]} onChange={(value) => setManagerScores((current) => ({ ...current, [row.key]: Number(value ?? 0) }))} />
            ) },
          ]}
        />
        <Form form={form} layout="vertical" style={{ marginTop: 12 }}>
          <div className="hrms-form-grid">
            <Form.Item name="reviewScore" label="复核得分（0-100，留空按上级评分）"><InputNumber min={0} max={100} style={{ width: '100%' }} /></Form.Item>
            <Form.Item name="comment" label="员工/上级评语"><Input /></Form.Item>
            <Form.Item name="reviewComment" label="复核评语"><Input /></Form.Item>
          </div>
        </Form>
      </Modal>
    </>
  );
}
