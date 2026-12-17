import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Collapse,
  Descriptions,
  Form,
  Input,
  Progress,
  Row,
  Col,
  Select,
  Space,
  Spin,
  Switch,
  Tag,
  Typography,
  message,
} from 'antd';
import { FolderOpenOutlined, ReloadOutlined, SaveOutlined } from '@ant-design/icons';
import {
  storageApi,
  type StorageInfo,
  type StorageMigrationState,
} from '../../api';

const { Text, Paragraph } = Typography;

function formatBytes(value?: number | null): string {
  if (value === undefined || value === null) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let size = Number(value);
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${size.toFixed(size >= 10 || unit === 0 ? 0 : 1)} ${units[unit]}`;
}

const SOURCE_LABEL: Record<string, { label: string; color: string }> = {
  platform: { label: '界面设置', color: 'blue' },
  env: { label: '环境变量', color: 'purple' },
  default: { label: '默认值', color: 'default' },
};

/** 文件存储设置：实例级，只有平台管理员可见 */
export default function StorageSettingsPanel() {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [validating, setValidating] = useState(false);
  const [info, setInfo] = useState<StorageInfo | null>(null);
  const [migration, setMigration] = useState<StorageMigrationState | null>(null);
  const [migrateFiles, setMigrateFiles] = useState(true);
  // 只有「当前输入路径」通过校验才允许保存，避免误填容器可写层
  const [validated, setValidated] = useState<{ path: string; ok: boolean; message: string } | null>(null);
  const [form] = Form.useForm<{ path: string }>();
  const watchedPath = Form.useWatch('path', form) || '';
  const pollTimer = useRef<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [data, migrationState] = await Promise.all([
        storageApi.info(),
        storageApi.migration().catch(() => null),
      ]);
      setInfo(data);
      setMigration(migrationState);
      form.setFieldsValue({ path: data.root });
      setValidated({ path: data.root, ok: true, message: '当前目录' });
    } catch {
      // 拦截器已提示
    } finally {
      setLoading(false);
    }
  }, [form]);

  useEffect(() => {
    void load();
  }, [load]);

  // 迁移进行中轮询进度
  useEffect(() => {
    if (migration?.status !== 'running') return undefined;
    pollTimer.current = window.setTimeout(async () => {
      try {
        const state = await storageApi.migration();
        setMigration(state);
        if (state.status !== 'running') {
          const fresh = await storageApi.info();
          setInfo(fresh);
          form.setFieldsValue({ path: fresh.root });
          if (state.status === 'done') {
            message.success(`迁移完成：复制 ${state.copiedFiles} 个文件，跳过 ${state.skippedFiles} 个`);
          } else if (state.status === 'failed') {
            message.error(`迁移失败：${state.error || '未知错误'}`);
          }
        }
      } catch {
        // 忽略一次轮询失败
      }
    }, 2000);
    return () => {
      if (pollTimer.current) window.clearTimeout(pollTimer.current);
    };
  }, [migration, form]);

  const handleValidate = async () => {
    const target = form.getFieldValue('path');
    if (!target) return message.warning('请先填写目录');
    setValidating(true);
    try {
      const result = await storageApi.validate(target);
      setValidated({ path: target, ok: true, message: result.message });
      message.success(result.message || `目录可用：${target}`);
    } catch (error) {
      const reason = error instanceof Error ? error.message : '目录不可用';
      setValidated({ path: target, ok: false, message: reason });
      message.error(reason);
    } finally {
      setValidating(false);
    }
  };

  const handleSave = async () => {
    const target = (form.getFieldValue('path') || '').trim();
    if (!target) return message.warning('请先填写目录');
    if (info && target === info.root) return message.info('目录未变化');
    if (!validated || validated.path !== target || !validated.ok) {
      return message.warning('请先点击「校验目录」，通过后才能保存');
    }
    setSaving(true);
    try {
      const result = await storageApi.set(target, migrateFiles);
      setInfo(result.info);
      if (result.migration) {
        setMigration(result.migration);
        message.info('已开始迁移历史文件，可在下方查看进度');
      } else {
        message.success('存储目录已更新，新文件将写入新目录');
      }
    } catch {
      // 拦截器已提示
    } finally {
      setSaving(false);
    }
  };

  const diskPercent =
    info?.totalBytes && info.freeBytes !== null
      ? Math.min(100, Math.round(((info.totalBytes - info.freeBytes) / info.totalBytes) * 100))
      : 0;
  const source = info ? SOURCE_LABEL[info.source] ?? SOURCE_LABEL.default : SOURCE_LABEL.default;

  return (
    <div style={{ maxWidth: 860 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 16,
          gap: 12,
          flexWrap: 'wrap',
        }}
      >
        <div>
          <Typography.Title level={5} style={{ margin: 0 }}>
            文件存储
          </Typography.Title>
          <Text type="secondary">
            附件、导出与临时文件的存放目录；数据库目录由容器卷决定，不在此处调整
          </Text>
        </div>
        <Button icon={<ReloadOutlined />} onClick={load} loading={loading}>
          刷新
        </Button>
      </div>

      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="在下面的位置里选一个就行，不用填路径"
        description="列表里都是可以长期保存文件的磁盘。选中后点保存即可生效。看不到你的数据盘时，请让运维把数据盘挂载到服务器的 /mnt（只需一次），刷新本页就会自动出现。"
      />

      <Card size="small" title="当前存储" style={{ marginBottom: 16 }} loading={loading && !info}>
        <Descriptions bordered column={1} size="small">
          <Descriptions.Item label="目录">
            <Space size={8} wrap>
              <FolderOpenOutlined style={{ color: '#0085d0' }} />
              <Text code copyable>{info?.root ?? '—'}</Text>
              <Tag color={source.color}>{source.label}</Tag>
              {info && !info.exists && <Tag color="red">目录不存在</Tag>}
              {info && info.exists && !info.writable && <Tag color="red">不可写</Tag>}
              {info && (
                <Tag color={info.persists ? 'green' : 'red'}>
                  {info.persists ? '持久化存储' : '容器可写层（重启丢失）'}
                </Tag>
              )}
            </Space>
          </Descriptions.Item>
          <Descriptions.Item label="磁盘占用">
            {info?.totalBytes ? (
              <Space style={{ width: '100%' }} direction="vertical" size={2}>
                <Progress
                  percent={diskPercent}
                  size="small"
                  status={diskPercent >= 90 ? 'exception' : 'normal'}
                  format={() =>
                    `${formatBytes((info.totalBytes ?? 0) - (info.freeBytes ?? 0))} / ${formatBytes(info.totalBytes)}`
                  }
                />
                <Text type="secondary" style={{ fontSize: 12 }}>
                  剩余 {formatBytes(info.freeBytes)}
                </Text>
              </Space>
            ) : (
              <Text type="secondary">无法读取磁盘信息</Text>
            )}
          </Descriptions.Item>
          {info?.mount && (
            <Descriptions.Item label="挂载点">
              <Space size={8} wrap>
                <Text code>{info.mount.path}</Text>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {info.mount.fs}
                  {info.mount.source ? ` · ${info.mount.source}` : ''}
                </Text>
              </Space>
            </Descriptions.Item>
          )}
          {info && !info.persists && (
            <Descriptions.Item label="风险">
              <Text type="danger">{info.persistReason}</Text>
            </Descriptions.Item>
          )}
          <Descriptions.Item label="文件占用">
            <Space size={12} wrap>
              <Text>{formatBytes(info?.usedBytes)}</Text>
              <Text type="secondary" style={{ fontSize: 12 }}>
                {info?.fileCount ?? 0} 个文件
                {info?.truncated ? '（超过 5 万个，统计已截断）' : ''}
              </Text>
            </Space>
          </Descriptions.Item>
          {info?.envRoot && info.source === 'platform' && (
            <Descriptions.Item label="环境变量值">
              <Text code>{info.envRoot}</Text>
              <Text type="secondary" style={{ marginLeft: 8, fontSize: 12 }}>
                界面配置优先于此值
              </Text>
            </Descriptions.Item>
          )}
        </Descriptions>
      </Card>

      <Card size="small" title="修改目录">
        <Form
          form={form}
          layout="vertical"
          onValuesChange={() => setValidated(null)}
        >
          <div style={{ marginBottom: 8, fontWeight: 500 }}>选择存储位置</div>
          <Row gutter={[12, 12]} style={{ marginBottom: 8 }}>
            {(info?.suggestions ?? []).filter((s) => s.persists).map((item) => {
              const active = watchedPath === item.path;
              const isCurrent = item.current;
              return (
                <Col xs={24} md={12} key={item.path}>
                  <Card
                    size="small"
                    hoverable
                    onClick={() => {
                      form.setFieldsValue({ path: item.path });
                      setValidated(null);
                      void handleValidate();
                    }}
                    style={{
                      cursor: 'pointer',
                      borderColor: active ? '#0085d0' : undefined,
                      boxShadow: active ? '0 0 0 2px rgba(22, 119, 255,0.12)' : undefined,
                    }}
                  >
                    <Space direction="vertical" size={2} style={{ width: '100%' }}>
                      <Space size={8} wrap>
                        <Text strong>{item.label}</Text>
                        {isCurrent && <Tag color="blue">当前使用</Tag>}
                        {active && !isCurrent && <Tag color="processing">已选中</Tag>}
                      </Space>
                      <Text type="secondary" style={{ fontSize: 12 }}>{item.hint}</Text>
                      <Text style={{ fontSize: 13 }}>
                        剩余 {formatBytes(item.freeBytes)} / 共 {formatBytes(item.totalBytes)}
                      </Text>
                    </Space>
                  </Card>
                </Col>
              );
            })}
          </Row>
          {!info?.suggestions?.length && (
            <Alert
              type="warning"
              showIcon
              style={{ marginBottom: 12 }}
              message="暂未发现可用的数据盘"
              description="当前只能使用系统默认存储。若服务器有独立数据盘，请让运维挂载到 /mnt 后刷新本页。"
            />
          )}
          <Collapse
            ghost
            style={{ marginBottom: 8 }}
            items={[
              {
                key: 'advanced',
                label: '高级：手动输入路径（运维使用）',
                children: (
                  <Form.Item
                    name="path"
                    label="文件根目录"
                    extra="必须是已挂载的绝对路径；保存前会自动校验是否可持久保存"
                    rules={[{ required: true, message: '请填写目录' }]}
                  >
                    <Input
                      placeholder="/data/uploads"
                      onBlur={() => {
                        const value = (form.getFieldValue('path') || '').trim();
                        if (value && value !== info?.root) void handleValidate();
                      }}
                    />
                  </Form.Item>
                ),
              },
            ]}
          />
          <Form.Item label="切换时迁移已有文件">
            <Space size={12}>
              <Switch checked={migrateFiles} onChange={setMigrateFiles} />
              <Text type="secondary" style={{ fontSize: 12 }}>
                复制旧目录内容到新目录（不删除旧文件），完成后才切换；文件多时在后台执行
              </Text>
            </Space>
          </Form.Item>
          {validated && !validated.ok && (
            <Alert
              type="error"
              showIcon
              style={{ marginBottom: 14 }}
              message="该目录不可用于存放业务文件"
              description={validated.message}
            />
          )}
          {validated?.ok && validated.path !== info?.root && (
            <Alert
              type="success"
              showIcon
              style={{ marginBottom: 14 }}
              message={validated.message}
              description="校验通过，保存后新文件将写入该目录"
            />
          )}
          <Space>
            <Button onClick={handleValidate} loading={validating}>
              校验目录
            </Button>
            <Button
              type="primary"
              icon={<SaveOutlined />}
              onClick={handleSave}
              loading={saving}
              disabled={
                !validated ||
                !validated.ok ||
                validated.path !== watchedPath
              }
            >
              保存
            </Button>
          </Space>
        </Form>

        {migration && migration.status !== 'idle' && (
          <div style={{ marginTop: 18 }}>
            <Alert
              type={
                migration.status === 'running'
                  ? 'info'
                  : migration.status === 'done'
                    ? 'success'
                    : 'error'
              }
              showIcon
              message={
                migration.status === 'running'
                  ? '正在迁移历史文件…'
                  : migration.status === 'done'
                    ? '迁移完成'
                    : '迁移失败'
              }
              description={
                <Space direction="vertical" size={2} style={{ fontSize: 12 }}>
                  <Text>
                    {migration.from || '—'} → {migration.to || '—'}
                  </Text>
                  <Text>
                    已复制 {migration.copiedFiles} 个（{formatBytes(migration.copiedBytes)}），
                    跳过 {migration.skippedFiles} 个
                  </Text>
                  {migration.error && <Text type="danger">{migration.error}</Text>}
                </Space>
              }
            />
          </div>
        )}
      </Card>

      <Card size="small" title="数据库目录（只读说明）" style={{ marginTop: 16 }}>
        <Paragraph type="secondary" style={{ fontSize: 13, margin: 0 }}>
          PostgreSQL 的数据目录由 compose 的 <Text code>db_data</Text> 卷决定，无法在界面切换。
          需要把数据库放到独立数据盘时，在服务器上停服 → 修改 compose 卷映射为宿主目录
          （例如 <Text code>/mnt/data/pgdata:/var/lib/postgresql/data</Text>）→ 迁移数据目录 →
          重新启动。该操作涉及停机与数据搬迁，建议在维护窗口进行。
        </Paragraph>
      </Card>

      {loading && !info && (
        <div style={{ textAlign: 'center', padding: 24 }}>
          <Spin />
        </div>
      )}
    </div>
  );
}
