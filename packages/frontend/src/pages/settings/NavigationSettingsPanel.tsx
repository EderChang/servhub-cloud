import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert,
  Button,
  Col,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Row,
  Space,
  Spin,
  Switch,
  Table,
  Tabs,
  Tag,
  Typography,
  Upload,
  message,
  type TableColumnsType, } from 'antd';
import {
  AppstoreOutlined,
  DashboardOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  ExportOutlined,
  FileTextOutlined,
  GlobalOutlined,
  HolderOutlined,
  LinkOutlined,
  PlusOutlined,
  ReloadOutlined,
  SaveOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import { UploadTaskList, useUploadTasks } from '../../components/UploadProgress';
import {
  attachmentsApi,
  licenseApi,
  rolesApi,
  settingsApi,
  type IframeImportResult,
  type IframePageSetting,
  type NavigationItemSetting,
  type NavigationSettings,
} from '../../api';
import {
  BUILT_IN_NAVIGATION_ITEMS,
  DEFAULT_NAVIGATION_SETTINGS,
  normalizeNavigationSettings,
} from '../../navigation/config';
import GroupManagementPanel from './GroupManagementPanel';
import ServhubSelect from '../../components/ServhubSelect';
import HelpTip from '../../components/HelpTip';
import { withBase } from '../../utils/basePath';

const { Text, Title } = Typography;

/** 读取文件为 DataURL（品牌图以 base64 存入导航配置） */
function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error ?? new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
}

const BUILTIN_GROUP_OPTIONS = [
  { value: 'root', label: '一级导航' },
  { value: 'entities', label: '实体分组' },
  { value: 'bi', label: '数据看板分组' },
  { value: 'analysis', label: '效能分析分组' },
  { value: 'hrms', label: 'HRMS 分组' },
  { value: 'collab', label: '工作协作分组' },
  { value: 'admin', label: '管理分组' },
];

const ICON_OPTIONS = [
  { value: 'link', label: '链接', icon: <LinkOutlined /> },
  { value: 'global', label: '网页', icon: <GlobalOutlined /> },
  { value: 'file', label: '文档', icon: <FileTextOutlined /> },
  { value: 'app', label: '应用', icon: <AppstoreOutlined /> },
  { value: 'dashboard', label: '看板', icon: <DashboardOutlined /> },
];

const LOCATION_ORDER = ['一级导航', '实体', '数据看板', 'HRMS', '管理'];

function renderIcon(icon: IframePageSetting['icon']) {
  return ICON_OPTIONS.find((item) => item.value === icon)?.icon ?? <LinkOutlined />;
}

export default function NavigationSettingsPanel() {
  const [config, setConfig] = useState<NavigationSettings>(
    DEFAULT_NAVIGATION_SETTINGS,
  );

  const groupOptions = useMemo(() => {
    const customGroups = config.items
      .filter((item) => item.key.startsWith('group-') && !BUILTIN_GROUP_OPTIONS.some((g) => 'group-' + g.value === item.key))
      .map((item) => ({
        value: item.key.replace('group-', ''),
        label: item.label || item.key,
      }));
    return [...BUILTIN_GROUP_OPTIONS, ...customGroups];
  }, [config.items]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [iframeModalOpen, setIframeModalOpen] = useState(false);
  const [editingIframeKey, setEditingIframeKey] = useState<string | null>(null);
  const [draggingBuiltInKey, setDraggingBuiltInKey] = useState<string | null>(null);
  const [draggingIframeKey, setDraggingIframeKey] = useState<string | null>(null);
  const [roleOptions, setRoleOptions] = useState<Array<{ value: string; label: string }>>([]);
  const builtInDragSourceRef = useRef<string | null>(null);
  const builtInDragTargetRef = useRef<string | null>(null);
  const iframeDragSourceRef = useRef<string | null>(null);
  const iframeDragTargetRef = useRef<string | null>(null);
  const [iframeForm] = Form.useForm<IframePageSetting>();
  // iframe 页面 Excel 批量导入
  const navigate = useNavigate();
  const [oemLocked, setOemLocked] = useState(false);
  const [iframeImporting, setIframeImporting] = useState(false);
  const [iframeImportResult, setIframeImportResult] = useState<IframeImportResult | null>(null);
  const [announcementText, setAnnouncementText] = useState('');
  const [attachmentMaxSizeMb, setAttachmentMaxSizeMb] = useState(10);
  // 品牌图 / 背景图上传：带进度、可取消、失败可见原因
  const uploads = useUploadTasks();
  const accessMode = Form.useWatch('accessMode', iframeForm);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [value, attachmentConfig] = await Promise.all([
        settingsApi.getNavigation(),
        attachmentsApi.getConfig(),
      ]);
      setConfig(normalizeNavigationSettings(value));
      setAttachmentMaxSizeMb(attachmentConfig.maxSizeMb);
    } catch (error) {
      const err = error as { message?: string };
      message.error(err.message || '导航配置加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    void licenseApi
      .getStatus()
      .then((status) => setOemLocked(status.oemAllowed === false || status.edition === 'free'))
      .catch(() => setOemLocked(false));
    void rolesApi.list({ page: 1, pageSize: 100 })
      .then((result) => {
        setRoleOptions(
          (result.items ?? []).map((role) => ({ value: role.name, label: role.label })),
        );
      })
      .catch(() => setRoleOptions([]));
  }, [load]);

  useEffect(() => {
    const stopDragging = () => {
      setDraggingBuiltInKey(null);
      setDraggingIframeKey(null);
      builtInDragSourceRef.current = null;
      builtInDragTargetRef.current = null;
      iframeDragSourceRef.current = null;
      iframeDragTargetRef.current = null;
    };
    window.addEventListener('mouseup', stopDragging);
    return () => window.removeEventListener('mouseup', stopDragging);
  }, []);

  const updateItem = (
    key: string,
    changes: Partial<NavigationItemSetting>,
  ) => {
    setConfig((current) => ({
      ...current,
      items: current.items.map((item) =>
        item.key === key ? { ...item, ...changes } : item,
      ),
    }));
  };

  const builtInRows = useMemo<
    Array<NavigationItemSetting & { location: string }>
  >(
    () =>
      BUILT_IN_NAVIGATION_ITEMS.map((item) => {
        const saved = config.items.find((value) => value.key === item.key);
        return {
          key: item.key,
          label: saved?.label || item.label,
          visible: saved?.visible ?? true,
          sortOrder: saved?.sortOrder ?? item.sortOrder,
          location: item.location,
        };
      }).sort((left, right) => {
        const locationDiff = LOCATION_ORDER.indexOf(left.location) - LOCATION_ORDER.indexOf(right.location);
        return locationDiff || left.sortOrder - right.sortOrder;
      }),
    [config.items],
  );

  const save = async (
    nextConfig = config,
    options?: {
      signal?: AbortSignal;
      onProgress?: (loaded: number, total: number) => void;
      /** 由上传卡片接管提示与错误展示，内部错误向上抛 */
      viaUpload?: boolean;
    },
  ): Promise<boolean> => {
    setSaving(true);
    try {
      const saved = await settingsApi.updateNavigation(nextConfig, {
        signal: options?.signal,
        onProgress: options?.onProgress,
        silent: options?.viaUpload,
      });
      setConfig(normalizeNavigationSettings(saved));
      window.dispatchEvent(new Event('navigation-config-changed'));
      if (!options?.viaUpload) message.success('导航布局已保存');
      return true;
    } catch (error) {
      // 上传卡片负责展示失败原因，这里不再弹全局提示
      if (options?.viaUpload) throw error;
      const err = error as { message?: string };
      message.error(err.message || '保存失败');
      return false;
    } finally {
      setSaving(false);
    }
  };

  /** 品牌图（Logo / 深色 Logo / 标签页图标）以 base64 存入导航配置 */
  const uploadBrandingImage = async (
    field: 'logoUrl' | 'logoDarkUrl' | 'loginLogoUrl' | 'faviconUrl',
    label: string,
    file: File,
    maxBytes = 2 * 1024 * 1024,
  ) => {
    if (file.size > maxBytes) {
      message.error(`${label}不能超过 ${Math.round((maxBytes / 1024 / 1024) * 100) / 100}MB`);
      return;
    }
    const saved = await uploads.start(
      { name: `${label} · ${file.name}`, size: file.size, scope: 'branding' },
      async ({ signal, onProgress }) => {
        const dataUrl = await readFileAsDataUrl(file);
        return save({ ...config, [field]: dataUrl }, { signal, onProgress, viaUpload: true });
      },
    );
    if (saved) message.success(`${label}已更新`);
  };

  /** 登录页 / 激活页背景：先传附件，再写入配置 */
  const uploadLoginBackground = async (file: File) => {
    const isVideo = file.type.startsWith('video/');
    const isImage = file.type.startsWith('image/');
    if (!isVideo && !isImage) {
      message.error('请选择支持的图片或视频文件');
      return;
    }
    if (file.size > attachmentMaxSizeMb * 1024 * 1024) {
      message.error(`背景${isVideo ? '视频' : '图片'}不能超过附件设置中的 ${attachmentMaxSizeMb}MB 限制`);
      return;
    }
    const saved = await uploads.start(
      {
        name: `${isVideo ? '背景视频' : '背景图片'} · ${file.name}`,
        size: file.size,
        scope: 'branding-background',
      },
      async ({ signal, onProgress }) => {
        const attachment = await attachmentsApi.upload(
          file,
          'BrandingBackground',
          'login-activation',
          { signal, onProgress },
        );
        if (!attachment) throw new Error('背景文件上传未完成');
        return save(
          { ...config, loginBackgroundUrl: `/api/attachments/branding-background/${attachment.id}` },
          { signal, viaUpload: true },
        );
      },
    );
    if (saved) message.success('背景已更新');
  };

  /** 下载 iframe 页面导入模板 */
  const downloadIframeTemplate = async () => {
    try {
      const blob = await settingsApi.iframeTemplate();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'iframe页面_导入模板.xlsx';
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      message.error((error as { message?: string }).message || '模板下载失败');
    }
  };

  /** 导入 Excel：按「页面标识」覆盖或新增，结果逐行展示 */
  const importIframeFile = async (file: File) => {
    setIframeImporting(true);
    try {
      const result = await settingsApi.importIframePages(file);
      setIframeImportResult(result);
      if (result.created || result.updated) {
        await load();
        window.dispatchEvent(new Event('navigation-config-changed'));
      }
    } catch (error) {
      message.error((error as { message?: string }).message || '导入失败');
    } finally {
      setIframeImporting(false);
    }
  };

  const openIframeModal = (item?: IframePageSetting) => {
    setEditingIframeKey(item?.key ?? null);
    iframeForm.setFieldsValue(
      item ?? {
        key: '',
        name: '',
        url: '',
        icon: 'global',
        group: 'root',
        sortOrder: 100,
        enabled: true,
        adminOnly: false,
        accessMode: 'all',
        allowedRoles: [],
        sandbox: false,
        allowFullscreen: true,
        compatibilityMode: false,
      },
    );
    setIframeModalOpen(true);
  };

  const saveIframe = async () => {
    let values: IframePageSetting;
    try {
      values = await iframeForm.validateFields();
    } catch {
      return;
    }
    const duplicate = config.iframePages.some(
      (item) => item.key === values.key && item.key !== editingIframeKey,
    );
    if (duplicate) {
      iframeForm.setFields([
        { name: 'key', errors: ['页面标识已存在'] },
      ]);
      return;
    }
    const existingSortOrder = editingIframeKey
      ? config.iframePages.find((item) => item.key === editingIframeKey)?.sortOrder
      : undefined;
    const nextSortOrder = existingSortOrder ?? (
      Math.max(
        -10,
        ...config.iframePages
          .filter((item) => item.group === values.group)
          .map((item) => item.sortOrder),
      ) + 10
    );
    const normalizedValues: IframePageSetting = {
      ...values,
      sortOrder: nextSortOrder,
      adminOnly: values.accessMode === 'admin',
      allowedRoles: values.accessMode === 'roles' ? (values.allowedRoles ?? []) : [],
    };
    const nextPages = editingIframeKey
      ? config.iframePages.map((item) =>
          item.key === editingIframeKey ? normalizedValues : item,
        )
      : [...config.iframePages, normalizedValues];
    const nextConfig = { ...config, iframePages: nextPages };
    setConfig(nextConfig);
    setIframeModalOpen(false);
    await save(nextConfig);
  };

  const deleteIframe = async (key: string) => {
    const nextConfig = {
      ...config,
      iframePages: config.iframePages.filter((item) => item.key !== key),
    };
    setConfig(nextConfig);
    await save(nextConfig);
  };

  const addAnnouncement = async () => {
    const text = announcementText.trim();
    if (!text) {
      message.warning('请输入公告内容');
      return;
    }
    const nextConfig = {
      ...config,
      announcements: [
        ...(config.announcements ?? []),
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
          text,
          enabled: true,
          createdAt: new Date().toISOString(),
        },
      ],
    };
    setAnnouncementText('');
    await save(nextConfig);
  };

  const updateAnnouncement = async (id: string, enabled: boolean) => {
    await save({
      ...config,
      announcements: (config.announcements ?? []).map((item) =>
        item.id === id ? { ...item, enabled } : item,
      ),
    });
  };

  const removeAnnouncement = async (id: string) => {
    await save({
      ...config,
      announcements: (config.announcements ?? []).filter((item) => item.id !== id),
    });
  };

  const moveBuiltInItem = (sourceKey: string, targetKey: string) => {
    if (sourceKey === targetKey) return;
    const source = builtInRows.find((item) => item.key === sourceKey);
    const target = builtInRows.find((item) => item.key === targetKey);
    if (!source || !target) return;
    if (source.location !== target.location) {
      message.warning('菜单只能在同一层级内调整顺序');
      return;
    }

    const rows = builtInRows.filter((item) => item.location === source.location);
    const sourceIndex = rows.findIndex((item) => item.key === sourceKey);
    const targetIndex = rows.findIndex((item) => item.key === targetKey);
    const reordered = [...rows];
    const [moved] = reordered.splice(sourceIndex, 1);
    reordered.splice(targetIndex, 0, moved);
    const orderMap = new Map(reordered.map((item, index) => [item.key, index * 10]));

    setConfig((current) => ({
      ...current,
      items: current.items.map((item) => (
        orderMap.has(item.key)
          ? { ...item, sortOrder: orderMap.get(item.key)! }
          : item
      )),
    }));
  };

  const moveIframeItem = (sourceKey: string, targetKey: string) => {
    if (sourceKey === targetKey) return;
    const source = config.iframePages.find((item) => item.key === sourceKey);
    const target = config.iframePages.find((item) => item.key === targetKey);
    if (!source || !target) return;
    if (source.group !== target.group) {
      message.warning('iframe 页面只能在同一导航位置内调整顺序');
      return;
    }

    const groupItems = config.iframePages
      .filter((item) => item.group === source.group)
      .sort((left, right) => left.sortOrder - right.sortOrder);
    const sourceIndex = groupItems.findIndex((item) => item.key === sourceKey);
    const targetIndex = groupItems.findIndex((item) => item.key === targetKey);
    const reordered = [...groupItems];
    const [moved] = reordered.splice(sourceIndex, 1);
    reordered.splice(targetIndex, 0, moved);
    const orderMap = new Map(reordered.map((item, index) => [item.key, index * 10]));

    setConfig((current) => ({
      ...current,
      iframePages: current.iframePages.map((item) => (
        orderMap.has(item.key)
          ? { ...item, sortOrder: orderMap.get(item.key)! }
          : item
      )),
    }));
  };

  const builtInColumns: TableColumnsType<
    NavigationItemSetting & { location: string }
  > = [
    {
      title: '',
      key: 'drag',
      width: 44,
      align: 'center',
      render: (_, item) => (
        <Button
          type="text"
          size="small"
          draggable
          aria-label={`拖动${item.label}`}
          icon={<HolderOutlined />}
          style={{ color: '#8c8c8c', cursor: 'grab' }}
          onMouseDown={(event) => {
            event.preventDefault();
            builtInDragSourceRef.current = item.key;
            builtInDragTargetRef.current = item.key;
            setDraggingBuiltInKey(item.key);
          }}
          onDragStart={(event) => {
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', item.key);
            builtInDragSourceRef.current = item.key;
            builtInDragTargetRef.current = item.key;
            setDraggingBuiltInKey(item.key);
          }}
        />
      ),
    },
    {
      title: '菜单项',
      key: 'item',
      width: 220,
      render: (_, item) => (
        <div>
          <Text strong>{item.label}</Text>
          <div>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {item.key}
            </Text>
          </div>
        </div>
      ),
    },
    {
      title: '位置',
      dataIndex: 'location',
      width: 120,
      render: (value: string) => <Tag>{value}</Tag>,
    },
    {
      title: '显示名称',
      key: 'label',
      render: (_, item) => (
        <Input
          value={item.label}
          maxLength={50}
          onChange={(event) => updateItem(item.key, { label: event.target.value })}
        />
      ),
    },
    {
      title: '显示',
      key: 'visible',
      width: 80,
      align: 'center',
      render: (_, item) => (
        <Switch
          checked={item.visible}
          onChange={(visible) => updateItem(item.key, { visible })}
        />
      ),
    },
  ];

  const iframeColumns: TableColumnsType<IframePageSetting> = [
    {
      title: '',
      key: 'drag',
      width: 44,
      align: 'center',
      render: (_, item) => (
        <Button
          type="text"
          size="small"
          draggable
          aria-label={`拖动${item.name}`}
          icon={<HolderOutlined />}
          style={{ color: '#8c8c8c', cursor: 'grab' }}
          onMouseDown={(event) => {
            event.preventDefault();
            iframeDragSourceRef.current = item.key;
            iframeDragTargetRef.current = item.key;
            setDraggingIframeKey(item.key);
          }}
          onDragStart={(event) => {
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', item.key);
            iframeDragSourceRef.current = item.key;
            iframeDragTargetRef.current = item.key;
            setDraggingIframeKey(item.key);
          }}
        />
      ),
    },
    {
      title: '页面',
      key: 'name',
      width: 190,
      render: (_, item) => (
        <Space>
          {renderIcon(item.icon)}
          <div>
            <Text strong>{item.name}</Text>
            <div>
              <Text type="secondary" style={{ fontSize: 12 }}>
                /iframe/{item.key}
              </Text>
            </div>
          </div>
        </Space>
      ),
    },
    {
      title: '地址',
      dataIndex: 'url',
      ellipsis: true,
    },
    {
      title: '位置',
      dataIndex: 'group',
      width: 130,
      render: (value: string) =>
        groupOptions.find((item) => item.value === value)?.label ?? value,
    },
    {
      title: '权限',
      key: 'permission',
      width: 150,
      render: (_, item) => {
        if (item.accessMode === 'admin' || item.adminOnly) {
          return <Tag color="blue">角色权限 + 仅管理员</Tag>;
        }
        if (item.accessMode === 'roles') {
          return <Tag color="purple">角色权限 + 指定角色</Tag>;
        }
        return <Tag color="green">由角色权限控制</Tag>;
      },
    },
    {
      title: '状态',
      dataIndex: 'enabled',
      width: 80,
      render: (enabled: boolean) =>
        enabled ? <Tag color="green">启用</Tag> : <Tag>停用</Tag>,
    },
    {
      title: '操作',
      key: 'actions',
      width: 140,
      render: (_, item) => (
        <Space size={4}>
          <Button
            type="text"
            icon={<ExportOutlined />}
            title="访问"
            href={withBase(`/iframe/${item.key}`)}
            target="_blank"
          />
          <Button
            type="text"
            icon={<EditOutlined />}
            title="编辑"
            onClick={() => openIframeModal(item)}
          />
          <Popconfirm
            title="删除 iframe 页面"
            description={`确定删除“${item.name}”吗？`}
            okText="删除"
            okType="danger"
            cancelText="取消"
            onConfirm={() => deleteIframe(item.key)}
          >
            <Button type="text" danger icon={<DeleteOutlined />} title="删除" />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const layoutContent = (
    <Space direction="vertical" size={24} style={{ width: '100%' }}>
      {oemLocked && (
        <Alert
          type="info"
          showIcon
          message="免费版不支持 OEM 贴牌"
          description="品牌标题（展开/折叠标题）、浏览器标签页名称、登录页主副标题、登录按钮文字、页脚版权与 Logo/背景图等品牌外观固定为系统默认；激活商业授权后可自由自定义。菜单名称、排序、可见性与公告仍可正常修改。"
          action={
            <Button type="link" size="small" onClick={() => navigate('/activate')}>
              去激活
            </Button>
          }
        />
      )}
      <section>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 16,
            }}
          >
            <div>
              <Title level={5} style={{ margin: 0 }}>
                左侧导航布局
              </Title>
              <Text type="secondary">拖动菜单行调整顺序，修改后统一保存。</Text>
            </div>
            <Space>
              <Button icon={<ReloadOutlined />} onClick={load}>
                重新加载
              </Button>
              <Button
                type="primary"
                icon={<SaveOutlined />}
                loading={saving}
                onClick={() => save()}
              >
                保存布局
              </Button>
            </Space>
          </div>

          <Row gutter={16}>
            <Col xs={24} md={8}>
              <Text type="secondary">展开标题</Text>
              <Input
                value={config.brandTitle}
                disabled={oemLocked}
                maxLength={40}
                onChange={(event) =>
                  setConfig((current) => ({
                    ...current,
                    brandTitle: event.target.value,
                  }))
                }
              />
            </Col>
            <Col xs={24} md={8}>
              <Text type="secondary">浏览器标签页名称</Text>
              <Input
                value={config.browserTitle}
                disabled={oemLocked}
                maxLength={100}
                placeholder="例如：XX 工作台"
                onChange={(event) =>
                  setConfig((current) => ({
                    ...current,
                    browserTitle: event.target.value,
                  }))
                }
              />
            </Col>
            <Col xs={24} md={4}>
              <Text type="secondary">折叠标题</Text>
              <Input
                value={config.collapsedTitle}
                disabled={oemLocked}
                maxLength={10}
                onChange={(event) =>
                  setConfig((current) => ({
                    ...current,
                    collapsedTitle: event.target.value,
                  }))
                }
              />
            </Col>
            <Col xs={12} md={4}>
              <Text type="secondary">展开宽度</Text>
              <InputNumber
                min={180}
                max={320}
                value={config.sidebarWidth}
                onChange={(value) =>
                  setConfig((current) => ({
                    ...current,
                    sidebarWidth: Number(value) || 220,
                  }))
                }
                style={{ width: '100%' }}
              />
            </Col>
            <Col xs={12} md={4}>
              <Text type="secondary">折叠宽度</Text>
              <InputNumber
                min={48}
                max={100}
                value={config.collapsedWidth}
                onChange={(value) =>
                  setConfig((current) => ({
                    ...current,
                    collapsedWidth: Number(value) || 80,
                  }))
                }
                style={{ width: '100%' }}
              />
            </Col>
            <Col xs={24} md={4}>
              <Text type="secondary">默认折叠</Text>
              <div style={{ height: 32, display: 'flex', alignItems: 'center' }}>
                <Switch
                  checked={config.defaultCollapsed}
                  onChange={(defaultCollapsed) =>
                    setConfig((current) => ({ ...current, defaultCollapsed }))
                  }
                />
              </div>
            </Col>
            <Col xs={24} md={8}>
              <Text type="secondary">页眉 Logo</Text>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 32 }}>
                <Upload
                  accept="image/png,image/jpeg,image/webp,image/svg+xml"
                  maxCount={1}
                  showUploadList={false}
                  disabled={oemLocked}
                  beforeUpload={(file) => {
                    void uploadBrandingImage('logoUrl', '页眉 Logo', file);
                    return Upload.LIST_IGNORE;
                  }}
                >
                  <Button icon={<UploadOutlined />}>上传 Logo</Button>
                </Upload>
                {config.logoUrl && (
                  <Button type="link" danger onClick={() => void save({ ...config, logoUrl: '' })}>
                    移除
                  </Button>
                )}
              </div>
              <div style={{ color: '#8c8c8c', fontSize: 12, marginTop: 4 }}>
                支持 PNG、JPG、WebP、SVG，页眉会自动保持图片比例。
              </div>
              <Text type="secondary" style={{ display: 'block', marginTop: 12 }}>深色模式 Logo</Text>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 32 }}>
                <Upload
                  accept="image/png,image/jpeg,image/webp,image/svg+xml"
                  maxCount={1}
                  showUploadList={false}
                  disabled={oemLocked}
                  beforeUpload={(file) => {
                    void uploadBrandingImage('logoDarkUrl', '深色 Logo', file);
                    return Upload.LIST_IGNORE;
                  }}
                >
                  <Button icon={<UploadOutlined />}>上传深色 Logo</Button>
                </Upload>
                {config.logoDarkUrl && (
                  <Button type="link" danger onClick={() => void save({ ...config, logoDarkUrl: '' })}>
                    移除
                  </Button>
                )}
              </div>
              <div style={{ color: '#8c8c8c', fontSize: 12, marginTop: 4 }}>
                深色模式下显示的 Logo，留空则使用上方默认 Logo。
              </div>
              <Text type="secondary" style={{ display: 'block', marginTop: 12 }}>登录页 Logo</Text>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 32 }}>
                <Upload
                  accept="image/png,image/jpeg,image/webp,image/svg+xml"
                  maxCount={1}
                  showUploadList={false}
                  disabled={oemLocked}
                  beforeUpload={(file) => {
                    void uploadBrandingImage('loginLogoUrl', '登录页 Logo', file);
                    return Upload.LIST_IGNORE;
                  }}
                >
                  <Button icon={<UploadOutlined />}>上传登录页 Logo</Button>
                </Upload>
                {config.loginLogoUrl && (
                  <Button type="link" danger onClick={() => void save({ ...config, loginLogoUrl: '' })}>
                    移除
                  </Button>
                )}
              </div>
              <div style={{ color: '#8c8c8c', fontSize: 12, marginTop: 4 }}>
                登录页品牌区（深色背景）展示的 Logo，留空默认使用系统白色反白版，与页眉 Logo 互不影响。
              </div>
            </Col>
            <Col xs={12} md={4}>
              <Text type="secondary">Logo 大小（px）</Text>
              <InputNumber
                min={20}
                max={80}
                disabled={oemLocked}
                value={config.logoSize}
                onChange={(value) =>
                  setConfig((current) => ({
                    ...current,
                    logoSize: Math.min(80, Math.max(20, Number(value) || 38)),
                  }))
                }
                style={{ width: '100%' }}
              />
              <div style={{ color: '#8c8c8c', fontSize: 12, marginTop: 4 }}>
                窄屏会自动缩小以适应页眉。
              </div>
            </Col>
            <Col xs={24} md={8}>
              <Text type="secondary">浏览器标签页图标</Text>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 32 }}>
                <Upload
                  accept="image/png,image/jpeg,image/webp,image/svg+xml,image/x-icon"
                  maxCount={1}
                  showUploadList={false}
                  disabled={oemLocked}
                  beforeUpload={(file) => {
                    void uploadBrandingImage('faviconUrl', '标签页图标', file, 512 * 1024);
                    return Upload.LIST_IGNORE;
                  }}
                >
                  <Button icon={<UploadOutlined />}>上传图标</Button>
                </Upload>
                {config.faviconUrl && (
                  <Button type="link" danger onClick={() => void save({ ...config, faviconUrl: '' })}>
                    移除
                  </Button>
                )}
              </div>
              <div style={{ color: '#8c8c8c', fontSize: 12, marginTop: 4 }}>
                支持 PNG、JPG、WebP、SVG、ICO，建议使用正方形图片。
              </div>
            </Col>
          </Row>

          <UploadTaskList
            tasks={uploads.tasksFor('branding')}
            onCancel={uploads.cancel}
            onRetry={uploads.retry}
            onKeepWaiting={uploads.keepWaiting}
            onDismiss={uploads.dismiss}
            compact
            style={{ marginTop: 12 }}
          />

          <div style={{ marginTop: 24, marginBottom: 8 }}>
            <Title level={5} style={{ margin: 0 }}>
              登录页设置
            </Title>
            <Text type="secondary">自定义登录页的显示内容，修改后保存生效。</Text>
          </div>
          <Row gutter={16}>
            <Col xs={24} md={8}>
              <Text type="secondary">登录页副标题</Text>
              <Input
                value={config.loginSubtitle}
                disabled={oemLocked}
                maxLength={100}
                placeholder="一站式项目管理与团队协作平台"
                onChange={(event) =>
                  setConfig((current) => ({
                    ...current,
                    loginSubtitle: event.target.value,
                  }))
                }
              />
            </Col>
            <Col xs={24} md={8}>
              <Text type="secondary">登录按钮文字</Text>
              <Input
                value={config.loginButtonText}
                disabled={oemLocked}
                maxLength={20}
                placeholder="登录"
                onChange={(event) =>
                  setConfig((current) => ({
                    ...current,
                    loginButtonText: event.target.value,
                  }))
                }
              />
            </Col>
            <Col xs={24} md={8}>
              <Text type="secondary">登录页演示提示</Text>
              <div style={{ height: 32, display: 'flex', alignItems: 'center' }}>
                <Switch
                  checked={config.loginShowDefaultHint ?? true}
                  onChange={(checked) =>
                    setConfig((current) => ({
                      ...current,
                      loginShowDefaultHint: checked,
                    }))
                  }
                />
                <Text type="secondary" style={{ marginLeft: 8, fontSize: 12 }}>
                  {config.loginShowDefaultHint ?? true ? '显示演示账号提示' : '隐藏演示账号提示'}
                </Text>
              </div>
              <Input
                value={config.loginDemoHint ?? ''}
                maxLength={200}
                style={{ marginTop: 8 }}
                placeholder="例如：用户名：demo　密码：xxxx（留空则不显示）"
                onChange={(event) =>
                  setConfig((current) => ({
                    ...current,
                    loginDemoHint: event.target.value,
                  }))
                }
              />
              <div style={{ color: '#8c8c8c', fontSize: 12, marginTop: 4 }}>
                显示在登录页表单上方的提示条，仅当前实例生效；留空则不展示。
              </div>
            </Col>
            <Col xs={24} md={12}>
              <Text type="secondary">登录页与激活页背景</Text>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 32 }}>
                <Upload
                  accept="image/png,image/jpeg,image/webp,video/mp4,video/webm,video/ogg"
                  maxCount={1}
                  showUploadList={false}
                  disabled={oemLocked}
                  beforeUpload={(file) => {
                    void uploadLoginBackground(file);
                    return Upload.LIST_IGNORE;
                  }}
                >
                  <Button icon={<UploadOutlined />}>上传图片或视频</Button>
                </Upload>
                {config.loginBackgroundUrl && (
                  <Button
                    type="link"
                    danger
                    onClick={() => void save({ ...config, loginBackgroundUrl: '' })}
                  >
                    移除
                  </Button>
                )}
              </div>
              <div style={{ color: '#8c8c8c', fontSize: 12, marginTop: 4 }}>
                图片支持 JPG、PNG、WebP；视频支持 MP4、WebM、OGG。当前单文件上限与附件设置同步，为 {attachmentMaxSizeMb}MB，建议使用 1920×1080。
              </div>
              <UploadTaskList
                tasks={uploads.tasksFor('branding-background')}
                onCancel={uploads.cancel}
                onRetry={uploads.retry}
                onKeepWaiting={uploads.keepWaiting}
                onDismiss={uploads.dismiss}
                compact
                style={{ marginTop: 8 }}
              />
            </Col>
          </Row>

          <div style={{ marginTop: 24, marginBottom: 8 }}>
            <Title level={5} style={{ margin: 0 }}>
              页脚版权
            </Title>
            <Text type="secondary">自定义系统页脚版权信息，留空则不显示。</Text>
          </div>
          <Row gutter={16}>
            <Col xs={24} md={16}>
              <Text type="secondary">版权文字</Text>
              <Input
                value={config.copyright}
                disabled={oemLocked}
                maxLength={200}
                placeholder="例如：© 2026 ServHub. All rights reserved."
                onChange={(event) =>
                  setConfig((current) => ({
                    ...current,
                    copyright: event.target.value,
                  }))
                }
              />
            </Col>
          </Row>

          <Table
            rowKey="key"
            columns={builtInColumns}
            dataSource={builtInRows}
            pagination={false}
            size="small"
            style={{ marginTop: 16 }}
            scroll={{ x: 760 }}
            onRow={(item) => ({
              onDragOver: (event) => event.preventDefault(),
              onDragEnter: () => {
                const sourceKey = builtInDragSourceRef.current;
                if (
                  sourceKey
                  && sourceKey !== item.key
                  && builtInDragTargetRef.current !== item.key
                ) {
                  builtInDragTargetRef.current = item.key;
                  moveBuiltInItem(sourceKey, item.key);
                }
              },
              onMouseEnter: () => {
                const sourceKey = builtInDragSourceRef.current;
                if (
                  sourceKey
                  && sourceKey !== item.key
                  && builtInDragTargetRef.current !== item.key
                ) {
                  builtInDragTargetRef.current = item.key;
                  moveBuiltInItem(sourceKey, item.key);
                }
              },
              style: {
                opacity: draggingBuiltInKey === item.key ? 0.55 : 1,
              },
            })}
          />
        </section>

        <section>
          <div style={{ marginBottom: 12 }}>
            <Title level={5} style={{ margin: 0 }}>页眉公告</Title>
            <Text type="secondary">发布后，启用的公告会在页眉中滚动显示。</Text>
          </div>
          <Space.Compact style={{ width: '100%', marginBottom: 12 }}>
            <Input
              value={announcementText}
              maxLength={300}
              placeholder="输入要通知全体员工的公告内容"
              onChange={(event) => setAnnouncementText(event.target.value)}
              onPressEnter={() => void addAnnouncement()}
            />
            <Button type="primary" icon={<PlusOutlined />} onClick={() => void addAnnouncement()}>
              发布公告
            </Button>
          </Space.Compact>
          {(config.announcements ?? []).length === 0 ? (
            <Text type="secondary">暂无公告</Text>
          ) : (
            <Space direction="vertical" style={{ width: '100%' }}>
              {(config.announcements ?? []).map((announcement) => (
                <div key={announcement.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 12px', border: '1px solid #f0f0f0', borderRadius: 6 }}>
                  <Switch
                    checked={announcement.enabled}
                    checkedChildren="显示"
                    unCheckedChildren="隐藏"
                    onChange={(enabled) => void updateAnnouncement(announcement.id, enabled)}
                  />
                  <Text style={{ flex: 1 }}>{announcement.text}</Text>
                  <Button type="text" danger icon={<DeleteOutlined />} aria-label="删除公告" onClick={() => void removeAnnouncement(announcement.id)} />
                </div>
              ))}
            </Space>
          )}
        </section>

        <section>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 12,
            }}
          >
            <div>
              <Title level={5} style={{ margin: 0, display: 'inline-flex', alignItems: 'center' }}>
                iframe 页面
                <HelpTip title="可直接访问、按角色开放，并支持拖动排序。普通模式直接 iframe 嵌入；目标网站拒绝 iframe 时可在页面设置中开启兼容模式，页面仍在当前系统内显示。" />
              </Title>
            </div>
            <Space size={8} wrap>
              <Button icon={<DownloadOutlined />} onClick={() => void downloadIframeTemplate()}>
                下载模板
              </Button>
              <Upload
                accept=".xlsx,.xls"
                showUploadList={false}
                customRequest={({ file, onSuccess, onError }) => {
                  void importIframeFile(file as File)
                    .then(() => onSuccess?.({}))
                    .catch((error) => onError?.(error as Error));
                }}
              >
                <Button icon={<UploadOutlined />} loading={iframeImporting}>
                  导入 Excel
                </Button>
              </Upload>
              <Button
                type="primary"
                icon={<PlusOutlined />}
                onClick={() => openIframeModal()}
              >
                新增 iframe
              </Button>
            </Space>
          </div>
          <Table
            rowKey="key"
            columns={iframeColumns}
            dataSource={[...config.iframePages].sort((left, right) => {
              const groupDiff = groupOptions.findIndex((item) => item.value === left.group)
                - groupOptions.findIndex((item) => item.value === right.group);
              return groupDiff || left.sortOrder - right.sortOrder;
            })}
            pagination={false}
            size="small"
            scroll={{ x: 900 }}
            onRow={(item) => ({
              onDragOver: (event) => event.preventDefault(),
              onDragEnter: () => {
                const sourceKey = iframeDragSourceRef.current;
                if (
                  sourceKey
                  && sourceKey !== item.key
                  && iframeDragTargetRef.current !== item.key
                ) {
                  iframeDragTargetRef.current = item.key;
                  moveIframeItem(sourceKey, item.key);
                }
              },
              onMouseEnter: () => {
                const sourceKey = iframeDragSourceRef.current;
                if (
                  sourceKey
                  && sourceKey !== item.key
                  && iframeDragTargetRef.current !== item.key
                ) {
                  iframeDragTargetRef.current = item.key;
                  moveIframeItem(sourceKey, item.key);
                }
              },
              style: {
                opacity: draggingIframeKey === item.key ? 0.55 : 1,
              },
            })}
          />
        </section>
      </Space>
  );

  return (
    <Spin spinning={loading}>
      <Tabs
        defaultActiveKey="layout"
        items={[
          {
            key: 'layout',
            label: '导航布局',
            children: layoutContent,
          },
          {
            key: 'groups',
            label: '分组管理',
            children: (
              <GroupManagementPanel
                config={config}
                onUpdate={save}
                saving={saving}
              />
            ),
          },
        ]}
      />

      <Modal
        title={editingIframeKey ? '编辑 iframe 页面' : '新增 iframe 页面'}
        open={iframeModalOpen}
        onCancel={() => setIframeModalOpen(false)}
        onOk={saveIframe}
        okText="保存"
        cancelText="取消"
        confirmLoading={saving}
        width={680}
        destroyOnHidden
        forceRender
      >
        <Form form={iframeForm} layout="vertical" autoComplete="off">
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item
                name="name"
                label="页面名称"
                rules={[{ required: true, message: '请输入页面名称' }]}
              >
                <Input placeholder="如：知识库" maxLength={50} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item
                name="key"
                label="页面标识"
                tooltip="用于页面路由，保存后不可修改"
                rules={[
                  { required: true, message: '请输入页面标识' },
                  {
                    pattern: /^[a-z][a-z0-9_-]{1,39}$/,
                    message: '以小写字母开头，仅使用小写字母、数字、下划线或短横线',
                  },
                ]}
              >
                <Input placeholder="knowledge_base" disabled={Boolean(editingIframeKey)} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item
            name="url"
            label="页面地址"
            rules={[
              { required: true, message: '请输入页面地址' },
              {
                validator: async (_, value: string) => {
                  try {
                    const url = new URL(value);
                    if (!['http:', 'https:'].includes(url.protocol)) throw new Error();
                  } catch {
                    throw new Error('请输入完整的 HTTP 或 HTTPS 地址');
                  }
                },
              },
            ]}
          >
            <Input placeholder="https://example.com/dashboard" />
          </Form.Item>
          <Row gutter={16}>
            <Col span={6}>
              <Form.Item name="icon" label="图标" rules={[{ required: true }]}>
                <ServhubSelect
                  options={ICON_OPTIONS.map((item) => ({
                    value: item.value,
                    label: (
                      <Space>
                        {item.icon}
                        {item.label}
                      </Space>
                    ),
                  }))}
                />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item name="group" label="导航位置" rules={[{ required: true }]}>
                <ServhubSelect options={groupOptions} />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item
                name="accessMode"
                label="额外访问限制"
                tooltip="保存后会自动加入角色权限；此处可在角色权限之外继续收紧访问范围"
                rules={[{ required: true }]}
              >
                <ServhubSelect
                  options={[
                    { value: 'all', label: '仅按角色权限' },
                    { value: 'admin', label: '仅管理员' },
                    { value: 'roles', label: '角色权限且指定角色' },
                  ]}
                />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item
                name="compatibilityMode"
                label="兼容嵌入"
                tooltip="系统会自动检测目标网站是否拒绝 iframe；开启后将始终使用短期隔离代理。"
                valuePropName="checked"
              >
                <Switch />
              </Form.Item>
            </Col>
          </Row>
          {accessMode === 'roles' && (
            <Form.Item
              name="allowedRoles"
              label="允许访问的角色"
              rules={[{ required: true, message: '请至少选择一个角色' }]}
            >
              <ServhubSelect
                mode="multiple"
                placeholder="选择角色"
                options={roleOptions}
                optionFilterProp="label"
              />
            </Form.Item>
          )}
          <Row gutter={16}>
            <Col span={8}>
              <Form.Item name="enabled" label="启用" valuePropName="checked">
                <Switch />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item
                name="allowFullscreen"
                label="允许全屏"
                valuePropName="checked"
              >
                <Switch />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item
                name="sandbox"
                label="沙箱隔离"
                tooltip="提高安全性，但部分第三方页面可能无法登录或打开弹窗"
                valuePropName="checked"
              >
                <Switch />
              </Form.Item>
            </Col>
          </Row>
        </Form>
      </Modal>

      <Modal
        open={Boolean(iframeImportResult)}
        title="iframe 页面导入结果"
        onCancel={() => setIframeImportResult(null)}
        footer={<Button onClick={() => setIframeImportResult(null)}>知道了</Button>}
        width={680}
      >
        {iframeImportResult && (
          <>
            <Space size={16} style={{ marginBottom: 12 }} wrap>
              <Text>共读取 <Text strong>{iframeImportResult.total}</Text> 行</Text>
              <Tag color="green">新增 {iframeImportResult.created}</Tag>
              <Tag color="blue">更新 {iframeImportResult.updated}</Tag>
              <Tag color={iframeImportResult.skipped ? 'red' : 'default'}>
                跳过 {iframeImportResult.skipped}
              </Tag>
            </Space>
            {iframeImportResult.skipped > 0 && (
              <Alert
                type="warning"
                showIcon
                style={{ marginBottom: 12 }}
                message="有行未导入"
                description="按下方原因修正 Excel 后可再次导入，已成功的行不会重复新增。"
              />
            )}
            <Table
              rowKey={(row) => `${row.row}-${row.key}`}
              size="small"
              pagination={false}
              scroll={{ y: 320 }}
              dataSource={iframeImportResult.rows}
              columns={[
                { title: '行', dataIndex: 'row', width: 60 },
                { title: '页面标识', dataIndex: 'key', width: 140 },
                { title: '页面名称', dataIndex: 'name', width: 160 },
                {
                  title: '结果',
                  dataIndex: 'action',
                  width: 90,
                  render: (action: string) =>
                    action === 'created' ? <Tag color="green">新增</Tag>
                      : action === 'updated' ? <Tag color="blue">更新</Tag>
                        : <Tag color="red">跳过</Tag>,
                },
                {
                  title: '说明',
                  dataIndex: 'message',
                  render: (value?: string) => value || '—',
                },
              ]}
            />
          </>
        )}
      </Modal>
    </Spin>
  );
}
