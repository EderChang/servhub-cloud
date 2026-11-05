import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  Checkbox,
  DatePicker,
  Drawer,
  Empty,
  Form,
  Input,
  Modal,
  Popconfirm,
  Radio,
  Select,
  Space,
  Spin,
  Table,
  Tabs,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  CalendarOutlined,
  CheckCircleOutlined,
  DeleteOutlined,
  HistoryOutlined,
  PlusOutlined,
  ReloadOutlined,
  StopOutlined,
} from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { todoApi, usersApi, type TodoDayResult, type TodoItemRecord, type TodoLogItem, type TodoTaskSummary } from '../../api';
import { useAuthStore } from '../../stores/auth';
import { fullName } from '../../utils';

const { Text, Title, Paragraph } = Typography;

const RECURRENCE_LABEL: Record<string, string> = {
  once: '单次',
  daily: '每日',
  weekly: '每周',
  monthly: '每月',
};

const LOG_ACTION_LABEL: Record<string, string> = {
  created: '下发',
  stopped: '停止',
  deleted: '删除',
  completed: '完成',
  reopened: '取消完成',
};

const RECURRENCE_COLOR: Record<string, string> = {
  once: 'default',
  daily: 'blue',
  weekly: 'purple',
  monthly: 'gold',
};

export default function TodoPage() {
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const canManage = hasPermission('Todo', 'create');

  const [date, setDate] = useState<Dayjs>(dayjs());
  const [day, setDay] = useState<TodoDayResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<'pending' | 'done'>('pending');
  const [detail, setDetail] = useState<TodoItemRecord | null>(null);
  const [tasks, setTasks] = useState<TodoTaskSummary[]>([]);
  const [tasksLoading, setTasksLoading] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  // 操作日志
  const [logsOpen, setLogsOpen] = useState(false);
  const [logs, setLogs] = useState<TodoLogItem[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsTitle, setLogsTitle] = useState('待办操作日志');
  const [users, setUsers] = useState<Array<{ id: string; username: string; firstName?: string; lastName?: string }>>([]);
  const [form] = Form.useForm();

  const loadDay = useCallback(async (target: Dayjs) => {
    setLoading(true);
    try {
      const result = await todoApi.my(target.format('YYYY-MM-DD'));
      setDay(result);
    } catch {
      setDay(null);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadTasks = useCallback(async () => {
    if (!canManage) return;
    setTasksLoading(true);
    try {
      setTasks(await todoApi.tasks());
    } catch {
      setTasks([]);
    } finally {
      setTasksLoading(false);
    }
  }, [canManage]);

  useEffect(() => {
    void loadDay(date);
  }, [date, loadDay]);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  const pending = useMemo(() => (day?.items ?? []).filter((item) => item.status !== 'done'), [day]);
  const done = useMemo(() => (day?.items ?? []).filter((item) => item.status === 'done'), [day]);
  const visible = activeTab === 'pending' ? pending : done;

  const toggle = async (item: TodoItemRecord, next: boolean) => {
    try {
      await todoApi.toggle(item.id, next);
      message.success(next ? '已完成' : '已恢复为未完成');
      if (detail?.id === item.id) setDetail({ ...item, status: next ? 'done' : 'pending' });
      await Promise.all([loadDay(date), loadTasks()]);
    } catch {
      // 拦截器已提示
    }
  };

  const openCreate = async () => {
    form.resetFields();
    form.setFieldsValue({ recurrence: 'once', startDate: dayjs() });
    setCreateOpen(true);
    if (!users.length) {
      try {
        const res = await usersApi.list({ page: 1, pageSize: 200 });
        setUsers(res.items ?? []);
      } catch {
        setUsers([]);
      }
    }
  };

  const submit = async () => {
    try {
      const values = await form.validateFields();
      setSubmitting(true);
      await todoApi.create({
        title: values.title,
        description: values.description,
        assigneeIds: values.assigneeIds,
        recurrence: values.recurrence,
        startDate: values.recurrence === 'once'
          ? values.startDate?.format('YYYY-MM-DD')
          : values.range?.[0]?.format('YYYY-MM-DD'),
        endDate: values.recurrence === 'once' ? null : values.range?.[1]?.format('YYYY-MM-DD'),
      });
      message.success('已下发');
      setCreateOpen(false);
      await Promise.all([loadDay(date), loadTasks()]);
    } catch (error) {
      if (error && typeof error === 'object' && 'errorFields' in error) return;
    } finally {
      setSubmitting(false);
    }
  };

  const deleteTask = async (task: TodoTaskSummary) => {
    try {
      await todoApi.remove(task.id);
      message.success('待办已删除');
      await loadTasks();
    } catch {
      // 拦截器已提示
    }
  };

  const openLogs = async (task?: TodoTaskSummary) => {
    setLogsTitle(task ? `操作日志 · ${task.title}` : '待办操作日志');
    setLogsOpen(true);
    setLogsLoading(true);
    try {
      const result = await todoApi.logs(task?.id, { page: 1, pageSize: 100 });
      setLogs(result.items ?? []);
    } finally {
      setLogsLoading(false);
    }
  };

  const stopTask = async (task: TodoTaskSummary) => {
    try {
      await todoApi.stop(task.id);
      message.success('已停止下发');
      await loadTasks();
    } catch {
      // 拦截器已提示
    }
  };

  const renderItem = (item: TodoItemRecord) => (
    <div
      key={item.id}
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: 12,
        padding: '12px 4px',
        borderBottom: '1px solid var(--servhub-divider, #f0f0f0)',
      }}
    >
      <Checkbox
        checked={item.status === 'done'}
        onChange={(event) => void toggle(item, event.target.checked)}
      />
      <div
        style={{ flex: 1, minWidth: 0, cursor: 'pointer' }}
        onClick={() => setDetail(item)}
        role="button"
        tabIndex={0}
        onKeyDown={(event) => { if (event.key === 'Enter') setDetail(item); }}
      >
        <Space size={8} wrap>
          <Text delete={item.status === 'done'} strong={item.status !== 'done'}>
            {item.title}
          </Text>
          {item.recurrence === 'daily' && <Tag color="blue">每日</Tag>}
          {item.status === 'done' && item.completedAt && (
            <Text type="secondary" style={{ fontSize: 12 }}>
              {dayjs(item.completedAt).format('HH:mm')} 完成
            </Text>
          )}
        </Space>
        {item.description && (
          <div>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {item.description.length > 60 ? `${item.description.slice(0, 60)}…` : item.description}
            </Text>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Card
        variant="borderless"
        styles={{ body: { padding: 18 } }}
        style={{ borderRadius: 12 }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <Title level={4} style={{ margin: 0 }}>我的待办</Title>
            <Text type="secondary" style={{ fontSize: 13 }}>
              共 {day?.counts.total ?? 0} 条，待完成 {day?.counts.pending ?? 0} 条，已完成 {day?.counts.done ?? 0} 条
            </Text>
          </div>
          <Space wrap>
            <DatePicker
              value={date}
              allowClear={false}
              onChange={(value) => value && setDate(value)}
              suffixIcon={<CalendarOutlined />}
            />
            <Button icon={<ReloadOutlined />} onClick={() => void loadDay(date)} loading={loading}>
              刷新
            </Button>
            {canManage && (
              <Button type="primary" icon={<PlusOutlined />} onClick={() => void openCreate()}>
                下发待办
              </Button>
            )}
          </Space>
        </div>

        <Tabs
          activeKey={activeTab}
          onChange={(key) => setActiveTab(key as 'pending' | 'done')}
          style={{ marginTop: 12 }}
          items={[
            {
              key: 'pending',
              label: <Badge count={pending.length} size="small" offset={[8, -2]}>未完成</Badge>,
              children: pending.length
                ? <div>{pending.map(renderItem)}</div>
                : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当天没有未完成待办" />,
            },
            {
              key: 'done',
              label: <Badge count={done.length} size="small" offset={[8, -2]} color="green">已完成</Badge>,
              children: done.length
                ? <div>{done.map(renderItem)}</div>
                : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当天还没有完成的待办" />,
            },
          ]}
        />
      </Card>

      {canManage && (
        <Card
          variant="borderless"
          title="我下发的待办"
          styles={{ body: { padding: 12 } }}
          style={{ borderRadius: 12 }}
          extra={<Space size={8}><Button size="small" icon={<HistoryOutlined />} onClick={() => void openLogs()}>操作日志</Button><Button size="small" icon={<ReloadOutlined />} onClick={() => void loadTasks()} loading={tasksLoading}>刷新</Button></Space>}
        >
          <Table<TodoTaskSummary>
            rowKey="id"
            size="small"
            loading={tasksLoading}
            dataSource={tasks}
            pagination={{ pageSize: 10, hideOnSinglePage: true }}
            locale={{ emptyText: '还没有下发过待办' }}
            columns={[
              {
                title: '标题',
                dataIndex: 'title',
                render: (value: string, record) => (
                  <Space direction="vertical" size={0}>
                    <Text strong>{value}</Text>
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      {record.recurrence === 'once'
                        ? `单次 · ${record.startDate}`
                        : `${RECURRENCE_LABEL[record.recurrence] ?? '循环'} · ${record.startDate}${record.endDate ? ` 至 ${record.endDate}` : ' 起'}`}
                    </Text>
                  </Space>
                ),
              },
              { title: '接收人', dataIndex: 'assigneeCount', width: 90, render: (value: number) => `${value} 人` },
              {
                title: '今日进度',
                width: 120,
                render: (_: unknown, record) => (
                  <Text type={record.todayTotal && record.todayDone === record.todayTotal ? undefined : 'secondary'}>
                    {record.todayDone}/{record.todayTotal}
                  </Text>
                ),
              },
              {
                title: '累计完成',
                width: 120,
                render: (_: unknown, record) => `${record.doneTotal}/${record.itemTotal}`,
              },
              {
                title: '状态',
                dataIndex: 'status',
                width: 90,
                render: (value: string) => (
                  <Tag color={value === 'active' ? 'green' : 'default'}>{value === 'active' ? '下发中' : '已停止'}</Tag>
                ),
              },
              {
                title: '操作',
                width: 200,
                render: (_: unknown, record) => (
                  <Space size={4}>
                    {record.status === 'active' && (
                      <Button size="small" icon={<StopOutlined />} onClick={() => void stopTask(record)}>
                        停止
                      </Button>
                    )}
                    <Button size="small" icon={<HistoryOutlined />} onClick={() => void openLogs(record)} />
                    <Popconfirm
                      title="删除该待办？"
                      description="已下发的待办记录会一并删除，操作日志保留。"
                      okText="删除"
                      okButtonProps={{ danger: true }}
                      cancelText="取消"
                      onConfirm={() => void deleteTask(record)}
                    >
                      <Button size="small" danger icon={<DeleteOutlined />} />
                    </Popconfirm>
                  </Space>
                ),
              },
            ]}
          />
        </Card>
      )}

      <Drawer
        open={Boolean(detail)}
        onClose={() => setDetail(null)}
        width={420}
        title={detail?.title}
        extra={detail && (
          <Button
            type={detail.status === 'done' ? 'default' : 'primary'}
            icon={<CheckCircleOutlined />}
            onClick={() => void toggle(detail, detail.status !== 'done')}
          >
            {detail.status === 'done' ? '取消完成' : '标记完成'}
          </Button>
        )}
      >
        {detail && (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Space size={8} wrap>
              <Tag color={detail.status === 'done' ? 'green' : 'orange'}>
                {detail.status === 'done' ? '已完成' : '未完成'}
              </Tag>
              {detail.recurrence !== 'once' && (
                <Tag color={RECURRENCE_COLOR[detail.recurrence] ?? 'blue'}>
                  {RECURRENCE_LABEL[detail.recurrence] ?? '循环'}循环
                </Tag>
              )}
              <Text type="secondary">{detail.scheduledDate}</Text>
            </Space>
            {detail.completedAt && (
              <Text type="secondary" style={{ fontSize: 12 }}>
                完成时间：{dayjs(detail.completedAt).format('YYYY-MM-DD HH:mm')}
              </Text>
            )}
            <div>
              <Text type="secondary" style={{ fontSize: 12 }}>待办内容</Text>
              <Paragraph style={{ whiteSpace: 'pre-wrap', marginTop: 4 }}>
                {detail.description || '（无详细说明）'}
              </Paragraph>
            </div>
          </Space>
        )}
      </Drawer>

      <Modal
        open={createOpen}
        title="下发待办"
        onCancel={() => setCreateOpen(false)}
        onOk={() => void submit()}
        okText="下发"
        confirmLoading={submitting}
        destroyOnClose
      >
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item name="title" label="待办标题" rules={[{ required: true, message: '请填写标题' }]}>
            <Input placeholder="例如：每日回访昨日新增客户" maxLength={200} showCount />
          </Form.Item>
          <Form.Item name="description" label="详细说明">
            <Input.TextArea rows={3} placeholder="补充要求、验收标准等（选填）" maxLength={1000} showCount />
          </Form.Item>
          <Form.Item name="assigneeIds" label="接收人" rules={[{ required: true, message: '请选择接收人' }]}>
            <Select
              mode="multiple"
              showSearch
              optionFilterProp="label"
              placeholder="可多选"
              options={users.map((user) => ({
                value: user.id,
                label: `${fullName(user)} (${user.username})`,
              }))}
            />
          </Form.Item>
          <Form.Item name="recurrence" label="下发方式">
            <Radio.Group optionType="button" buttonStyle="solid">
              <Radio.Button value="once">单次</Radio.Button>
              <Radio.Button value="daily">每日</Radio.Button>
              <Radio.Button value="weekly">每周</Radio.Button>
              <Radio.Button value="monthly">每月</Radio.Button>
            </Radio.Group>
          </Form.Item>
          <Form.Item noStyle shouldUpdate={(prev, next) => prev.recurrence !== next.recurrence}>
            {({ getFieldValue }) => (
              getFieldValue('recurrence') !== 'once' ? (
                <Form.Item
                  name="range"
                  label="循环日期"
                  rules={[{ required: true, message: '请选择日期范围' }]}
                  extra={
                    getFieldValue('recurrence') === 'daily'
                      ? '每天自动生成当天待办，用户当天勾选完成'
                      : getFieldValue('recurrence') === 'weekly'
                        ? '按开始日期所在的星期几，每周自动生成一次'
                        : '按开始日期所在的「日」每月自动生成一次；29/30/31 号在短月按当月最后一天生成'
                  }
                >
                  <DatePicker.RangePicker style={{ width: '100%' }} />
                </Form.Item>
              ) : (
                <Form.Item
                  name="startDate"
                  label="执行日期"
                  rules={[{ required: true, message: '请选择日期' }]}
                >
                  <DatePicker style={{ width: '100%' }} />
                </Form.Item>
              )
            )}
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={logsOpen}
        title={logsTitle}
        onCancel={() => setLogsOpen(false)}
        width={620}
        footer={<Button onClick={() => setLogsOpen(false)}>关闭</Button>}
      >
        <Spin spinning={logsLoading}>
          {logs.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无操作日志" />
          ) : (
            <div
              style={{
                maxHeight: 460,
                overflow: 'auto',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              {logs.map((log) => (
                <div key={log.id} style={{ paddingBottom: 8, borderBottom: '1px solid #f0f0f0' }}>
                  <Space size={8} wrap>
                    <Tag color={log.action === 'deleted' ? 'red' : log.action === 'completed' ? 'green' : 'blue'}>
                      {LOG_ACTION_LABEL[log.action] ?? log.action}
                    </Tag>
                    <Text>{log.detail}</Text>
                  </Space>
                  <div>
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      {log.operatorName || '系统'} · {dayjs(log.createdAt).format('YYYY-MM-DD HH:mm:ss')}
                    </Text>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Spin>
      </Modal>
    </div>
  );
}
