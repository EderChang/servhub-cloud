import { useEffect, useMemo, useState } from 'react';
import {
  Button,
  Checkbox,
  Drawer,
  Empty,
  Form,
  Input,
  InputNumber,
  List,
  Modal,
  Popconfirm,
  Select,
  Space,
  Switch,
  Tag,
  Tooltip,
  message as antdMessage,
} from 'antd';
import {
  CopyOutlined,
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import {
  livechatApi,
  type ChatFormField,
  type ChatQuickReply,
  type ChatSettings,
} from '../../api/livechat';
import { copyToClipboard } from '../../utils';

const WEEK_OPTIONS = [
  { label: '周一', value: 1 },
  { label: '周二', value: 2 },
  { label: '周三', value: 3 },
  { label: '周四', value: 4 },
  { label: '周五', value: 5 },
  { label: '周六', value: 6 },
  { label: '周日', value: 7 },
];

interface SettingsDrawerProps {
  open: boolean;
  settings: ChatSettings | null;
  onClose: () => void;
  onSaved: (settings: ChatSettings) => void;
}

/** 客户咨询窗口设置：欢迎语、快捷提问、服务时段、自动分配与评价配置 */
const FIELD_TYPE_OPTIONS = [
  { label: '单行文本', value: 'text' },
  { label: '手机号', value: 'phone' },
  { label: '邮箱', value: 'email' },
  { label: '多行文本', value: 'textarea' },
  { label: '下拉选择', value: 'select' },
];

export function ChatSettingsDrawer({ open, settings, onClose, onSaved }: SettingsDrawerProps) {
  const [form, setForm] = useState<ChatSettings | null>(settings);
  const [saving, setSaving] = useState(false);
  const [customerFields, setCustomerFields] = useState<
    Array<{ name: string; label: string; type: string }>
  >([]);
  const [pickCustomerField, setPickCustomerField] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (open) setForm(settings);
  }, [open, settings]);

  useEffect(() => {
    if (!open) return;
    livechatApi
      .customerFields()
      .then((data) => setCustomerFields(data.fields ?? []))
      .catch(() => setCustomerFields([]));
  }, [open]);

  const updateFields = (next: ChatFormField[]) => patch({ formFields: next });
  const patchField = (index: number, next: Partial<ChatFormField>) =>
    updateFields((form?.formFields ?? []).map((item, i) => (i === index ? { ...item, ...next } : item)));

  const patch = (next: Partial<ChatSettings>) =>
    setForm((prev) => (prev ? { ...prev, ...next } : prev));

  const save = async () => {
    if (!form) return;
    if (!/^\d{2}:\d{2}$/.test(form.workingHours.start) || !/^\d{2}:\d{2}$/.test(form.workingHours.end)) {
      antdMessage.warning('服务时段请按 HH:mm 填写，例如 09:00');
      return;
    }
    setSaving(true);
    try {
      const updated = await livechatApi.updateSettings(form);
      onSaved(updated);
      antdMessage.success('窗口设置已保存');
      onClose();
    } catch (error) {
      antdMessage.error((error as Error)?.message || '保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Drawer
      title="客户咨询窗口设置"
      width={520}
      open={open}
      onClose={onClose}
      destroyOnClose
      extra={
        <Space>
          <Button onClick={onClose}>取消</Button>
          <Button type="primary" loading={saving} onClick={save}>
            保存
          </Button>
        </Space>
      }
    >
      {!form ? (
        <Empty description="配置加载中" />
      ) : (
        <div className="lc-settings-form">
          <div className="lc-form-item">
            <label>窗口标题</label>
            <Input
              value={form.title}
              maxLength={30}
              onChange={(event) => patch({ title: event.target.value })}
            />
          </div>
          <div className="lc-form-item">
            <label>服务承诺（副标题）</label>
            <Input
              value={form.subtitle}
              maxLength={120}
              onChange={(event) => patch({ subtitle: event.target.value })}
            />
          </div>
          <div className="lc-form-item">
            <label>欢迎语（访客打开窗口即看到）</label>
            <Input.TextArea
              value={form.welcome}
              autoSize={{ minRows: 3, maxRows: 5 }}
              maxLength={500}
              showCount
              onChange={(event) => patch({ welcome: event.target.value })}
            />
          </div>
          <div className="lc-form-item">
            <label>常见问题（访客可一键提问）</label>
            <Select
              mode="tags"
              value={form.quickQuestions}
              onChange={(value) => patch({ quickQuestions: value })}
              placeholder="输入问题后按 Enter 添加"
              tokenSeparators={[',']}
            />
          </div>
          <div className="lc-form-item">
            <label>访客表单字段（访客填写后发起会话，可写入客户实体）</label>
            <div className="lc-field-list">
              {(form.formFields ?? []).map((field, index) => (
                <div key={field.key} className="lc-field-card">
                  <div className="lc-field-line">
                    <Input
                      value={field.label}
                      maxLength={20}
                      placeholder="字段名称"
                      style={{ width: 132 }}
                      onChange={(event) => patchField(index, { label: event.target.value })}
                    />
                    <Select
                      value={field.type}
                      options={FIELD_TYPE_OPTIONS}
                      style={{ width: 108 }}
                      onChange={(value) => patchField(index, { type: value as ChatFormField['type'] })}
                    />
                    <Checkbox
                      checked={field.required}
                      onChange={(event) => patchField(index, { required: event.target.checked })}
                    >
                      必填
                    </Checkbox>
                    <Tooltip title="删除字段">
                      <Button
                        type="text"
                        danger
                        size="small"
                        icon={<DeleteOutlined />}
                        onClick={() =>
                          updateFields((form.formFields ?? []).filter((_, i) => i !== index))
                        }
                      />
                    </Tooltip>
                  </div>
                  <div className="lc-field-line">
                    <Input
                      value={field.placeholder}
                      maxLength={60}
                      placeholder="输入框提示文案"
                      onChange={(event) => patchField(index, { placeholder: event.target.value })}
                    />
                    <Select
                      allowClear
                      value={field.customerField || undefined}
                      placeholder="写入客户字段"
                      style={{ width: 156 }}
                      options={customerFields.map((item) => ({
                        value: item.name,
                        label: item.label,
                      }))}
                      onChange={(value) => patchField(index, { customerField: value ?? '' })}
                    />
                  </div>
                  {field.type === 'select' ? (
                    <Select
                      mode="tags"
                      value={field.options}
                      placeholder="下拉选项，输入后回车添加"
                      style={{ width: '100%' }}
                      onChange={(value) => patchField(index, { options: value })}
                    />
                  ) : null}
                </div>
              ))}
              <div className="lc-field-add">
                <Button
                  size="small"
                  icon={<PlusOutlined />}
                  onClick={() =>
                    updateFields([
                      ...(form.formFields ?? []),
                      {
                        key: `field${Date.now().toString(36)}`,
                        label: '',
                        type: 'text',
                        required: false,
                        placeholder: '',
                        options: [],
                        customerField: '',
                      },
                    ])
                  }
                >
                  添加字段
                </Button>
                <Select
                  size="small"
                  value={pickCustomerField}
                  placeholder="从客户字段添加"
                  style={{ width: 190 }}
                  options={customerFields
                    .filter(
                      (item) =>
                        !(form.formFields ?? []).some((field) => field.customerField === item.name),
                    )
                    .map((item) => ({ value: item.name, label: item.label }))}
                  onChange={(name) => {
                    const target = customerFields.find((item) => item.name === name);
                    if (target) {
                      updateFields([
                        ...(form.formFields ?? []),
                        {
                          key: target.name,
                          label: target.label,
                          type:
                            target.type === 'phone'
                              ? 'phone'
                              : target.type === 'email'
                                ? 'email'
                                : target.type === 'text'
                                  ? 'textarea'
                                  : 'text',
                          required: false,
                          placeholder: `请填写${target.label}`,
                          options: [],
                          customerField: target.name,
                        },
                      ]);
                    }
                    setPickCustomerField(undefined);
                  }}
                />
              </div>
            </div>
          </div>
          <div className="lc-form-row">
            <div className="lc-form-item">
              <label>品牌名称</label>
              <Input
                value={form.brandName}
                maxLength={30}
                onChange={(event) => patch({ brandName: event.target.value })}
              />
            </div>
            <div className="lc-form-item">
              <label>品牌标识地址</label>
              <Input
                value={form.brandLogo}
                onChange={(event) => patch({ brandLogo: event.target.value })}
                placeholder="/brand/logo.png"
              />
            </div>
          </div>
          <div className="lc-form-item">
            <label>人工服务日</label>
            <Checkbox.Group
              options={WEEK_OPTIONS}
              value={form.workingHours.days}
              onChange={(values) =>
                patch({
                  workingHours: { ...form.workingHours, days: values as number[] },
                })
              }
            />
          </div>
          <div className="lc-form-row">
            <div className="lc-form-item">
              <label>开始时间</label>
              <Input
                value={form.workingHours.start}
                onChange={(event) =>
                  patch({ workingHours: { ...form.workingHours, start: event.target.value } })
                }
                placeholder="09:00"
              />
            </div>
            <div className="lc-form-item">
              <label>结束时间</label>
              <Input
                value={form.workingHours.end}
                onChange={(event) =>
                  patch({ workingHours: { ...form.workingHours, end: event.target.value } })
                }
                placeholder="21:00"
              />
            </div>
          </div>
          <div className="lc-form-item">
            <label>非服务时段留言提示</label>
            <Input.TextArea
              value={form.offlineMessage}
              autoSize={{ minRows: 2, maxRows: 4 }}
              maxLength={500}
              onChange={(event) => patch({ offlineMessage: event.target.value })}
            />
          </div>
          <div className="lc-form-row">
            <div className="lc-form-item">
              <label>新会话自动分配</label>
              <div className="lc-switch-line">
                <Switch
                  checked={form.autoAssign}
                  onChange={(checked) => patch({ autoAssign: checked })}
                />
                <span>开启后按在线坐席负载最低者自动接入</span>
              </div>
            </div>
            <div className="lc-form-item">
              <label>单坐席同时接待上限</label>
              <InputNumber
                min={1}
                max={50}
                value={form.maxSessionsPerAgent}
                onChange={(value) => patch({ maxSessionsPerAgent: Number(value) || 5 })}
                style={{ width: '100%' }}
              />
            </div>
          </div>
          <div className="lc-form-row">
            <div className="lc-form-item">
              <label>满意度评价</label>
              <div className="lc-switch-line">
                <Switch
                  checked={form.ratingEnabled}
                  onChange={(checked) => patch({ ratingEnabled: checked })}
                />
                <span>会话结束后邀请访客评价</span>
              </div>
            </div>
            <div className="lc-form-item">
              <label>评价标签</label>
              <Select
                mode="tags"
                value={form.ratingTags}
                onChange={(value) => patch({ ratingTags: value })}
                placeholder="输入标签后按 Enter 添加"
              />
            </div>
          </div>
        </div>
      )}
    </Drawer>
  );
}

interface EmbedModalProps {
  open: boolean;
  onClose: () => void;
  origin: string;
}

/** 官网嵌入代码：整窗 iframe 与右下角悬浮按钮两种方式 */
export function EmbedCodeModal({ open, onClose, origin }: EmbedModalProps) {
  const base = (origin || window.location.origin).replace(/\/$/, '');
  const consultUrl = `${base}/consult?embed=1`;

  const iframeCode = `<iframe
  src="${consultUrl}"
  width="400"
  height="640"
  style="border:1px solid #e1e4e8;border-radius:6px;background:#fff"
  title="在线咨询"
  loading="lazy"
></iframe>`;

  const launcherCode = `<script>
(function () {
  var src = "${consultUrl}";
  var wrap = document.createElement("div");
  wrap.style.cssText = "position:fixed;right:24px;bottom:24px;z-index:99999";
  var panel = document.createElement("iframe");
  panel.src = src;
  panel.title = "在线咨询";
  panel.style.cssText = "display:none;width:400px;height:640px;max-height:calc(100vh - 120px);border:1px solid #e1e4e8;border-radius:6px;background:#fff;box-shadow:0 12px 32px rgba(15,23,42,.16)";
  var btn = document.createElement("button");
  btn.type = "button";
  btn.textContent = "在线咨询";
  btn.style.cssText = "display:block;margin:12px 0 0 auto;height:44px;padding:0 22px;border:none;border-radius:22px;background:#1677ff;color:#fff;font-size:14px;cursor:pointer;box-shadow:0 6px 16px rgba(22,119,255,.28)";
  btn.onclick = function () {
    var open = panel.style.display !== "none";
    panel.style.display = open ? "none" : "block";
    btn.textContent = open ? "在线咨询" : "收起咨询";
  };
  wrap.appendChild(panel);
  wrap.appendChild(btn);
  document.body.appendChild(wrap);
})();
</script>`;

  const copy = async (text: string, label: string) => {
    const ok = await copyToClipboard(text);
    if (ok) antdMessage.success(`${label}已复制`);
    else antdMessage.warning('复制失败，请手动选中代码复制');
  };

  return (
    <Modal title="嵌入到官网" open={open} onCancel={onClose} footer={null} width={720}>
      <div className="lc-embed">
        <div className="lc-embed-block">
          <div className="lc-embed-head">
            <div>
              <div className="lc-embed-title">方式一：整窗 iframe</div>
              <div className="lc-embed-desc">适合「联系我们 / 在线客服」页面，宽 400、高 640。</div>
            </div>
            <Button size="small" icon={<CopyOutlined />} onClick={() => copy(iframeCode, 'iframe 代码')}>
              复制
            </Button>
          </div>
          <pre className="lc-code">{iframeCode}</pre>
        </div>
        <div className="lc-embed-block">
          <div className="lc-embed-head">
            <div>
              <div className="lc-embed-title">方式二：右下角悬浮按钮</div>
              <div className="lc-embed-desc">
                把下面代码放到官网 &lt;/body&gt; 前，即出现「在线咨询」按钮，点击展开窗口。
              </div>
            </div>
            <Button size="small" icon={<CopyOutlined />} onClick={() => copy(launcherCode, '悬浮按钮代码')}>
              复制
            </Button>
          </div>
          <pre className="lc-code">{launcherCode}</pre>
        </div>
        <div className="lc-embed-note">
          提示：窗口与主站同域部署时无需额外跨域配置；若官网与 ServHub 不同域名，请将官网域名加入后端
          CORS_ORIGIN，并在 nginx 为该域名放行 <code>/api/chat/*</code>。
        </div>
      </div>
    </Modal>
  );
}

interface QuickReplyDrawerProps {
  open: boolean;
  items: ChatQuickReply[];
  onClose: () => void;
  onChanged: () => void;
}

/** 快捷回复管理：列表 + 新增/编辑弹窗 */
export function QuickReplyDrawer({ open, items, onClose, onChanged }: QuickReplyDrawerProps) {
  const [editing, setEditing] = useState<ChatQuickReply | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<{ title: string; category: string; content: string; sortOrder: number }>();

  const openCreate = () => {
    setEditing(null);
    form.setFieldsValue({ title: '', category: '通用', content: '', sortOrder: (items.length + 1) * 10 });
    setFormOpen(true);
  };

  const openEdit = (item: ChatQuickReply) => {
    setEditing(item);
    form.setFieldsValue({
      title: item.title,
      category: item.category,
      content: item.content,
      sortOrder: item.sortOrder,
    });
    setFormOpen(true);
  };

  const submit = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      if (editing) {
        await livechatApi.updateQuickReply(editing.id, values);
      } else {
        await livechatApi.createQuickReply(values);
      }
      antdMessage.success(editing ? '快捷回复已更新' : '快捷回复已新增');
      setFormOpen(false);
      onChanged();
    } catch (error) {
      antdMessage.error((error as Error)?.message || '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const remove = async (item: ChatQuickReply) => {
    try {
      await livechatApi.deleteQuickReply(item.id);
      antdMessage.success('已删除');
      onChanged();
    } catch (error) {
      antdMessage.error((error as Error)?.message || '删除失败');
    }
  };

  const grouped = useMemo(() => {
    const map = new Map<string, ChatQuickReply[]>();
    items.forEach((item) => {
      const list = map.get(item.category) ?? [];
      list.push(item);
      map.set(item.category, list);
    });
    return Array.from(map.entries());
  }, [items]);

  return (
    <Drawer
      title="快捷回复管理"
      width={520}
      open={open}
      onClose={onClose}
      destroyOnClose
      extra={
        <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
          新增
        </Button>
      }
    >
      {items.length === 0 ? (
        <Empty description="还没有快捷回复" />
      ) : (
        grouped.map(([category, list]) => (
          <div key={category} className="lc-quick-group">
            <div className="lc-quick-group-title">{category}</div>
            <List
              size="small"
              dataSource={list}
              renderItem={(item) => (
                <List.Item
                  actions={[
                    <Tooltip key="edit" title="编辑">
                      <Button type="text" size="small" icon={<EditOutlined />} onClick={() => openEdit(item)} />
                    </Tooltip>,
                    <Popconfirm key="delete" title="删除这条快捷回复？" onConfirm={() => remove(item)}>
                      <Button type="text" size="small" danger icon={<DeleteOutlined />} />
                    </Popconfirm>,
                  ]}
                >
                  <List.Item.Meta
                    title={
                      <Space size={6}>
                        <span>{item.title}</span>
                        {!item.enabled ? <Tag>已停用</Tag> : null}
                        <span className="lc-quick-used">使用 {item.useCount} 次</span>
                      </Space>
                    }
                    description={<span className="lc-quick-content">{item.content}</span>}
                  />
                </List.Item>
              )}
            />
          </div>
        ))
      )}
      <Modal
        title={editing ? '编辑快捷回复' : '新增快捷回复'}
        open={formOpen}
        onCancel={() => setFormOpen(false)}
        onOk={submit}
        confirmLoading={saving}
        destroyOnClose
      >
        <Form form={form} layout="vertical">
          <Form.Item name="title" label="名称" rules={[{ required: true, message: '请填写名称' }]}>
            <Input maxLength={40} placeholder="如：开场问候" />
          </Form.Item>
          <Form.Item name="category" label="分组">
            <Input maxLength={20} placeholder="通用 / 售前 / 售后" />
          </Form.Item>
          <Form.Item name="content" label="内容" rules={[{ required: true, message: '请填写内容' }]}>
            <Input.TextArea autoSize={{ minRows: 4, maxRows: 8 }} maxLength={2000} showCount />
          </Form.Item>
          <Form.Item name="sortOrder" label="排序（越小越靠前）">
            <InputNumber min={0} max={9999} style={{ width: '100%' }} />
          </Form.Item>
        </Form>
      </Modal>
    </Drawer>
  );
}

interface TransferDialogProps {
  open: boolean;
  agents: Array<{ id: string; displayName: string; online: boolean; load: number; maxSessions: number; isSelf: boolean }>;
  onClose: () => void;
  onSubmit: (agentId: string, note: string) => Promise<void>;
}

/** 会话转接：选择在线客服并备注原因 */
export function TransferDialog({ open, agents, onClose, onSubmit }: TransferDialogProps) {
  const [agentId, setAgentId] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setAgentId('');
      setNote('');
    }
  }, [open]);

  const targets = agents.filter((item) => !item.isSelf);

  return (
    <Modal
      title="转接会话"
      open={open}
      onCancel={onClose}
      okText="确认转接"
      confirmLoading={submitting}
      okButtonProps={{ disabled: !agentId }}
      onOk={async () => {
        if (!agentId) return;
        setSubmitting(true);
        try {
          await onSubmit(agentId, note.trim());
          onClose();
        } finally {
          setSubmitting(false);
        }
      }}
    >
      <div className="lc-form-item">
        <label>转接给</label>
        <Select
          value={agentId || undefined}
          onChange={setAgentId}
          placeholder="选择客服"
          options={targets.map((item) => ({
            value: item.id,
            label: `${item.displayName}（${item.online ? '在线' : '离线'} · 接待 ${item.load}/${item.maxSessions}）`,
            disabled: !item.online,
          }))}
        />
      </div>
      <div className="lc-form-item">
        <label>转接说明（访客可见）</label>
        <Input.TextArea
          value={note}
          onChange={(event) => setNote(event.target.value)}
          autoSize={{ minRows: 2, maxRows: 4 }}
          maxLength={300}
          placeholder="如：客户需要私有化部署方案，请方案同事跟进"
        />
      </div>
      {targets.length === 0 ? (
        <div className="lc-form-hint">
          暂无可转接的客服：需要其他客服先打开「在线接待」页面保持在线。
        </div>
      ) : null}
    </Modal>
  );
}

interface CloseDialogProps {
  open: boolean;
  initialSummary: string;
  initialTags: string[];
  onClose: () => void;
  onSubmit: (payload: { summary: string; tags: string[]; reason: string }) => Promise<void>;
}

/** 结束会话：同时写会话小结与标签，便于后续回访 */
export function CloseSessionDialog({
  open,
  initialSummary,
  initialTags,
  onClose,
  onSubmit,
}: CloseDialogProps) {
  const [summary, setSummary] = useState(initialSummary);
  const [tags, setTags] = useState<string[]>(initialTags);
  const [reason, setReason] = useState('问题已解决');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setSummary(initialSummary);
      setTags(initialTags);
      setReason('问题已解决');
    }
  }, [open, initialSummary, initialTags]);

  return (
    <Modal
      title="结束会话"
      open={open}
      onCancel={onClose}
      okText="结束会话"
      confirmLoading={submitting}
      onOk={async () => {
        setSubmitting(true);
        try {
          await onSubmit({ summary: summary.trim(), tags, reason });
          onClose();
        } finally {
          setSubmitting(false);
        }
      }}
    >
      <div className="lc-form-item">
        <label>结束原因</label>
        <Select
          value={reason}
          onChange={setReason}
          options={[
            { value: '问题已解决', label: '问题已解决' },
            { value: '访客自行离开', label: '访客自行离开' },
            { value: '转由其他渠道跟进', label: '转由其他渠道跟进' },
            { value: '无效咨询', label: '无效咨询' },
          ]}
        />
      </div>
      <div className="lc-form-item">
        <label>会话小结</label>
        <Input.TextArea
          value={summary}
          onChange={(event) => setSummary(event.target.value)}
          autoSize={{ minRows: 3, maxRows: 6 }}
          maxLength={1000}
          showCount
          placeholder="记录客户诉求、处理结果与后续动作"
        />
      </div>
      <div className="lc-form-item">
        <label>会话标签</label>
        <Select
          mode="tags"
          value={tags}
          onChange={setTags}
          placeholder="如：售前咨询 / 私有化部署 / 待回访"
        />
      </div>
    </Modal>
  );
}
