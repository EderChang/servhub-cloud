import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  DatePicker,
  Form,
  Input,
  Modal,
  Radio,
  Segmented,
  Select,
  Space,
  Switch,
  Tag,
  message,
} from 'antd';
import { BellOutlined, SendOutlined, TeamOutlined, UserOutlined } from '@ant-design/icons';
import type { Dayjs } from 'dayjs';
import RichTextEditor from '../../components/RichTextEditor';
import { announcementsApi, teamsApi, usersApi } from '../../api';
import { LEVEL_META } from './AnnouncementPanel';

interface AnnouncementComposerProps {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
}

interface FormValues {
  title: string;
  level: 'normal' | 'important' | 'urgent';
  requireAck: boolean;
  audienceType: 'all' | 'teams' | 'users';
  teamIds?: string[];
  userIds?: string[];
  pinned: boolean;
  expireAt?: Dayjs | null;
}

/** 判断富文本是否为空（编辑器清空后通常残留 <p><br></p>） */
function isBlankHtml(html: string): boolean {
  if (!html) return true;
  const text = html
    .replace(/<(br|hr)\s*\/?>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .trim();
  return text.length === 0 && !/<img/i.test(html);
}

export default function AnnouncementComposer({ open, onClose, onCreated }: AnnouncementComposerProps) {
  const [form] = Form.useForm<FormValues>();
  const [content, setContent] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const audienceType = Form.useWatch('audienceType', form) ?? 'all';
  const requireAck = Form.useWatch('requireAck', form) ?? false;
  const level = Form.useWatch('level', form) ?? 'normal';

  const [teamOptions, setTeamOptions] = useState<Array<{ label: string; value: string }>>([]);
  const [userOptions, setUserOptions] = useState<Array<{ label: string; value: string }>>([]);
  const [userLoading, setUserLoading] = useState(false);

  // 打开时重置
  useEffect(() => {
    if (!open) return;
    form.setFieldsValue({
      level: 'normal',
      requireAck: true,
      audienceType: 'all',
      pinned: false,
      expireAt: null,
      teamIds: [],
      userIds: [],
    });
    setContent('');
  }, [open, form]);

  // 团队列表
  useEffect(() => {
    if (!open) return;
    teamsApi
      .list({ page: 1, pageSize: 200 })
      .then((res) => {
        setTeamOptions(res.items.map((team) => ({ label: team.name, value: team.id })));
      })
      .catch(() => setTeamOptions([]));
  }, [open]);

  // 人员列表（按需拉取，最多 500；搜索走本地过滤，避免频繁打接口）
  const loadUsers = () => {
    if (userOptions.length > 0 || userLoading) return;
    setUserLoading(true);
    usersApi
      .list({ page: 1, pageSize: 500 })
      .then((res) => {
        setUserOptions(
          res.items.map((user) => ({
            label: [user.lastName, user.firstName].filter(Boolean).join('') || user.username,
            value: user.id,
          })),
        );
      })
      .catch(() => setUserOptions([]))
      .finally(() => setUserLoading(false));
  };

  useEffect(() => {
    if (open && audienceType === 'users') loadUsers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, audienceType]);

  const ackHint = useMemo(() => {
    if (!requireAck) return '普通通知：员工在通知中心可以看到，可随时标记已读。';
    return '强通知：员工登录后必须点「我已知晓」确认，且无法通过「全部已读」绕过；发布后可在阅读状态里查看谁还没确认。';
  }, [requireAck]);

  const submit = async () => {
    let values: FormValues;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    if (isBlankHtml(content)) {
      message.warning('请填写通知正文');
      return;
    }
    if (values.audienceType === 'teams' && !values.teamIds?.length) {
      message.warning('请选择接收团队');
      return;
    }
    if (values.audienceType === 'users' && !values.userIds?.length) {
      message.warning('请选择接收人员');
      return;
    }

    setSubmitting(true);
    try {
      await announcementsApi.create({
        title: values.title.trim(),
        content,
        level: values.level,
        requireAck: values.requireAck,
        audienceType: values.audienceType,
        teamIds: values.audienceType === 'teams' ? values.teamIds : [],
        userIds: values.audienceType === 'users' ? values.userIds : [],
        pinned: values.pinned,
        expireAt: values.expireAt ? values.expireAt.toISOString() : null,
      });
      message.success('通知已下发');
      form.resetFields();
      setContent('');
      onCreated();
      onClose();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '发布失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onCancel={onClose}
      title={
        <Space size={8}>
          <BellOutlined style={{ color: 'var(--servhub-primary, #4285f4)' }} />
          下发通知动态
        </Space>
      }
      width={760}
      okText="立即下发"
      okButtonProps={{ icon: <SendOutlined />, loading: submitting }}
      onOk={() => void submit()}
      cancelText="取消"
      maskClosable={false}
      destroyOnClose
      styles={{ body: { paddingTop: 12 } }}
    >
      <Form form={form} layout="vertical" requiredMark={false} initialValues={{ level: 'normal', requireAck: true, audienceType: 'all', pinned: false }}>
        <Form.Item
          name="title"
          label="标题"
          rules={[{ required: true, message: '请输入通知标题' }, { max: 80, message: '标题不超过 80 个字' }]}
        >
          <Input placeholder="例如：11 月排班调整通知" maxLength={80} showCount />
        </Form.Item>

        <Form.Item label="正文" required>
          <RichTextEditor
            value={content}
            onChange={setContent}
            placeholder="填写通知内容，支持加粗、列表、图片…"
            minHeight={180}
          />
        </Form.Item>

        <div className="wb-composer__row">
          <Form.Item name="level" label="级别" style={{ minWidth: 240 }}>
            <Segmented
              options={[
                { label: LEVEL_META.normal.label, value: 'normal' },
                { label: LEVEL_META.important.label, value: 'important' },
                { label: LEVEL_META.urgent.label, value: 'urgent' },
              ]}
              block
            />
          </Form.Item>
          <Form.Item name="expireAt" label="截止时间（可不填）" style={{ minWidth: 240 }}>
            <DatePicker showTime style={{ width: '100%' }} placeholder="过期后不再展示" />
          </Form.Item>
        </div>

        <div className="wb-composer__row" style={{ gap: 28 }}>
          <Form.Item name="requireAck" label="阅读确认" valuePropName="checked">
            <Switch checkedChildren="强通知" unCheckedChildren="普通通知" />
          </Form.Item>
          <Form.Item name="pinned" label="置顶" valuePropName="checked">
            <Switch checkedChildren="置顶" unCheckedChildren="普通" />
          </Form.Item>
          <Form.Item label="级别预览" style={{ marginBottom: 0 }}>
            <Tag color={LEVEL_META[level]?.color ?? 'default'} bordered={false}>
              {LEVEL_META[level]?.label ?? '通知'}
            </Tag>
          </Form.Item>
        </div>

        <Alert
          type={requireAck ? 'warning' : 'info'}
          showIcon
          message={requireAck ? '强通知：必须阅读' : '普通通知'}
          description={ackHint}
          style={{ marginBottom: 16 }}
        />

        <Form.Item name="audienceType" label="接收范围">
          <Radio.Group>
            <Radio.Button value="all">
              <TeamOutlined /> 全体员工
            </Radio.Button>
            <Radio.Button value="teams">
              <TeamOutlined /> 指定团队
            </Radio.Button>
            <Radio.Button value="users">
              <UserOutlined /> 指定人员
            </Radio.Button>
          </Radio.Group>
        </Form.Item>

        {audienceType === 'teams' && (
          <Form.Item
            name="teamIds"
            label="选择团队"
            rules={[{ required: true, message: '请选择接收团队' }]}
          >
            <Select
              mode="multiple"
              allowClear
              placeholder="可选择多个团队"
              options={teamOptions}
              optionFilterProp="label"
              maxTagCount="responsive"
            />
          </Form.Item>
        )}

        {audienceType === 'users' && (
          <Form.Item
            name="userIds"
            label="选择人员"
            rules={[{ required: true, message: '请选择接收人员' }]}
          >
            <Select
              mode="multiple"
              allowClear
              showSearch
              loading={userLoading}
              placeholder="输入姓名搜索"
              options={userOptions}
              optionFilterProp="label"
              maxTagCount="responsive"
              onDropdownVisibleChange={(visible) => visible && loadUsers()}
            />
          </Form.Item>
        )}

        <div className="wb-composer__hint">
          下发后会在站内信（通知中心）与工作台「通知动态」同时出现
          {requireAck ? '，并在员工登录时以不可关闭的弹窗提醒确认' : ''}。
        </div>
      </Form>
    </Modal>
  );
}
