import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  DatePicker,
  Descriptions,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  TimePicker,
  Typography,
  message,
} from 'antd';
import { PlusOutlined, ReloadOutlined, SaveOutlined } from '@ant-design/icons';
import dayjs, { Dayjs } from 'dayjs';
import { selfRequest } from './management-api';
import './management.css';

const REQUEST_TYPE_OPTIONS = [
  { value: 'overtime', label: '加班' },
  { value: 'makeup', label: '补卡' },
  { value: 'trip', label: '出差' },
  { value: 'field', label: '外勤' },
];
const REQUEST_TYPE_LABELS: Record<string, string> = { overtime: '加班', makeup: '补卡', trip: '出差', field: '外勤' };
const STATUS_LABELS: Record<string, string> = { pending: '审批中', approved: '已通过', rejected: '已驳回', cancelled: '已撤回' };

interface SelfData {
  employee: {
    id: string; name: string; employeeNo?: string; departmentName?: string; positionName?: string;
    hireDate?: string | null; regularDate?: string | null; probationEndDate?: string | null;
  };
  month: string;
  balances: Array<{ employeeId: string; typeName: string; typeCode: string; year: number; totalDays: number; usedDays: number; remainingDays: number }>;
  requests: Array<{ id: string; type: string; startAt: string; endAt: string; hours: number; reason: string; status: string; decisionNote?: string }>;
  appeals: Array<{ id: string; date: string; reason: string; status: string; handleNote?: string }>;
  payslips: Array<Record<string, any>>;
  contracts: Array<Record<string, any>>;
  holidays: Array<{ id: string; date: string; name: string; isWorkday: boolean }>;
}

function money(value: unknown) {
  return `¥${Number(value ?? 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** 员工自助：假期余额与考勤申请、工资条确认、合同查看 */
export default function HrmsSelf() {
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<SelfData | null>(null);
  const [requestOpen, setRequestOpen] = useState(false);
  const [appealOpen, setAppealOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [detail, setDetail] = useState<Record<string, any> | null>(null);
  const [requestForm] = Form.useForm();
  const [appealForm] = Form.useForm();
  const requestType = Form.useWatch('type', requestForm);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await selfRequest<SelfData>('summary');
      setData(result);
    } catch {
      // 请求层统一提示
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const submitRequest = async () => {
    const values = await requestForm.validateFields();
    setSaving(true);
    try {
      await selfRequest('attendance-requests', 'POST', {
        type: values.type,
        startDate: values.startDate.format('YYYY-MM-DD'),
        endDate: (values.endDate ?? values.startDate).format('YYYY-MM-DD'),
        startTime: values.startTime ? values.startTime.format('HH:mm') : undefined,
        endTime: values.endTime ? values.endTime.format('HH:mm') : undefined,
        hours: values.type === 'overtime' ? Number(values.hours ?? 0) : undefined,
        reason: values.reason,
      });
      message.success('申请已提交，等待人事审批');
      setRequestOpen(false);
      requestForm.resetFields();
      await load();
    } finally {
      setSaving(false);
    }
  };

  const submitAppeal = async () => {
    const values = await appealForm.validateFields();
    setSaving(true);
    try {
      await selfRequest('attendance-appeals', 'POST', {
        date: values.date.format('YYYY-MM-DD'),
        reason: values.reason,
      });
      message.success('申诉已提交');
      setAppealOpen(false);
      appealForm.resetFields();
      await load();
    } finally {
      setSaving(false);
    }
  };

  const cancelRequest = async (id: string) => {
    await selfRequest(`attendance-requests/${id}/cancel`, 'POST');
    message.success('已撤回');
    await load();
  };

  const acknowledge = async (id: string) => {
    await selfRequest(`payslips/${id}/acknowledge`, 'POST');
    message.success('已确认工资条');
    await load();
  };

  const employee = data?.employee;
  const balances = data?.balances ?? [];
  const payslips = data?.payslips ?? [];

  return (
    <div className="hrms-page">
      <div className="hrms-toolbar">
        <div className="hrms-toolbar-title">
          <Typography.Title level={4}>员工自助</Typography.Title>
          <Typography.Text type="secondary">{employee ? `${employee.name} · ${employee.departmentName || '未分配部门'} · ${employee.positionName || '未分配岗位'}` : '查看我的假期、考勤申请与工资条'}</Typography.Text>
        </div>
        <Space wrap>
          <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>刷新</Button>
        </Space>
      </div>

      {!loading && data && !employee ? <Alert type="info" showIcon message="当前账号未绑定员工档案，请联系人事在「员工管理」中关联账号。" /> : null}

      <Tabs
        items={[
          {
            key: 'leave',
            label: '假期与考勤申请',
            children: (
              <Space direction="vertical" size={16} style={{ width: '100%' }}>
                <Card
                  size="small"
                  className="hrms-table-card"
                  title="我的假期余额"
                  extra={<Space wrap><Button icon={<PlusOutlined />} onClick={() => { requestForm.setFieldsValue({ type: 'overtime', startDate: dayjs(), endDate: dayjs() }); setRequestOpen(true); }}>提交考勤申请</Button><Button onClick={() => { appealForm.setFieldsValue({ date: dayjs() }); setAppealOpen(true); }}>考勤申诉</Button></Space>}
                >
                  {balances.length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无假期余额记录" /> : (
                    <Table
                      rowKey={(row) => `${row.typeCode}-${row.year}`}
                      size="small"
                      pagination={false}
                      dataSource={balances}
                      columns={[
                        { title: '假期类型', dataIndex: 'typeName' },
                        { title: '年度', dataIndex: 'year' },
                        { title: '总额度（天）', dataIndex: 'totalDays' },
                        { title: '已使用（天）', dataIndex: 'usedDays' },
                        { title: '剩余（天）', dataIndex: 'remainingDays', render: (value: number) => <Typography.Text strong>{value}</Typography.Text> },
                      ]}
                    />
                  )}
                </Card>

                <Card size="small" className="hrms-table-card" title="我的考勤申请">
                  {data?.requests.length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无考勤申请" /> : (
                    <Table
                      rowKey="id"
                      size="small"
                      pagination={false}
                      dataSource={data?.requests ?? []}
                      columns={[
                        { title: '类型', dataIndex: 'type', render: (value: string) => <Tag>{REQUEST_TYPE_LABELS[value] ?? value}</Tag> },
                        { title: '时间', render: (_, row) => `${dayjs(row.startAt).format('MM-DD HH:mm')} ~ ${dayjs(row.endAt).format('MM-DD HH:mm')}` },
                        { title: '加班时长', dataIndex: 'hours', render: (value: number, row) => row.type === 'overtime' ? `${value} 小时` : '—' },
                        { title: '原因', dataIndex: 'reason' },
                        { title: '状态', dataIndex: 'status', render: (value: string) => <Tag color={value === 'approved' ? 'green' : value === 'pending' ? 'gold' : value === 'rejected' ? 'red' : 'default'}>{STATUS_LABELS[value] ?? value}</Tag> },
                        { title: '审批说明', dataIndex: 'decisionNote', render: (value: string) => value || '—' },
                        { title: '操作', render: (_, row) => row.status === 'pending' ? <Popconfirm title="撤回该申请？" onConfirm={() => void cancelRequest(row.id)}><Button size="small">撤回</Button></Popconfirm> : '—' },
                      ]}
                    />
                  )}
                </Card>

                <Card size="small" className="hrms-table-card" title="我的考勤申诉">
                  {data?.appeals.length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无考勤申诉" /> : (
                    <Table
                      rowKey="id"
                      size="small"
                      pagination={false}
                      dataSource={data?.appeals ?? []}
                      columns={[
                        { title: '申诉日期', dataIndex: 'date', render: (value: string) => dayjs(value).format('YYYY-MM-DD') },
                        { title: '原因', dataIndex: 'reason' },
                        { title: '状态', dataIndex: 'status', render: (value: string) => <Tag color={value === 'approved' ? 'green' : value === 'pending' ? 'gold' : value === 'rejected' ? 'red' : 'default'}>{STATUS_LABELS[value] ?? value}</Tag> },
                        { title: '处理说明', dataIndex: 'handleNote', render: (value: string) => value || '—' },
                      ]}
                    />
                  )}
                </Card>
              </Space>
            ),
          },
          {
            key: 'payslip',
            label: '我的工资条',
            children: (
              <Card size="small" className="hrms-table-card" title="工资条（已确认/已发放）">
                {payslips.length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无已发布的工资条" /> : (
                  <Table
                    rowKey="id"
                    size="small"
                    pagination={{ pageSize: 12 }}
                    dataSource={payslips}
                    columns={[
                      { title: '月份', dataIndex: 'month' },
                      { title: '应发合计', dataIndex: 'grossSalary', render: money },
                      { title: '五险一金(个人)', dataIndex: 'insurance', render: money },
                      { title: '个税', dataIndex: 'tax', render: money },
                      { title: '实发工资', dataIndex: 'netSalary', render: (value: number) => <Typography.Text strong>{money(value)}</Typography.Text> },
                      { title: '状态', dataIndex: 'status', render: (value: string) => <Tag color={value === 'paid' ? 'green' : 'blue'}>{value === 'paid' ? '已发放' : '已确认'}</Tag> },
                      { title: '确认', dataIndex: 'acknowledgedAt', render: (value: string | null, row) => value ? <Typography.Text type="secondary">已确认</Typography.Text> : <Button size="small" onClick={() => void acknowledge(row.id)}>确认工资条</Button> },
                      { title: '明细', render: (_, row) => <Button size="small" onClick={() => setDetail(row)}>查看</Button> },
                    ]}
                  />
                )}
              </Card>
            ),
          },
          {
            key: 'profile',
            label: '我的合同与信息',
            children: (
              <Space direction="vertical" size={16} style={{ width: '100%' }}>
                <Card size="small" className="hrms-table-card" title="基本信息">
                  <Descriptions size="small" column={2} bordered>
                    <Descriptions.Item label="姓名">{employee?.name ?? '—'}</Descriptions.Item>
                    <Descriptions.Item label="工号">{employee?.employeeNo || '—'}</Descriptions.Item>
                    <Descriptions.Item label="部门">{employee?.departmentName || '—'}</Descriptions.Item>
                    <Descriptions.Item label="岗位">{employee?.positionName || '—'}</Descriptions.Item>
                    <Descriptions.Item label="入职日期">{employee?.hireDate ? dayjs(employee.hireDate).format('YYYY-MM-DD') : '—'}</Descriptions.Item>
                    <Descriptions.Item label="转正日期">{employee?.regularDate ? dayjs(employee.regularDate).format('YYYY-MM-DD') : '—'}</Descriptions.Item>
                    <Descriptions.Item label="试用期结束">{employee?.probationEndDate ? dayjs(employee.probationEndDate).format('YYYY-MM-DD') : '—'}</Descriptions.Item>
                  </Descriptions>
                </Card>
                <Card size="small" className="hrms-table-card" title="我的劳动合同">
                  {(data?.contracts ?? []).length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无劳动合同记录" /> : (
                    <Table
                      rowKey="id"
                      size="small"
                      pagination={false}
                      dataSource={data?.contracts ?? []}
                      columns={[
                        { title: '合同编号', dataIndex: 'contractNo' },
                        { title: '类型', dataIndex: 'type', render: (value: string) => ({ labor: '劳动合同', intern: '实习协议', service: '劳务合同', dispatch: '派遣协议', other: '其他' }[value] ?? value) },
                        { title: '开始日期', dataIndex: 'startDate', render: (value: string) => dayjs(value).format('YYYY-MM-DD') },
                        { title: '结束日期', dataIndex: 'endDate', render: (value: string) => dayjs(value).format('YYYY-MM-DD') },
                        { title: '状态', dataIndex: 'status', render: (value: string) => <Tag>{({ active: '履行中', expired: '已到期', terminated: '已终止', pending: '待生效' }[value] ?? value)}</Tag> },
                      ]}
                    />
                  )}
                </Card>
                <Card size="small" className="hrms-table-card" title={`${dayjs().year()} 年节假日安排`}>
                  {(data?.holidays ?? []).length === 0 ? <Typography.Text type="secondary">暂未配置节假日</Typography.Text> : (
                    <Space wrap>
                      {(data?.holidays ?? []).map((item) => (
                        <Tag key={item.id} color={item.isWorkday ? 'blue' : 'default'}>
                          {dayjs(item.date).format('MM-DD')} {item.name}{item.isWorkday ? '（补班）' : ''}
                        </Tag>
                      ))}
                    </Space>
                  )}
                </Card>
              </Space>
            ),
          },
        ]}
      />

      <Modal title="提交考勤申请" open={requestOpen} onCancel={() => setRequestOpen(false)} onOk={() => void submitRequest()} confirmLoading={saving} destroyOnHidden>
        <Form form={requestForm} layout="vertical">
          <div className="hrms-form-grid">
            <Form.Item name="type" label="申请类型" rules={[{ required: true, message: '请选择类型' }]}><Select options={REQUEST_TYPE_OPTIONS} /></Form.Item>
            <Form.Item name="startDate" label="开始日期" rules={[{ required: true, message: '请选择日期' }]}><DatePicker style={{ width: '100%' }} /></Form.Item>
            {requestType !== 'makeup' ? <Form.Item name="endDate" label="结束日期" rules={[{ required: true, message: '请选择日期' }]}><DatePicker style={{ width: '100%' }} /></Form.Item> : null}
            <Form.Item name="startTime" label={requestType === 'makeup' ? '补卡时间' : '开始时间'}><TimePicker format="HH:mm" minuteStep={5} style={{ width: '100%' }} /></Form.Item>
            {requestType === 'overtime' ? <Form.Item name="hours" label="加班时长（小时）" rules={[{ required: true, message: '请填写时长' }]}><InputNumber min={0.5} max={24} step={0.5} style={{ width: '100%' }} /></Form.Item> : <Form.Item name="endTime" label="结束时间"><TimePicker format="HH:mm" minuteStep={5} style={{ width: '100%' }} /></Form.Item>}
            <Form.Item name="reason" label="申请原因" rules={[{ required: true, message: '请填写原因' }, { min: 2, message: '至少 2 个字' }]}><Input maxLength={300} /></Form.Item>
          </div>
          <Typography.Text type="secondary">补卡/出差/外勤按日期计入出勤；加班审批通过后按填报时长计入加班费。</Typography.Text>
        </Form>
      </Modal>

      <Modal title="考勤异常申诉" open={appealOpen} onCancel={() => setAppealOpen(false)} onOk={() => void submitAppeal()} confirmLoading={saving} destroyOnHidden>
        <Form form={appealForm} layout="vertical">
          <Form.Item name="date" label="申诉日期" rules={[{ required: true, message: '请选择日期' }]}><DatePicker style={{ width: '100%' }} /></Form.Item>
          <Form.Item name="reason" label="申诉原因" rules={[{ required: true, message: '请填写原因' }, { min: 2, message: '至少 2 个字' }]}><Input.TextArea rows={3} maxLength={300} /></Form.Item>
        </Form>
      </Modal>

      <Modal title={`工资条明细 · ${detail?.month ?? ''}`} open={Boolean(detail)} onCancel={() => setDetail(null)} footer={<Button onClick={() => setDetail(null)}>关闭</Button>} width={620} destroyOnHidden>
        {detail ? (
          <Descriptions size="small" column={2} bordered>
            <Descriptions.Item label="基本工资">{money(detail.baseSalary)}</Descriptions.Item>
            <Descriptions.Item label="加班费">{money(detail.overtime)}</Descriptions.Item>
            <Descriptions.Item label="绩效/奖金">{money(detail.bonus)}</Descriptions.Item>
            <Descriptions.Item label="应发合计">{money(detail.grossSalary)}</Descriptions.Item>
            <Descriptions.Item label="请假扣款">-{money(detail.leaveDeduction)}</Descriptions.Item>
            <Descriptions.Item label="其他扣款">-{money(detail.deduction)}</Descriptions.Item>
            <Descriptions.Item label="养老（个人）">-{money(detail.pensionPersonal)}</Descriptions.Item>
            <Descriptions.Item label="医疗（个人）">-{money(detail.medicalPersonal)}</Descriptions.Item>
            <Descriptions.Item label="失业（个人）">-{money(detail.unemploymentPersonal)}</Descriptions.Item>
            <Descriptions.Item label="公积金（个人）">-{money(detail.housingFundPersonal)}</Descriptions.Item>
            <Descriptions.Item label="专项附加扣除">{money(detail.specialDeduction)}</Descriptions.Item>
            <Descriptions.Item label="累计应纳税所得额">{money(detail.cumulativeTaxable)}</Descriptions.Item>
            <Descriptions.Item label="个税">-{money(detail.tax)}</Descriptions.Item>
            <Descriptions.Item label="实发工资"><Typography.Text strong>{money(detail.netSalary)}</Typography.Text></Descriptions.Item>
          </Descriptions>
        ) : null}
      </Modal>
    </div>
  );
}
