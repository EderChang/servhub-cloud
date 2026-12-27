import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert,
  AutoComplete,
  Button,
  Card,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Radio,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
  Typography,
  Upload,
  message,
  type UploadProps, } from 'antd';
import {
  BellOutlined,
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  SoundOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import {
  attachmentsApi,
  entitiesApi,
  notificationsApi,
  teamsApi,
  usersApi,
  type NotificationItem,
  type NotificationPopupSettings,
  type ReminderCondition,
  type TicketReminderRule,
  type UserWithRelations,
} from '../../api';
import type { Team } from '@shared/types';
import ServhubSelect from '../../components/ServhubSelect';
import { UploadTaskList, useUploadTasks } from '../../components/UploadProgress';
import HelpTip from '../../components/HelpTip';

const { Text, Title } = Typography;

interface RuleFormValue {
  name: string;
  triggerMode: 'all_new' | 'conditional';
  recipientType: 'teams' | 'users';
  teamIds: string[];
  userIds: string[];
  conditionMode: 'all' | 'any';
  conditions: ReminderCondition[];
  soundAttachmentId: string | null;
  toastTitle: string;
  toastMessage: string;
  isEnabled: boolean;
}

const OPERATOR_OPTIONS = [
  { value: 'equals', label: '等于' },
  { value: 'notEquals', label: '不等于' },
  { value: 'includes', label: '包含' },
  { value: 'notIncludes', label: '不包含' },
  { value: 'isEmpty', label: '为空' },
  { value: 'isNotEmpty', label: '不为空' },
];

const DEFAULT_VALUE: RuleFormValue = {
  name: '',
  triggerMode: 'all_new',
  recipientType: 'teams',
  teamIds: [],
  userIds: [],
  conditionMode: 'all',
  conditions: [],
  soundAttachmentId: null,
  toastTitle: '新工单',
  toastMessage: '{name}',
  isEnabled: true,
};

export default function TicketReminderSettings() {
  const [rules, setRules] = useState<TicketReminderRule[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [users, setUsers] = useState<UserWithRelations[]>([]);
  const [fieldOptions, setFieldOptions] = useState<Array<{ value: string; label: string }>>([]);
  const [history, setHistory] = useState<Array<NotificationItem & {
    user?: { firstName: string; lastName: string; username: string };
  }>>([]);
  const [loading, setLoading] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const uploads = useUploadTasks();
  const [editing, setEditing] = useState<TicketReminderRule | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  // 工单提醒弹窗：持久显示，或浮动 N 秒后自动消失
  const [popupSettings, setPopupSettings] = useState<NotificationPopupSettings>({
    ticketReminderMode: 'persistent',
    ticketReminderSeconds: 10,
  });
  const [popupSaving, setPopupSaving] = useState(false);
  const [form] = Form.useForm<RuleFormValue>();
  const recipientType = Form.useWatch('recipientType', form);
  const triggerMode = Form.useWatch('triggerMode', form);
  const soundAttachmentId = Form.useWatch('soundAttachmentId', form);

  const loadRules = useCallback(async () => {
    setLoading(true);
    try {
      setRules(await notificationsApi.reminderRules());
    } finally {
      setLoading(false);
    }
  }, []);

  const loadPopupSettings = useCallback(async () => {
    try {
      const value = await notificationsApi.popupSettings();
      if (value) setPopupSettings(value);
    } catch {
      // 读取失败时保持默认（持久显示）
    }
  }, []);

  const savePopupSettings = async () => {
    setPopupSaving(true);
    try {
      const saved = await notificationsApi.updatePopupSettings(popupSettings);
      setPopupSettings(saved);
      message.success('提醒弹窗显示设置已保存');
    } catch (error: any) {
      message.error(error?.message ?? '保存失败');
    } finally {
      setPopupSaving(false);
    }
  };

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const result = await notificationsApi.reminderHistory({ page: 1, pageSize: 100 });
      setHistory(result.items);
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRules();
    void loadPopupSettings();
    void Promise.all([
      teamsApi.list({ page: 1, pageSize: 100 }),
      usersApi.list({ page: 1, pageSize: 100 }),
      entitiesApi.getByName('Ticket'),
    ]).then(([teamResult, userResult, ticketEntity]) => {
      setTeams(teamResult.items);
      setUsers(userResult.items.filter((item) => item.status === 'active'));
      setFieldOptions([
        { value: 'assignedTeamId', label: '指派团队' },
        { value: 'assignedToId', label: '指派人员' },
        { value: 'name', label: '工单名称' },
        ...ticketEntity.fields.map((field) => ({
          value: field.name,
          label: field.label,
        })),
      ]);
    }).catch(() => undefined);
  }, [loadRules]);

  const openCreate = () => {
    setEditing(null);
    form.setFieldsValue(DEFAULT_VALUE);
    setModalOpen(true);
  };

  const openEdit = (rule: TicketReminderRule) => {
    setEditing(rule);
    form.setFieldsValue({
      name: rule.name,
      triggerMode: rule.conditions.length > 0 ? 'conditional' : 'all_new',
      recipientType: rule.recipientType,
      teamIds: rule.teamIds,
      userIds: rule.userIds,
      conditionMode: rule.conditionMode,
      conditions: rule.conditions,
      soundAttachmentId: rule.soundAttachmentId,
      toastTitle: rule.toastTitle,
      toastMessage: rule.toastMessage,
      isEnabled: rule.isEnabled,
    });
    setModalOpen(true);
  };

  const save = async () => {
    const values = await form.validateFields();
    const { triggerMode: selectedTriggerMode, ...ruleValues } = values;
    const payload = {
      ...ruleValues,
      conditions: selectedTriggerMode === 'all_new' ? [] : ruleValues.conditions,
    };
    setSaving(true);
    try {
      if (editing) {
        await notificationsApi.updateReminderRule(editing.id, payload);
      } else {
        await notificationsApi.createReminderRule(payload);
      }
      message.success(editing ? '提醒规则已更新' : '提醒规则已创建');
      setModalOpen(false);
      await loadRules();
    } finally {
      setSaving(false);
    }
  };

  const uploadSound: UploadProps['customRequest'] = ({ file, onSuccess, onError }) => {
    void (async () => {
      const selected = file as File;
      if (!selected.type.startsWith('audio/')) {
        message.error('请选择音频文件');
        onError?.(new Error('请选择音频文件'));
        return;
      }
      setUploading(true);
      const attachment = await uploads.start(
        { name: selected.name, size: selected.size, scope: 'ticket-reminder-sound' },
        ({ signal, onProgress }) =>
          attachmentsApi.upload(selected, 'TicketReminderSound', 'shared', { signal, onProgress }),
      );
      setUploading(false);
      if (!attachment) {
        onError?.(new Error('提醒声音上传未完成'));
        return;
      }
      form.setFieldValue('soundAttachmentId', attachment.id);
      message.success('提醒声音已上传');
      onSuccess?.(attachment);
    })();
  };

  const teamOptions = useMemo(
    () => teams.map((team) => ({ value: team.id, label: team.name })),
    [teams],
  );
  const userOptions = useMemo(
    () =>
      users.map((user) => ({
        value: user.id,
        label: `${user.lastName ?? ''}${user.firstName ?? ''} (${user.username})`,
      })),
    [users],
  );

  const ruleTable = (
    <div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
          marginBottom: 12,
        }}
      >
        <div>
          <Title level={5} style={{ margin: 0, display: 'inline-flex', alignItems: 'center' }}>
            提醒规则
            <HelpTip title="可提醒所有新工单，也可仅提醒满足字段条件的新工单。通知会保留在通知中心；多个新通知会自动堆叠，不会互相遮挡。" />
          </Title>
        </div>
        <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
          新建规则
        </Button>
      </div>
      <Table
        rowKey="id"
        loading={loading}
        dataSource={rules}
        pagination={false}
        scroll={{ x: 760 }}
        columns={[
          {
            title: '规则',
            dataIndex: 'name',
            render: (value, rule) => (
              <div>
                <Text strong>{value}</Text>
                <div>
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    新工单创建 · {rule.conditions.length
                      ? `${rule.conditionMode === 'all' ? '全部' : '任一'}条件匹配`
                      : '无条件提醒'}
                  </Text>
                </div>
              </div>
            ),
          },
          {
            title: '提醒对象',
            render: (_, rule) => (
              <Space wrap>
                <Tag color="blue">{rule.recipientType === 'teams' ? '团队' : '人员'}</Tag>
                <Text>
                  {rule.recipientType === 'teams'
                    ? rule.teamIds.map((id) => teams.find((team) => team.id === id)?.name ?? id).join('、')
                    : rule.userIds.map((id) => {
                        const user = users.find((item) => item.id === id);
                        return user ? `${user.lastName ?? ''}${user.firstName ?? ''}` : id;
                      }).join('、')}
                </Text>
              </Space>
            ),
          },
          {
            title: '声音',
            width: 90,
            render: (_, rule) => rule.soundAttachmentId ? <Tag icon={<SoundOutlined />}>已设置</Tag> : '默认',
          },
          {
            title: '状态',
            width: 90,
            render: (_, rule) => (
              <Switch
                checked={rule.isEnabled}
                checkedChildren="启用"
                unCheckedChildren="停用"
                onChange={async (checked) => {
                  const { id, eventType, createdAt, updatedAt, ...data } = rule;
                  void eventType;
                  void createdAt;
                  void updatedAt;
                  await notificationsApi.updateReminderRule(id, { ...data, isEnabled: checked });
                  await loadRules();
                }}
              />
            ),
          },
          {
            title: '操作',
            width: 110,
            fixed: 'right',
            render: (_, rule) => (
              <Space>
                <Button
                  type="text"
                  icon={<EditOutlined />}
                  aria-label="编辑规则"
                  onClick={() => openEdit(rule)}
                />
                <Popconfirm
                  title="删除提醒规则？"
                  okText="删除"
                  cancelText="取消"
                  onConfirm={async () => {
                    await notificationsApi.removeReminderRule(rule.id);
                    message.success('提醒规则已删除');
                    await loadRules();
                  }}
                >
                  <Button
                    type="text"
                    danger
                    icon={<DeleteOutlined />}
                    aria-label="删除规则"
                  />
                </Popconfirm>
              </Space>
            ),
          },
        ]}
      />
    </div>
  );

  return (
    <div>
      <Card size="small" style={{ marginBottom: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ minWidth: 260 }}>
            <Space size={4}>
              <Text strong>提醒弹窗显示</Text>
              <HelpTip title="工单提醒弹窗默认持久显示，需人工点「知道了」才关闭；也可以改成浮动几秒后自动消失。其它站内通知始终持久显示。" />
            </Space>
          </div>
          <Space style={{ marginLeft: 'auto' }} wrap>
            <Radio.Group
              optionType="button"
              buttonStyle="solid"
              value={popupSettings.ticketReminderMode}
              onChange={(event) =>
                setPopupSettings((prev) => ({
                  ...prev,
                  ticketReminderMode: event.target.value,
                }))
              }
              options={[
                { value: 'persistent', label: '持久显示' },
                { value: 'timed', label: '浮动显示' },
              ]}
            />
            {popupSettings.ticketReminderMode === 'timed' && (
              <Space size={4}>
                <InputNumber
                  min={3}
                  max={300}
                  value={popupSettings.ticketReminderSeconds}
                  onChange={(value) =>
                    setPopupSettings((prev) => ({
                      ...prev,
                      ticketReminderSeconds: Number(value) || 10,
                    }))
                  }
                  style={{ width: 80 }}
                />
                <Text type="secondary" style={{ fontSize: 12 }}>秒后自动关闭</Text>
              </Space>
            )}
            <Button
              type="primary"
              size="small"
              loading={popupSaving}
              onClick={() => void savePopupSettings()}
            >
              保存
            </Button>
          </Space>
        </div>
      </Card>

      <Tabs
        defaultActiveKey="rules"
        onChange={(key) => {
          if (key === 'history') void loadHistory();
        }}
        items={[
          {
            key: 'rules',
            label: '提醒规则',
            children: ruleTable,
          },
          {
            key: 'history',
            label: '通知记录',
            children: (
              <Table
                rowKey="id"
                loading={historyLoading}
                dataSource={history}
                pagination={{ pageSize: 20 }}
                columns={[
                  {
                    title: '接收人',
                    render: (_, item) =>
                      item.user
                        ? `${item.user.lastName ?? ''}${item.user.firstName ?? ''} (${item.user.username})`
                        : item.userId,
                  },
                  { title: '标题', dataIndex: 'title' },
                  { title: '内容', dataIndex: 'message', ellipsis: true },
                  {
                    title: '状态',
                    dataIndex: 'isRead',
                    width: 90,
                    render: (read) => read ? <Tag>已读</Tag> : <Tag color="blue">未读</Tag>,
                  },
                  {
                    title: '发送时间',
                    dataIndex: 'createdAt',
                    width: 170,
                    render: (value) => dayjs(value).format('YYYY-MM-DD HH:mm:ss'),
                  },
                ]}
              />
            ),
          },
        ]}
      />

      <Modal
        title={
          <Space>
            <BellOutlined />
            {editing ? '编辑提醒规则' : '新建提醒规则'}
          </Space>
        }
        open={modalOpen}
        onCancel={() => setModalOpen(false)}
        onOk={save}
        confirmLoading={saving}
        okText="保存"
        cancelText="取消"
        width={720}
        destroyOnHidden
      >
        <Form form={form} layout="vertical" initialValues={DEFAULT_VALUE}>
          <Form.Item
            name="name"
            label="规则名称"
            rules={[{ required: true, message: '请输入规则名称' }]}
          >
            <Input placeholder="例如：高优先级工单提醒" />
          </Form.Item>

          <Form.Item name="recipientType" label="提醒方式">
            <Radio.Group
              optionType="button"
              buttonStyle="solid"
              options={[
                { value: 'teams', label: '按团队' },
                { value: 'users', label: '指定人员' },
              ]}
            />
          </Form.Item>
          {recipientType === 'users' ? (
            <Form.Item
              name="userIds"
              label="接收人员"
              rules={[{ required: true, message: '请选择接收人员' }]}
            >
              <ServhubSelect mode="multiple" showSearch optionFilterProp="label" options={userOptions} />
            </Form.Item>
          ) : (
            <Form.Item
              name="teamIds"
              label="接收团队"
              rules={[{ required: true, message: '请选择接收团队' }]}
            >
              <ServhubSelect mode="multiple" showSearch optionFilterProp="label" options={teamOptions} />
            </Form.Item>
          )}

          <Form.Item
            name="triggerMode"
            label="触发方式"
            rules={[{ required: true, message: '请选择触发方式' }]}
          >
            <Radio.Group
              optionType="button"
              buttonStyle="solid"
              options={[
                { value: 'all_new', label: '每当有新工单创建' },
                { value: 'conditional', label: '新工单满足字段条件' },
              ]}
            />
          </Form.Item>

          {triggerMode === 'conditional' ? (
            <>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: 8,
                }}
              >
                <Text strong>字段条件</Text>
                <Form.Item name="conditionMode" noStyle>
                  <Radio.Group
                    size="small"
                    options={[
                      { value: 'all', label: '全部满足' },
                      { value: 'any', label: '任一满足' },
                    ]}
                  />
                </Form.Item>
              </div>
              <Form.List name="conditions">
                {(fields, { add, remove }) => (
                  <div>
                    {fields.map(({ key, name }) => (
                      <Space
                        key={key}
                        align="start"
                        style={{ display: 'flex', marginBottom: 8 }}
                      >
                        <Form.Item
                          name={[name, 'field']}
                          rules={[{ required: true, message: '选择字段' }]}
                        >
                          <AutoComplete
                            style={{ width: 180 }}
                            options={fieldOptions}
                            placeholder="字段"
                            filterOption={(input, option) =>
                              String(option?.label ?? '').toLowerCase().includes(input.toLowerCase())
                              || String(option?.value ?? '').toLowerCase().includes(input.toLowerCase())
                            }
                          />
                        </Form.Item>
                        <Form.Item
                          name={[name, 'operator']}
                          rules={[{ required: true, message: '选择条件' }]}
                        >
                          <ServhubSelect style={{ width: 120 }} options={OPERATOR_OPTIONS} placeholder="条件" />
                        </Form.Item>
                        <Form.Item name={[name, 'value']}>
                          <Input style={{ width: 190 }} placeholder="比较值（为空条件可不填）" />
                        </Form.Item>
                        <Button
                          type="text"
                          danger
                          icon={<DeleteOutlined />}
                          aria-label="删除条件"
                          onClick={() => remove(name)}
                        />
                      </Space>
                    ))}
                    <Button
                      type="dashed"
                      icon={<PlusOutlined />}
                      onClick={() => add({ field: '', operator: 'equals', value: '' })}
                    >
                      添加条件
                    </Button>
                  </div>
                )}
              </Form.List>
            </>
          ) : (
            <Space size={4} style={{ marginBottom: 8 }}>
              <Text type="secondary" style={{ fontSize: 13 }}>新工单创建时触发</Text>
              <HelpTip title="每次新建工单成功后只触发一次提醒，后续编辑不会重复触发。" />
            </Space>
          )}

          <Space size={16} wrap style={{ marginTop: 20, marginBottom: 8 }}>
            <Upload
              accept="audio/*"
              showUploadList={false}
              customRequest={uploadSound}
            >
              <Button icon={<UploadOutlined />} loading={uploading}>
                上传提醒声音
              </Button>
            </Upload>
            <Form.Item name="soundAttachmentId" noStyle>
              <Input hidden />
            </Form.Item>
            <Button
              type="link"
              disabled={!soundAttachmentId}
              onClick={() => form.setFieldValue('soundAttachmentId', null)}
            >
              使用默认声音
            </Button>
          </Space>

          <UploadTaskList
            tasks={uploads.tasksFor('ticket-reminder-sound')}
            onCancel={uploads.cancel}
            onRetry={uploads.retry}
            onKeepWaiting={uploads.keepWaiting}
            onDismiss={uploads.dismiss}
            compact
            style={{ marginBottom: 8 }}
          />

          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 12 }}>
            <Form.Item name="toastTitle" label="通知标题">
              <Input placeholder="新工单" />
            </Form.Item>
            <Form.Item name="toastMessage" label="通知内容">
              <Input placeholder="{name}" />
            </Form.Item>
          </div>
          <Text type="secondary">通知内容可使用 {'{name}'}、{'{status}'}、{'{priority}'} 等字段占位符。</Text>

          <Form.Item name="isEnabled" label="启用规则" valuePropName="checked" style={{ marginTop: 16 }}>
            <Switch />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
