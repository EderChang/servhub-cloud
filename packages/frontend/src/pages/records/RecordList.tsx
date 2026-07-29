import { useCallback, useEffect, useRef, useState, type Key } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Input,
  Modal,
  Popconfirm,
  Space,
  Spin,
  Table,
  Tooltip,
  Typography,
  message,
} from 'antd';
import type { TableColumnsType, TableProps } from 'antd';
import {
  CopyOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import {
  entitiesApi,
  recordsApi,
  type DynamicRecord,
  type EntityDef,
  type FieldDef,
  type ListColumn,
} from '../../api';
import { FieldValue } from '../../components/DynamicField';
import { formatDateTime, fromNow } from '../../utils';

const { Title } = Typography;

function readData(record: DynamicRecord): Record<string, unknown> {
  return record.data ?? {};
}

const SORTABLE_SYSTEM_FIELDS = new Set(['name', 'createdAt', 'updatedAt']);

function readListColumns(entity: EntityDef | null): ListColumn[] {
  const layout = entity?.layouts
    ?.filter((item) => item.type === 'list')
    .sort((left, right) => Number(right.isDefault) - Number(left.isDefault))[0];
  const panels = layout?.panels as unknown;
  if (
    panels &&
    !Array.isArray(panels) &&
    typeof panels === 'object' &&
    Array.isArray((panels as { columns?: unknown }).columns)
  ) {
    const configured = (panels as { columns: ListColumn[] }).columns;
    if (configured.length > 0) return configured;
  }

  return [
    { field: 'name', label: '名称', width: 240, isSortable: true, isLink: true },
    ...(entity?.fields ?? [])
      .filter((field) => field.name !== 'name')
      .slice(0, 5)
      .map((field) => ({
        field: field.name,
        label: field.label,
        width: 140,
      })),
    { field: 'createdAt', label: '创建时间', width: 160, isSortable: true },
    { field: 'updatedAt', label: '更新时间', width: 160, isSortable: true },
  ];
}

export default function RecordList() {
  const { entityName } = useParams<{ entityName: string }>();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [entity, setEntity] = useState<EntityDef | null>(null);
  const [items, setItems] = useState<DynamicRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [orderBy, setOrderBy] = useState<string>('createdAt');
  const [orderDir, setOrderDir] = useState<'asc' | 'desc'>('desc');
  const [selectedRowKeys, setSelectedRowKeys] = useState<Key[]>([]);
  const [batchDeleting, setBatchDeleting] = useState(false);
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importPreview, setImportPreview] = useState<{
    totalRows: number;
    previewRows: Array<Record<string, unknown>>;
    errors: Array<{ row: number; field?: string; message: string }>;
    canImport: boolean;
  } | null>(null);
  const [importing, setImporting] = useState(false);
  const importInputRef = useRef<HTMLInputElement>(null);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportFields, setExportFields] = useState<string[]>([]);

  const loadEntity = useCallback(async () => {
    if (!entityName) return;
    try {
      const ent = await entitiesApi.getByName(entityName);
      setEntity(ent);
    } catch (e) {
      const err = e as { message?: string };
      setError(err?.message ?? '加载实体信息失败');
    }
  }, [entityName]);

  const load = useCallback(async () => {
    if (!entityName) return;
    setLoading(true);
    setError(null);
    try {
      const res = await recordsApi.list(entityName, {
        page,
        pageSize,
        search: search.trim() || undefined,
        orderBy,
        orderDir,
      });
      setItems(res.items);
      setTotal(res.pagination.total);
    } catch (e) {
      const err = e as { message?: string };
      setError(err?.message ?? '加载列表失败');
    } finally {
      setLoading(false);
    }
  }, [entityName, page, pageSize, search, orderBy, orderDir]);

  useEffect(() => {
    loadEntity();
  }, [loadEntity]);

  useEffect(() => {
    if (entity) {
      load();
    }
  }, [load, entity]);

  const handleSearch = (value: string) => {
    setSearch(value);
    setPage(1);
  };

  const handleTableChange: TableProps<DynamicRecord>['onChange'] = (
    pagination,
    _filters,
    sorter,
  ) => {
    if (pagination.current) setPage(pagination.current);
    if (pagination.pageSize) setPageSize(pagination.pageSize);
    const s = Array.isArray(sorter) ? sorter[0] : sorter;
    if (s?.field && s?.order) {
      setOrderBy(String(s.field));
      setOrderDir(s.order === 'ascend' ? 'asc' : 'desc');
    } else {
      setOrderBy('createdAt');
      setOrderDir('desc');
    }
  };

  const handleDuplicate = async (record: DynamicRecord) => {
    if (!entityName) return;
    setDuplicatingId(record.id);
    try {
      const dup = await recordsApi.duplicate(entityName, record.id);
      message.success('记录已复制');
      navigate(`/record/${entityName}/${dup.id}`);
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '复制失败');
    } finally {
      setDuplicatingId(null);
    }
  };

  const handleDelete = async (record: DynamicRecord) => {
    if (!entityName) return;
    try {
      await recordsApi.remove(entityName, record.id);
      message.success('记录已删除');
      setSelectedRowKeys((keys) => keys.filter((k) => k !== record.id));
      load();
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '删除失败');
    }
  };

  const handleBatchDelete = () => {
    if (!entityName) return;
    if (selectedRowKeys.length === 0) {
      message.warning('请先选择要删除的记录');
      return;
    }
    const count = selectedRowKeys.length;
    Modal.confirm({
      title: '批量删除',
      content: `确定要删除选中的 ${count} 条记录吗？此操作不可恢复。`,
      okText: '删除',
      okType: 'danger',
      cancelText: '取消',
      onOk: async () => {
        setBatchDeleting(true);
        try {
          const ids = selectedRowKeys.map((k) => String(k));
          await recordsApi.batchDelete(entityName, ids);
          message.success(`已删除 ${ids.length} 条记录`);
          setSelectedRowKeys([]);
          setPage(1);
          load();
        } catch (e) {
          const err = e as { message?: string };
          message.error(err?.message ?? '批量删除失败');
        } finally {
          setBatchDeleting(false);
        }
      },
    });
  };

  const handleExport = async () => {
    if (!entityName) return;
    setExportModalOpen(true);
  };

  const handleConfirmExport = async () => {
    if (!entityName) return;
    try {
      const fieldsParam = exportFields.length > 0 ? exportFields.join(',') : undefined;
      const blob = await recordsApi.export(entityName, {
        search: search.trim() || undefined,
        orderBy,
        orderDir,
        fields: fieldsParam,
      });
      const url = window.URL.createObjectURL(blob as unknown as Blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${entityLabel}_导出.xlsx`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
      message.success('数据已导出');
      setExportModalOpen(false);
    } catch {
      message.error('导出失败');
    }
  };

  const handleImportFile = async (file: File) => {
    if (!/\.xlsx$/i.test(file.name)) {
      message.warning('请上传 .xlsx 格式的 Excel 文件');
      return;
    }
    setImportFile(file);
    try {
      const preview = await recordsApi.importPreview(entityName!, file);
      setImportPreview(preview);
    } catch {
      setImportFile(null);
    }
  };

  const handleConfirmImport = async () => {
    if (!entityName || !importFile || !importPreview?.canImport) return;
    setImporting(true);
    try {
      const result = await recordsApi.import(entityName, importFile);
      message.success(result.message);
      setImportFile(null);
      setImportPreview(null);
      if (importInputRef.current) importInputRef.current.value = '';
      setPage(1);
      load();
    } catch {
      // 统一请求拦截器已展示服务端校验错误
    } finally {
      setImporting(false);
    }
  };

  const fieldMap = new Map<string, FieldDef>(
    (entity?.fields ?? []).map((field) => [field.name, field]),
  );
  const configuredColumns = readListColumns(entity);
  const dataColumns: TableColumnsType<DynamicRecord> = configuredColumns.map(
    (column) => {
      const canSort =
        !!column.isSortable && SORTABLE_SYSTEM_FIELDS.has(column.field);
      const baseColumn = {
        title: column.label || column.field,
        key: column.field,
        width: column.width,
        ellipsis: true,
        sorter: canSort,
        sortOrder:
          canSort && orderBy === column.field
            ? orderDir === 'asc'
              ? ('ascend' as const)
              : ('descend' as const)
            : undefined,
      };

      if (column.field === 'name') {
        return {
          ...baseColumn,
          dataIndex: 'name',
          render: (value: string, record: DynamicRecord) =>
            column.isLink ? (
              <Link to={`/record/${entityName}/${record.id}`}>
                {value || '(未命名)'}
              </Link>
            ) : (
              value || '(未命名)'
            ),
        };
      }

      if (column.field === 'assignedTeam') {
        return {
          ...baseColumn,
          render: (_value: unknown, record: DynamicRecord) =>
            record.assignedTeam?.name ?? (
              <Typography.Text type="secondary">未分配</Typography.Text>
            ),
        };
      }

      if (column.field === 'assignedTo') {
        return {
          ...baseColumn,
          render: (_value: unknown, record: DynamicRecord) => {
            const user = record.assignedTo;
            if (!user) {
              return <Typography.Text type="secondary">未指派</Typography.Text>;
            }
            return (
              [user.lastName, user.firstName].filter(Boolean).join('') ||
              user.username
            );
          },
        };
      }

      if (column.field === 'createdAt' || column.field === 'updatedAt') {
        return {
          ...baseColumn,
          dataIndex: column.field,
          render: (value: string) => (
            <Tooltip title={formatDateTime(value)}>{fromNow(value)}</Tooltip>
          ),
        };
      }

      const field = fieldMap.get(column.field);
      return {
        ...baseColumn,
        render: (_value: unknown, record: DynamicRecord) => {
          const value = readData(record)[column.field];
          const content = field ? (
            <FieldValue field={field} value={value} />
          ) : (
            <span>{value == null ? '-' : String(value)}</span>
          );
          return column.isLink ? (
            <Link to={`/record/${entityName}/${record.id}`}>{content}</Link>
          ) : (
            content
          );
        },
      };
    },
  );

  const columns: TableColumnsType<DynamicRecord> = [
    ...dataColumns,
    {
      title: '操作',
      key: 'actions',
      width: 140,
      fixed: 'right',
      render: (_, record) => (
        <Space size={2}>
          <Tooltip title="编辑">
            <Button
              type="text"
              size="small"
              icon={<EditOutlined />}
              onClick={() => navigate(`/record/${entityName}/${record.id}/edit`)}
            />
          </Tooltip>
          <Tooltip title="复制">
            <Button
              type="text"
              size="small"
              icon={<CopyOutlined />}
              loading={duplicatingId === record.id}
              onClick={() => handleDuplicate(record)}
            />
          </Tooltip>
          <Popconfirm
            title="删除记录"
            description="确定要删除此记录吗？此操作不可恢复。"
            okText="删除"
            okType="danger"
            cancelText="取消"
            onConfirm={() => handleDelete(record)}
          >
            <Tooltip title="删除">
              <Button type="text" size="small" danger icon={<DeleteOutlined />} />
            </Tooltip>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const hasSelection = selectedRowKeys.length > 0;
  const entityLabel = entity?.labelPlural || entity?.label || entityName || '记录';

  return (
    <div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 16,
        }}
      >
        <Title level={4} style={{ margin: 0 }}>
          {entityLabel}
        </Title>
      </div>

      <Card size="small" style={{ marginBottom: 16 }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 12,
            alignItems: 'center',
          }}
        >
          <Input.Search
            value={searchInput}
            onChange={(e) => {
              setSearchInput(e.target.value);
              if (e.target.value === '' && search !== '') {
                setSearch('');
                setPage(1);
              }
            }}
            onSearch={handleSearch}
            placeholder="搜索..."
            allowClear
            style={{ width: 260 }}
            prefix={<SearchOutlined style={{ color: '#999' }} />}
          />
          <Button icon={<ReloadOutlined />} onClick={load} loading={loading}>
            刷新
          </Button>
          <Button icon={<DownloadOutlined />} onClick={handleExport}>
            导出
          </Button>
          <Button
            icon={<UploadOutlined />}
            onClick={() => importInputRef.current?.click()}
          >
            导入
          </Button>
          <input
            ref={importInputRef}
            type="file"
            accept=".xlsx"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void handleImportFile(file);
            }}
          />
          <div style={{ flex: 1 }} />
          {hasSelection && (
            <Button
              danger
              icon={<DeleteOutlined />}
              onClick={handleBatchDelete}
              loading={batchDeleting}
            >
              批量删除 ({selectedRowKeys.length})
            </Button>
          )}
          <Link to={`/record/${entityName}/new`}>
            <Button type="primary" icon={<PlusOutlined />}>
              新建
            </Button>
          </Link>
        </div>
      </Card>

      {error ? (
        <Alert
          type="error"
          message="加载失败"
          description={error}
          showIcon
          action={
            <Button size="small" onClick={load} icon={<ReloadOutlined />}>
              重试
            </Button>
          }
        />
      ) : (
        <Card size="small">
          <Spin spinning={loading}>
            <Table<DynamicRecord>
              rowKey="id"
              columns={columns}
              dataSource={items}
              onChange={handleTableChange}
              rowSelection={{
                selectedRowKeys,
                onChange: (keys) => setSelectedRowKeys(keys),
              }}
              pagination={{
                current: page,
                pageSize,
                total,
                showSizeChanger: true,
                showTotal: (t) => `共 ${t} 条`,
              }}
              scroll={{ x: 1000 }}
              size="middle"
            />
          </Spin>
        </Card>
      )}
      <Modal
        open={exportModalOpen}
        title="导出字段选择"
        onCancel={() => setExportModalOpen(false)}
        onOk={handleConfirmExport}
        okText="导出"
        width={520}
      >
        <Space direction="vertical" style={{ width: '100%' }}>
          <div style={{ display: 'flex', gap: 12, marginBottom: 8 }}>
            <Button
              size="small"
              onClick={() =>
                setExportFields([
                  'name',
                  ...(entity?.fields ?? []).map((f) => f.name),
                  'createdAt',
                  'updatedAt',
                ])
              }
            >
              全选
            </Button>
            <Button size="small" onClick={() => setExportFields([])}>
              取消全选
            </Button>
          </div>
          <Checkbox.Group
            value={exportFields}
            onChange={(vals) => setExportFields(vals as string[])}
            style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
          >
            <Checkbox value="name">名称</Checkbox>
            {(entity?.fields ?? []).map((field) => (
              <Checkbox key={field.name} value={field.name}>
                {field.label}
              </Checkbox>
            ))}
            <Checkbox value="createdAt">创建时间</Checkbox>
            <Checkbox value="updatedAt">更新时间</Checkbox>
          </Checkbox.Group>
        </Space>
      </Modal>

      <Modal
        open={!!importPreview}
        title={`导入预览${importFile ? ` - ${importFile.name}` : ''}`}
        onCancel={() => {
          if (!importing) {
            setImportFile(null);
            setImportPreview(null);
            if (importInputRef.current) importInputRef.current.value = '';
          }
        }}
        okText="确认导入"
        cancelText="取消"
        confirmLoading={importing}
        okButtonProps={{ disabled: !importPreview?.canImport }}
        onOk={handleConfirmImport}
        width={720}
      >
        {importPreview && (
          <Space direction="vertical" style={{ width: '100%' }}>
            <Typography.Text>
              共读取 {importPreview.totalRows} 行，预览前 {Math.min(20, importPreview.totalRows)} 行。
            </Typography.Text>
            {importPreview.errors.length > 0 ? (
              <Alert
                type="error"
                showIcon
                message={`发现 ${importPreview.errors.length} 个校验错误，修正后重新选择文件`}
                description={importPreview.errors
                  .slice(0, 8)
                  .map((error) => `第 ${error.row} 行${error.field ? `（${error.field}）` : ''}：${error.message}`)
                  .join('\n')}
              />
            ) : (
              <Alert type="success" showIcon message="校验通过，可以导入" />
            )}
            <Table
              size="small"
              pagination={{ pageSize: 5 }}
              scroll={{ x: 620 }}
              rowKey={(_, index) => String(index)}
              columns={Object.keys(importPreview.previewRows[0] ?? {}).map((key) => ({
                title: key,
                dataIndex: key,
                ellipsis: true,
              }))}
              dataSource={importPreview.previewRows}
            />
          </Space>
        )}
      </Modal>
    </div>
  );
}
