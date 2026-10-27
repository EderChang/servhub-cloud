import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button,
  DatePicker,
  InputNumber,
  Space,
  Table,
  Tag,
  Typography,
  message,
  type TableColumnsType, } from 'antd';
import {
  ReloadOutlined,
  SafetyCertificateOutlined,
  SaveOutlined,
} from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import {
  hrmsApi,
  type HrmsAuditAction,
  type HrmsEmployee,
  type HrmsOperationAudit,
} from '../../api';
import { useAuthStore } from '../../stores/auth';
import './hrms.css';
import ServhubSelect from '../../components/ServhubSelect';

const { RangePicker } = DatePicker;
const { Text, Title } = Typography;

const actionMeta: Record<HrmsAuditAction, { text: string; color: string }> = {
  page_view: { text: '访问页面', color: 'blue' },
  interaction: { text: '页面操作', color: 'cyan' },
  check_in: { text: '签到', color: 'green' },
  recheck_in: { text: '重新签入', color: 'geekblue' },
  check_out: { text: '主动签退', color: 'default' },
  inactivity_checkout: { text: '无操作签退', color: 'orange' },
};

export default function HrmsAuditLog() {
  const canManageAttendance = useAuthStore((state) =>
    state.hasPermission('HrmsAttendance', 'update'),
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [employees, setEmployees] = useState<HrmsEmployee[]>([]);
  const [items, setItems] = useState<HrmsOperationAudit[]>([]);
  const [teamId, setTeamId] = useState<string>();
  const [userId, setUserId] = useState<string>();
  const [actionType, setActionType] = useState<HrmsAuditAction>();
  const [range, setRange] = useState<[Dayjs, Dayjs]>(() => [
    dayjs().subtract(6, 'day'),
    dayjs(),
  ]);
  const [inactivityMinutes, setInactivityMinutes] = useState(15);

  const teamOptions = useMemo(() => {
    const teams = new Map<string, string>();
    employees.forEach((employee) =>
      employee.teams.forEach((team) => teams.set(team.id, team.name)),
    );
    return Array.from(teams, ([value, label]) => ({ value, label }));
  }, [employees]);

  const employeeOptions = useMemo(
    () =>
      employees
        .filter(
          (employee) =>
            !teamId || employee.teams.some((team) => team.id === teamId),
        )
        .map((employee) => ({
          value: employee.id,
          label: employee.username
            ? `${employee.name}（${employee.username}）`
            : employee.name,
        })),
    [employees, teamId],
  );

  const loadAudits = useCallback(async () => {
    setLoading(true);
    try {
      const result = await hrmsApi.getOperationAudits({
        startDate: range[0].format('YYYY-MM-DD'),
        endDate: range[1].format('YYYY-MM-DD'),
        teamId,
        userId,
        actionType,
        limit: 500,
      });
      setItems(result.items);
    } finally {
      setLoading(false);
    }
  }, [actionType, range, teamId, userId]);

  useEffect(() => {
    void hrmsApi.getAttendanceEmployees().then(setEmployees);
  }, []);

  useEffect(() => {
    void loadAudits();
  }, [loadAudits]);

  useEffect(() => {
    if (!canManageAttendance) return;
    void hrmsApi
      .getAttendanceSetting()
      .then((setting) => setInactivityMinutes(setting.inactivityMinutes));
  }, [canManageAttendance]);

  const saveSetting = async () => {
    setSaving(true);
    try {
      const setting = await hrmsApi.updateAttendanceSetting(inactivityMinutes);
      setInactivityMinutes(setting.inactivityMinutes);
      message.success(`无操作 ${setting.inactivityMinutes} 分钟后将自动签退`);
    } finally {
      setSaving(false);
    }
  };

  const columns: TableColumnsType<HrmsOperationAudit> = [
    {
      title: '员工',
      key: 'employee',
      width: 150,
      fixed: 'left',
      render: (_, item) => (
        <div>
          <Text strong>{item.user?.name ?? '系统'}</Text>
          <div className="hrms-muted">{item.user?.username || '非账号员工'}</div>
        </div>
      ),
    },
    {
      title: '团队/部门',
      key: 'teams',
      width: 170,
      render: (_, item) =>
        (item.user ? item.user.teams.map((team) => team.name).join('、') : '') ||
        item.user?.department ||
        '—',
    },
    {
      title: '操作类型',
      dataIndex: 'actionType',
      width: 130,
      render: (value: HrmsAuditAction) => (
        <Tag color={actionMeta[value]?.color}>
          {actionMeta[value]?.text ?? value}
        </Tag>
      ),
    },
    {
      title: '来源页面',
      dataIndex: 'route',
      width: 230,
      ellipsis: true,
      render: (value?: string | null) => value || '—',
    },
    {
      title: '操作对象',
      dataIndex: 'target',
      width: 240,
      ellipsis: true,
      render: (value?: string | null) => value || '—',
    },
    {
      title: 'IP 地址',
      dataIndex: 'ipAddress',
      width: 140,
      render: (value?: string | null) => value || '—',
    },
    {
      title: '时间',
      dataIndex: 'createdAt',
      width: 180,
      render: (value: string) => dayjs(value).format('YYYY-MM-DD HH:mm:ss'),
    },
  ];

  return (
    <div className="hrms-page">
      <div className="hrms-page-header">
        <div>
          <Title level={3} className="hrms-page-title">
            <SafetyCertificateOutlined /> 员工操作日志
          </Title>
          <Text className="hrms-page-subtitle">
            查询员工访问页面、页面操作及签到签退记录
          </Text>
        </div>
      </div>

      {canManageAttendance && (
        <div className="hrms-audit-setting">
          <div>
            <Text strong>无操作自动签退</Text>
            <div className="hrms-muted">
              员工签到后连续无操作达到该时长，将自动签退并锁定页面。
            </div>
          </div>
          <Space>
            <InputNumber
              min={1}
              max={480}
              value={inactivityMinutes}
              suffix="分钟"
              onChange={(value) => setInactivityMinutes(value ?? 15)}
            />
            <Button
              type="primary"
              icon={<SaveOutlined />}
              loading={saving}
              onClick={() => void saveSetting()}
            >
              保存设置
            </Button>
          </Space>
        </div>
      )}

      <div className="hrms-section-heading">
        <Space wrap>
          <RangePicker
            value={range}
            onChange={(value) => value && setRange([value[0]!, value[1]!])}
          />
          <ServhubSelect
            allowClear
            placeholder="全部团队"
            value={teamId}
            style={{ width: 160 }}
            options={teamOptions}
            onChange={(value) => {
              setTeamId(value);
              setUserId(undefined);
            }}
          />
          <ServhubSelect
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="全部员工"
            value={userId}
            style={{ width: 210 }}
            options={employeeOptions}
            onChange={setUserId}
          />
          <ServhubSelect
            allowClear
            placeholder="全部操作"
            value={actionType}
            style={{ width: 150 }}
            options={Object.entries(actionMeta).map(([value, item]) => ({
              value,
              label: item.text,
            }))}
            onChange={setActionType}
          />
        </Space>
        <Button icon={<ReloadOutlined />} onClick={() => void loadAudits()}>
          刷新
        </Button>
      </div>

      <Table
        rowKey="id"
        columns={columns}
        dataSource={items}
        loading={loading}
        pagination={{ pageSize: 30, showSizeChanger: true, pageSizeOptions: ['10', '20', '30', '50', '100'], showTotal: (total) => `共 ${total} 条` }}
        scroll={{ x: 1240 }}
      />
    </div>
  );
}
