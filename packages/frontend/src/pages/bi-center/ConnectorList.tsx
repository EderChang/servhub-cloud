import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert,
  Button,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tooltip,
  message,
} from 'antd';
import {
  ApiOutlined,
  CheckCircleFilled,
  CloseCircleFilled,
  DeleteOutlined,
  EditOutlined,
  ImportOutlined,
  PlusOutlined,
  ReloadOutlined,
  ThunderboltOutlined,
  WarningFilled,
} from '@ant-design/icons';
import { biCenterApi, errorText } from '../../api/biCenter';
import type { ConnectorItem } from './types';
import {
  CONNECTOR_TYPE_GROUPS,
  CONNECTOR_TYPE_META,
  isRemoteConnectorType,
} from './constants';
import { formatTime } from './format';
import { EmptyHint } from './ui';
import ConnectorImportModal from './ConnectorImportModal';

interface RemoteFieldDef {
  key: string;
  label: string;
  placeholder: string;
  secret?: boolean;
  required?: boolean;
  span?: 2;
}

const feishuFields = (baseHint: string): RemoteFieldDef[] => [
  { key: 'appId', label: 'App ID', placeholder: 'cli_xxxxxxxxxxxxxxxx', required: true },
  { key: 'appSecret', label: 'App Secret', placeholder: '应用密钥', secret: true, required: true },
  { key: 'appToken', label: '多维表格 App Token', placeholder: 'bascnxxxxxx，或直接粘贴 /base/ 链接', required: true, span: 2 },
  { key: 'apiBase', label: 'API 地址', placeholder: `留空使用默认 ${baseHint}`, span: 2 },
];

/** 各在线文档 / 多维表格平台所需的连接参数（非敏感字段会回填，密钥字段不回显） */
const REMOTE_FIELD_SCHEMA: Record<string, RemoteFieldDef[]> = {
  feishu_bitable: feishuFields('https://open.feishu.cn'),
  lark_bitable: feishuFields('https://open.larksuite.com'),
  dingtalk_notable: [
    { key: 'appKey', label: 'AppKey', placeholder: '钉钉开放平台应用的 AppKey', required: true },
    { key: 'appSecret', label: 'AppSecret', placeholder: '应用密钥', secret: true, required: true },
    { key: 'baseId', label: 'AI 表格 Base ID', placeholder: '多维表的 baseId', required: true },
    { key: 'operatorId', label: '操作人 unionId', placeholder: '有权限访问该表格的 unionId', required: true },
    { key: 'apiBase', label: 'API 地址', placeholder: '留空使用默认 https://api.dingtalk.com', span: 2 },
  ],
  tencent_docs: [
    { key: 'clientId', label: 'Client ID', placeholder: '腾讯文档开放平台应用的 Client ID', required: true },
    { key: 'openId', label: 'Open ID', placeholder: '授权用户的 Open ID', required: true },
    { key: 'accessToken', label: 'Access Token', placeholder: '接口调用凭证', secret: true, required: true },
    { key: 'fileId', label: '智能表格文档 ID', placeholder: 'fileID，或粘贴 /smartsheet/ 链接', required: true },
    { key: 'apiBase', label: 'API 地址', placeholder: '留空使用默认 https://docs.qq.com', span: 2 },
  ],
  wecom_doc: [
    { key: 'corpId', label: '企业 ID（corpid）', placeholder: '企业微信管理后台的 corpid', required: true },
    { key: 'corpSecret', label: '应用 Secret', placeholder: '自建应用的 Secret', secret: true, required: true },
    { key: 'docId', label: '智能表格 docid', placeholder: '微盘智能表格文档的 docid', required: true, span: 2 },
    { key: 'apiBase', label: 'API 地址', placeholder: '留空使用默认 https://qyapi.weixin.qq.com', span: 2 },
  ],
  wps_bitable: [
    { key: 'accessToken', label: 'Access Token', placeholder: '金山文档开放平台接口调用凭证', secret: true, required: true },
    { key: 'fileToken', label: '智能表格 file_token', placeholder: 'file_token，或粘贴 /ksheet/ 链接', required: true },
    { key: 'apiBase', label: 'API 地址', placeholder: '留空使用默认 https://developer.kdocs.cn', span: 2 },
  ],
  notion: [
    { key: 'token', label: 'Integration Token', placeholder: 'ntn_xxxxxxxx 或 secret_xxxxxxxx', secret: true, required: true, span: 2 },
    { key: 'apiBase', label: 'API 地址', placeholder: '留空使用默认 https://api.notion.com', span: 2 },
  ],
  airtable: [
    { key: 'token', label: 'Personal Access Token', placeholder: 'patXXXXXXXXXXXXXX', secret: true, required: true, span: 2 },
    { key: 'baseId', label: 'Base ID', placeholder: 'appXXXXXXXXXXXXXX，或粘贴 airtable.com/app… 链接', required: true },
    { key: 'apiBase', label: 'API 地址', placeholder: '留空使用默认 https://api.airtable.com' },
  ],
  google_sheets: [
    { key: 'spreadsheetId', label: 'Spreadsheet ID', placeholder: '表格分享链接 /spreadsheets/d/ 后的 ID', required: true, span: 2 },
    { key: 'apiKey', label: 'API Key', placeholder: '公开表格可填 API Key', secret: true },
    { key: 'accessToken', label: 'OAuth Access Token', placeholder: '与 API Key 至少填一项', secret: true },
    { key: 'apiBase', label: 'API 地址', placeholder: '留空使用默认 https://sheets.googleapis.com', span: 2 },
  ],
  ms_excel: [
    { key: 'tenantId', label: 'Tenant ID（目录 ID）', placeholder: 'Azure 应用所属租户的目录 ID', required: true },
    { key: 'clientId', label: 'Client ID（应用 ID）', placeholder: 'Azure 注册应用的客户端 ID', required: true },
    { key: 'clientSecret', label: 'Client Secret', placeholder: '客户端密码', secret: true, required: true },
    { key: 'driveId', label: 'Drive ID', placeholder: 'OneDrive / SharePoint 驱动器 ID', required: true },
    { key: 'itemId', label: 'Excel 文件 DriveItem ID', placeholder: '目标 Excel 文件在驱动器中的 itemId', required: true },
    { key: 'apiBase', label: 'Graph API 地址', placeholder: '留空使用默认 https://graph.microsoft.com/v1.0', span: 2 },
    { key: 'loginBase', label: '登录地址', placeholder: '留空使用默认 https://login.microsoftonline.com', span: 2 },
  ],
};

function maskText(value: unknown, keep = 6): string {
  const text = String(value ?? '').trim();
  if (!text) return '未配置';
  if (text.length <= keep * 2) return text;
  return `${text.slice(0, keep)}…${text.slice(-keep)}`;
}

/** 数据源列表「连接信息」列：远程类型展示关键配置摘要 */
function remoteSummary(item: ConnectorItem): string {
  const cfg = item.config ?? {};
  switch (item.type) {
    case 'feishu_bitable':
    case 'lark_bitable':
      return `App ${cfg.appId || '-'} · 表格 ${maskText(cfg.appToken, 8)}`;
    case 'dingtalk_notable':
      return `AppKey ${cfg.appKey || '-'} · Base ${maskText(cfg.baseId, 8)}`;
    case 'tencent_docs':
      return `文档 ${maskText(cfg.fileId, 8)} · Client ${maskText(cfg.clientId, 6)}`;
    case 'wecom_doc':
      return `企业 ${maskText(cfg.corpId, 6)} · 文档 ${maskText(cfg.docId, 8)}`;
    case 'wps_bitable':
      return `表格 ${maskText(cfg.fileToken, 8)}`;
    case 'notion':
      return `Token ${cfg.hasToken ? '已配置' : '未配置'} · 搜索全部 Database`;
    case 'airtable':
      return `Base ${maskText(cfg.baseId, 10)}`;
    case 'google_sheets':
      return `表格 ${maskText(cfg.spreadsheetId, 8)} · ${cfg.apiKey ? 'API Key' : cfg.accessToken ? 'OAuth' : '未配置凭证'}`;
    case 'ms_excel':
      return `Drive ${maskText(cfg.driveId, 6)} / 文件 ${maskText(cfg.itemId, 6)}`;
    default:
      return '';
  }
}

function remoteValuesFromConnector(item: ConnectorItem): Record<string, string> {
  const cfg = item.config ?? {};
  const values: Record<string, string> = {};
  for (const def of REMOTE_FIELD_SCHEMA[item.type] ?? []) {
    if (def.secret) continue;
    const value = cfg[def.key];
    values[def.key] = value === undefined || value === null ? '' : String(value);
  }
  return values;
}

interface ConnectorForm {
  name: string;
  type: string;
  description: string;
  host: string;
  port: number | null;
  database: string;
  username: string;
  password: string;
  url: string;
  method: string;
  headers: string;
  body: string;
  dataPath: string;
}

const EMPTY_FORM: ConnectorForm = {
  name: '',
  type: 'mysql',
  description: '',
  host: '',
  port: 3306,
  database: '',
  username: '',
  password: '',
  url: '',
  method: 'GET',
  headers: '{}',
  body: '',
  dataPath: '',
};

function formFromConnector(item: ConnectorItem): ConnectorForm {
  const cfg = item.config ?? {};
  if (item.type === 'http_api') {
    let headers = '{}';
    if (cfg.headers && typeof cfg.headers === 'object' && Object.keys(cfg.headers).length > 0) {
      headers = JSON.stringify(cfg.headers, null, 2);
    }
    return {
      ...EMPTY_FORM,
      name: item.name,
      type: item.type,
      description: item.description ?? '',
      url: cfg.url ?? '',
      method: cfg.method ?? 'GET',
      headers,
      body: cfg.body ?? '',
      dataPath: cfg.dataPath ?? '',
    };
  }
  return {
    ...EMPTY_FORM,
    name: item.name,
    type: item.type,
    description: item.description ?? '',
    host: cfg.host ?? '',
    port: cfg.port ?? (item.type === 'postgresql' ? 5432 : 3306),
    database: cfg.database ?? '',
    username: cfg.username ?? '',
    password: '',
  };
}

export default function ConnectorList() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [list, setList] = useState<ConnectorItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ConnectorItem | null>(null);
  const [form, setForm] = useState<ConnectorForm>(EMPTY_FORM);
  const [remoteValues, setRemoteValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importConnectorId, setImportConnectorId] = useState<string | undefined>();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await biCenterApi.listConnectors();
      setList(rows);
      setError(null);
    } catch (e) {
      setError(errorText(e, '数据源列表加载失败'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const patch = (value: Partial<ConnectorForm>) => setForm((prev) => ({ ...prev, ...value }));

  const openCreate = () => {
    setEditing(null);
    setForm({ ...EMPTY_FORM });
    setRemoteValues({});
    setModalOpen(true);
  };

  const openEdit = (item: ConnectorItem) => {
    setEditing(item);
    setForm(formFromConnector(item));
    setRemoteValues(isRemoteConnectorType(item.type) ? remoteValuesFromConnector(item) : {});
    setModalOpen(true);
  };

  const changeType = (type: string) => {
    setRemoteValues({});
    patch({
      type,
      port: type === 'postgresql' ? 5432 : 3306,
      headers: '{}',
    });
  };

  const submit = async () => {
    if (!form.name.trim()) {
      message.warning('请填写数据源名称');
      return;
    }
    let config: Record<string, any>;
    if (isRemoteConnectorType(form.type)) {
      config = {};
      for (const def of REMOTE_FIELD_SCHEMA[form.type] ?? []) {
        const value = String(remoteValues[def.key] ?? '').trim();
        if (def.secret) {
          // 编辑时留空表示保持原有密钥不变（不传该字段，由后端沿用已加密保存的值）
          if (value) config[def.key] = value;
          else if (def.required && !editing) {
            message.warning(`请填写${def.label}`);
            return;
          }
        } else if (def.required && !value) {
          message.warning(`请填写${def.label}`);
          return;
        } else if (value) {
          config[def.key] = value;
        }
      }
      if (form.type === 'google_sheets' && !config.apiKey && !config.accessToken && !editing?.config?.hasCredential) {
        message.warning('API Key 与 OAuth Access Token 至少填写一项');
        return;
      }
    } else if (form.type === 'http_api') {
      if (!/^https?:\/\//i.test(form.url.trim())) {
        message.warning('API 地址需以 http:// 或 https:// 开头');
        return;
      }
      let headers: Record<string, any> = {};
      if (form.headers.trim()) {
        try {
          headers = JSON.parse(form.headers);
        } catch {
          message.warning('请求头需要是合法的 JSON 对象，例如 {"Authorization": "Bearer xxx"}');
          return;
        }
        if (!headers || typeof headers !== 'object' || Array.isArray(headers)) {
          message.warning('请求头需要是 JSON 对象（不能是数组）');
          return;
        }
      }
      config = {
        url: form.url.trim(),
        method: form.method,
        headers,
        body: form.method === 'POST' ? form.body : '',
        dataPath: form.dataPath.trim(),
      };
    } else {
      if (!form.host.trim()) {
        message.warning('请填写主机地址');
        return;
      }
      if (!form.database.trim()) {
        message.warning('请填写数据库名');
        return;
      }
      if (!form.username.trim()) {
        message.warning('请填写用户名');
        return;
      }
      if (!editing && !form.password) {
        message.warning('请填写数据库密码');
        return;
      }
      config = {
        host: form.host.trim(),
        port: form.port ?? (form.type === 'postgresql' ? 5432 : 3306),
        database: form.database.trim(),
        username: form.username.trim(),
      };
      // 编辑时留空表示保持原密码不变（不传 password 字段）
      if (form.password) config.password = form.password;
      else if (!editing) config.password = '';
    }

    setSaving(true);
    try {
      if (editing) {
        await biCenterApi.updateConnector(editing.id, {
          name: form.name.trim(),
          description: form.description.trim(),
          config,
        });
        message.success('数据源已更新');
      } else {
        await biCenterApi.createConnector({
          name: form.name.trim(),
          type: form.type,
          description: form.description.trim(),
          config,
        });
        message.success('数据源已创建，可点击「测试连接」验证连通性');
      }
      setModalOpen(false);
      void load();
    } catch (e) {
      message.error(errorText(e, '保存数据源失败'));
    } finally {
      setSaving(false);
    }
  };

  const testConnection = async (item: ConnectorItem) => {
    setTestingId(item.id);
    try {
      const res = await biCenterApi.testConnector(item.id);
      if (res.ok) message.success(`「${item.name}」连接成功，耗时 ${res.latencyMs} ms`);
      else message.error(`「${item.name}」连接失败：${res.message}`);
      void load();
    } catch (e) {
      message.error(errorText(e, '测试连接失败'));
    } finally {
      setTestingId(null);
    }
  };

  const remove = async (item: ConnectorItem) => {
    try {
      await biCenterApi.deleteConnector(item.id);
      message.success('数据源已删除');
      void load();
    } catch (e) {
      message.error(errorText(e, '删除数据源失败'));
    }
  };

  const openImport = (item?: ConnectorItem) => {
    setImportConnectorId(item?.id);
    setImportOpen(true);
  };

  const columns = [
    {
      title: '数据源',
      dataIndex: 'name',
      width: 300,
      ellipsis: true,
      render: (_: any, item: ConnectorItem) => {
        const meta = CONNECTOR_TYPE_META[item.type] ?? { label: item.type, color: '#5f6a76', bg: '#eef1f4' };
        return (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <span
              style={{
                width: 30, height: 30, borderRadius: 4, display: 'inline-flex', alignItems: 'center',
                justifyContent: 'center', background: meta.bg, color: meta.color, fontSize: 14, flexShrink: 0,
              }}
            >
              <ApiOutlined />
            </span>
            <div style={{ minWidth: 0 }}>
              <div title={item.name} style={{ fontWeight: 600, color: 'var(--bic-ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {item.name}
              </div>
              <div style={{ fontSize: 12, color: 'var(--bic-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {item.description || meta.desc}
              </div>
            </div>
          </div>
        );
      },
    },
    {
      title: '类型',
      dataIndex: 'type',
      width: 168,
      render: (type: string) => (
        <span className="bic-tag is-primary" style={{ whiteSpace: 'nowrap' }}>{CONNECTOR_TYPE_META[type]?.label ?? type}</span>
      ),
    },
    {
      title: '连接信息',
      key: 'target',
      render: (_: any, item: ConnectorItem) => {
        const cfg = item.config ?? {};
        const text = item.type === 'http_api'
          ? `${cfg.method || 'GET'} ${cfg.url || ''}`
          : isRemoteConnectorType(item.type)
            ? remoteSummary(item)
            : `${cfg.username || ''}@${cfg.host || ''}:${cfg.port || ''}/${cfg.database || ''}`;
        return <span className="bic-mono" style={{ color: 'var(--bic-muted)' }} title={text}>{text}</span>;
      },
    },
    {
      title: '连接状态',
      key: 'status',
      width: 102,
      render: (_: any, item: ConnectorItem) => {
        if (item.status === 'success') {
          return (
            <Tooltip title={`最近测试：${formatTime(item.lastTestAt)}`}>
              <span style={{ color: 'var(--bic-success)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <CheckCircleFilled /> 正常
              </span>
            </Tooltip>
          );
        }
        if (item.status === 'failed') {
          return (
            <Tooltip title={item.lastError || '连接失败'}>
              <span style={{ color: 'var(--bic-danger)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <CloseCircleFilled /> 异常
              </span>
            </Tooltip>
          );
        }
        return (
          <span style={{ color: 'var(--bic-muted)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <WarningFilled style={{ opacity: 0.5 }} /> 未测试
          </span>
        );
      },
    },
    {
      title: '数据集',
      dataIndex: 'tableCount',
      width: 64,
      align: 'right' as const,
      render: (count: number) => <span style={{ fontVariantNumeric: 'tabular-nums' }}>{count}</span>,
    },
    {
      title: '操作',
      key: 'actions',
      width: 288,
      render: (_: any, item: ConnectorItem) => (
        <Space size={2} wrap>
          <Button
            type="link"
            size="small"
            icon={<ThunderboltOutlined />}
            loading={testingId === item.id}
            onClick={() => testConnection(item)}
          >
            测试
          </Button>
          <Button type="link" size="small" icon={<ImportOutlined />} onClick={() => openImport(item)}>
            导入
          </Button>
          <Button type="link" size="small" icon={<EditOutlined />} onClick={() => openEdit(item)}>
            编辑
          </Button>
          <Popconfirm
            title="删除数据源"
            description="删除后不会删除已导入的数据集，确定删除该数据源吗？"
            okText="删除"
            cancelText="取消"
            okButtonProps={{ danger: true }}
            onConfirm={() => remove(item)}
          >
            <Button type="link" size="small" danger icon={<DeleteOutlined />}>删除</Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const isHttp = form.type === 'http_api';
  const isRemote = isRemoteConnectorType(form.type);
  const remoteFields = isRemote ? REMOTE_FIELD_SCHEMA[form.type] ?? [] : [];
  const typeMeta = CONNECTOR_TYPE_META[form.type];

  return (
    <div className="bic-page">
      <div className="bic-toolbar">
        <div className="bic-toolbar-spacer" />
        <Button icon={<ReloadOutlined />} onClick={load} loading={loading}>刷新</Button>
        <Button icon={<ImportOutlined />} onClick={() => openImport(undefined)}>从数据源导入数据集</Button>
        <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>新建数据源</Button>
      </div>

      {error && <Alert type="error" showIcon message={error} action={<Button size="small" onClick={load}>重试</Button>} />}

      <div className="bic-card">
        <Table<ConnectorItem>
          className="bic-project-table"
          rowKey="id"
          size="middle"
          loading={loading}
          dataSource={list}
          columns={columns as any}
          pagination={false}
          scroll={{ x: 960 }}
          locale={{
            emptyText: (
              <EmptyHint text="还没有数据源。可新建数据库、HTTP API 接口，或接入飞书、钉钉、腾讯文档、企业微信、WPS、Lark、Notion、Airtable、Google Sheets、Microsoft Excel Online 等在线文档多维表格；也可以直接在「数据集」中上传 Excel / CSV 文件。">
                <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>新建数据源</Button>
              </EmptyHint>
            ),
          }}
        />
      </div>

      <Modal
        open={modalOpen}
        title={editing ? '编辑数据源' : '新建数据源'}
        width={600}
        okText={editing ? '保存' : '创建'}
        cancelText="取消"
        confirmLoading={saving}
        onOk={submit}
        onCancel={() => { if (!saving) setModalOpen(false); }}
        maskClosable={false}
        destroyOnClose
      >
        <div className="bic-form-stack">
          <div className="bic-form-row">
            <label className="bic-form-label">数据源类型</label>
            <Select
              value={form.type}
              onChange={changeType}
              disabled={Boolean(editing)}
              showSearch
              optionFilterProp="label"
              options={CONNECTOR_TYPE_GROUPS.map((group) => ({
                label: group.label,
                options: group.types.map((type) => ({ value: type, label: CONNECTOR_TYPE_META[type]?.label ?? type })),
              }))}
            />
            {typeMeta && <div className="bic-inline-note">{typeMeta.desc}</div>}
          </div>
          <div className="bic-form-row">
            <label className="bic-form-label">名称</label>
            <Input
              value={form.name}
              onChange={(e) => patch({ name: e.target.value })}
              placeholder="例如：生产订单库 / 门店客流 API / 飞书销售多维表"
              maxLength={60}
            />
          </div>

          {isRemote ? (
            <>
              <div className="bic-form-grid-2">
                {remoteFields.map((def) => (
                  <div
                    className="bic-form-row"
                    key={def.key}
                    style={def.span === 2 ? { gridColumn: '1 / -1' } : undefined}
                  >
                    <label className="bic-form-label">
                      {def.label}{def.required ? '' : '（可选）'}
                    </label>
                    {def.secret ? (
                      <Input.Password
                        value={remoteValues[def.key] ?? ''}
                        onChange={(e) => setRemoteValues((prev) => ({ ...prev, [def.key]: e.target.value }))}
                        placeholder={editing ? '留空保持不变' : def.placeholder}
                        autoComplete="new-password"
                      />
                    ) : (
                      <Input
                        value={remoteValues[def.key] ?? ''}
                        onChange={(e) => setRemoteValues((prev) => ({ ...prev, [def.key]: e.target.value }))}
                        placeholder={def.placeholder}
                        autoComplete="off"
                      />
                    )}
                  </div>
                ))}
              </div>
              <div className="bic-inline-note">
                {form.type === 'google_sheets'
                  ? 'API Key 与 OAuth Access Token 至少填写一项；密钥使用 AES-256-GCM 加密存储，编辑时留空保持不变。'
                  : '密钥使用 AES-256-GCM 加密存储，页面不会回显；编辑时留空表示保持原有密钥不变。'}
              </div>
            </>
          ) : isHttp ? (
            <>
              <div className="bic-form-row">
                <label className="bic-form-label">请求地址</label>
                <Input
                  value={form.url}
                  onChange={(e) => patch({ url: e.target.value })}
                  placeholder="https://api.example.com/v1/orders"
                />
              </div>
              <div className="bic-form-grid-2">
                <div className="bic-form-row">
                  <label className="bic-form-label">请求方法</label>
                  <Select
                    value={form.method}
                    onChange={(value) => patch({ method: value })}
                    options={[
                      { value: 'GET', label: 'GET' },
                      { value: 'POST', label: 'POST' },
                    ]}
                  />
                </div>
                <div className="bic-form-row">
                  <label className="bic-form-label">数据路径</label>
                  <Input
                    value={form.dataPath}
                    onChange={(e) => patch({ dataPath: e.target.value })}
                    placeholder="如 data.list，留空自动识别"
                  />
                </div>
              </div>
              <div className="bic-form-row">
                <label className="bic-form-label">请求头（JSON）</label>
                <Input.TextArea
                  value={form.headers}
                  onChange={(e) => patch({ headers: e.target.value })}
                  rows={3}
                  placeholder='{"Authorization": "Bearer xxx"}'
                  className="bic-mono"
                />
              </div>
              {form.method === 'POST' && (
                <div className="bic-form-row">
                  <label className="bic-form-label">请求体</label>
                  <Input.TextArea
                    value={form.body}
                    onChange={(e) => patch({ body: e.target.value })}
                    rows={3}
                    placeholder='{"page": 1, "size": 100}'
                    className="bic-mono"
                  />
                </div>
              )}
            </>
          ) : (
            <>
              <div className="bic-form-grid-2">
                <div className="bic-form-row">
                  <label className="bic-form-label">主机地址</label>
                  <Input
                    value={form.host}
                    onChange={(e) => patch({ host: e.target.value })}
                    placeholder="127.0.0.1 或 db.example.com"
                  />
                </div>
                <div className="bic-form-row">
                  <label className="bic-form-label">端口</label>
                  <InputNumber
                    value={form.port}
                    onChange={(value) => patch({ port: value })}
                    min={1}
                    max={65535}
                    style={{ width: '100%' }}
                  />
                </div>
              </div>
              <div className="bic-form-row">
                <label className="bic-form-label">数据库名</label>
                <Input value={form.database} onChange={(e) => patch({ database: e.target.value })} placeholder="例如：analytics" />
              </div>
              <div className="bic-form-grid-2">
                <div className="bic-form-row">
                  <label className="bic-form-label">用户名</label>
                  <Input value={form.username} onChange={(e) => patch({ username: e.target.value })} placeholder="数据库用户名" autoComplete="off" />
                </div>
                <div className="bic-form-row">
                  <label className="bic-form-label">密码</label>
                  <Input.Password
                    value={form.password}
                    onChange={(e) => patch({ password: e.target.value })}
                    placeholder={editing ? '留空保持不变' : '数据库密码'}
                    autoComplete="new-password"
                  />
                </div>
              </div>
              <div className="bic-inline-note">密码使用 AES-256-GCM 加密存储，页面不会回显已保存的密码。</div>
            </>
          )}

          <div className="bic-form-row">
            <label className="bic-form-label">说明</label>
            <Input
              value={form.description}
              onChange={(e) => patch({ description: e.target.value })}
              placeholder="可选：描述数据源用途"
              maxLength={200}
            />
          </div>
        </div>
      </Modal>

      <ConnectorImportModal
        open={importOpen}
        connectorId={importConnectorId}
        onClose={() => setImportOpen(false)}
        onImported={(table) => {
          setImportOpen(false);
          navigate(`/bi-center/tables/${table.id}`);
        }}
      />
    </div>
  );
}
