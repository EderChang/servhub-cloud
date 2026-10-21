import { useCallback, useEffect, useRef, useState, type Key } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Alert,
  Button,
  Card,
  Checkbox,
  DatePicker,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Radio,
  Space,
  Spin,
  Switch,
  Table,
  Tooltip,
  Typography,
  message, } from 'antd';
import type { TableColumnsType, TableProps } from 'antd';
import dayjs from 'dayjs';
import {
  CopyOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  FilterOutlined,
  MinusCircleOutlined,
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
import { useAuthStore } from '../../stores/auth';
import { formatDateTime, fromNow } from '../../utils';
import ServhubSelect from '../../components/ServhubSelect';

const { Title } = Typography;

function readData(record: DynamicRecord): Record<string, unknown> {
  return record.data ?? {};
}

const SORTABLE_SYSTEM_FIELDS = new Set(['name', 'createdAt', 'updatedAt']);

type EntityFilter = {
  field: string;
  operator: string;
  value?: unknown;
};

type FilterDraft = EntityFilter & { key: number };
type FilterField = {
  name: string;
  label: string;
  type: string;
  options?: FieldDef['options'];
};

const SYSTEM_FILTER_FIELDS: FilterField[] = [
  { name: 'name', label: '名称', type: 'varchar' },
  { name: 'id', label: '记录 ID', type: 'varchar' },
  { name: 'assignedTeamId', label: '负责团队 ID', type: 'varchar' },
  { name: 'assignedToId', label: '指派人员 ID', type: 'varchar' },
  { name: 'createdAt', label: '创建日期', type: 'date' },
  { name: 'updatedAt', label: '更新日期', type: 'date' },
];

const FILTER_OPERATOR_OPTIONS = [
  { value: 'equals', label: '等于' },
  { value: 'notEqual', label: '不等于' },
  { value: 'contains', label: '包含' },
  { value: 'notContains', label: '不包含' },
  { value: 'startsWith', label: '开始于' },
  { value: 'endsWith', label: '结束于' },
  { value: 'greaterThan', label: '大于' },
  { value: 'lessThan', label: '小于' },
  { value: 'greaterThanOrEqual', label: '大于等于' },
  { value: 'lessThanOrEqual', label: '小于等于' },
  { value: 'isEmpty', label: '为空' },
  { value: 'isNotEmpty', label: '不为空' },
  { value: 'in', label: '属于任一' },
  { value: 'notIn', label: '不属于' },
  { value: 'between', label: '介于' },
];

const NO_VALUE_OPERATORS = new Set(['isEmpty', 'isNotEmpty']);

function defaultFilterOperator(type: string): string {
  if (type === 'date' || type === 'datetime') return 'between';
  if (type === 'enum' || type === 'multiEnum') return 'in';
  if (['int', 'integer', 'number', 'float', 'currency', 'bool', 'boolean'].includes(type)) {
    return 'equals';
  }
  return 'contains';
}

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
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const canCreate = !!entityName && hasPermission(entityName, 'create');
  const canUpdate = !!entityName && hasPermission(entityName, 'update');
  const canDelete = !!entityName && hasPermission(entityName, 'delete');
  const canExport = !!entityName && hasPermission(entityName, 'export');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [entity, setEntity] = useState<EntityDef | null>(null);
  const [items, setItems] = useState<DynamicRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<EntityFilter[]>([]);
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterDrafts, setFilterDrafts] = useState<FilterDraft[]>([]);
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
  const listRequestIdRef = useRef(0);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportFields, setExportFields] = useState<string[]>([]);
  const [exportScope, setExportScope] = useState<'all' | 'selected'>('all');
  const [batchUpdateOpen, setBatchUpdateOpen] = useState(false);
  const [batchUpdateField, setBatchUpdateField] = useState('');
  const [batchUpdateValue, setBatchUpdateValue] = useState('');
  const [batchUpdating, setBatchUpdating] = useState(false);
  const [batchUpdateForm] = Form.useForm();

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
    const requestId = ++listRequestIdRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await recordsApi.list(entityName, {
        page,
        pageSize,
        search: search.trim() || undefined,
        filters: filters.length > 0 ? filters : undefined,
        orderBy,
        orderDir,
      });
      if (requestId !== listRequestIdRef.current) return;
      setItems(res.items);
      setTotal(res.pagination.total);
    } catch (e) {
      if (requestId !== listRequestIdRef.current) return;
      const err = e as { message?: string };
      setError(err?.message ?? '加载列表失败');
    } finally {
      if (requestId === listRequestIdRef.current) setLoading(false);
    }
  }, [entityName, page, pageSize, search, filters, orderBy, orderDir]);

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

  const filterFields: FilterField[] = [
    ...SYSTEM_FILTER_FIELDS,
    ...(entity?.fields ?? []).map((field) => ({
      name: field.name,
      label: field.label || field.name,
      type: field.type,
      options: field.options,
    })),
  ];

  const getFilterField = (name: string) =>
    filterFields.find((field) => field.name === name);

  const openFilterEditor = () => {
    setFilterDrafts(
      filters.length > 0
        ? filters.map((filter, index) => ({ ...filter, key: Date.now() + index }))
        : [{ key: Date.now(), field: 'name', operator: 'contains', value: '' }],
    );
    setFilterOpen(true);
  };

  const updateFilterDraft = (index: number, patch: Partial<EntityFilter>) => {
    setFilterDrafts((current) => current.map((item, itemIndex) => (
      itemIndex === index ? { ...item, ...patch } : item
    )));
  };

  const handleFilterFieldChange = (index: number, fieldName: string) => {
    const field = getFilterField(fieldName);
    updateFilterDraft(index, {
      field: fieldName,
      operator: defaultFilterOperator(field?.type ?? 'varchar'),
      value: undefined,
    });
  };

  const applyFilters = () => {
    const nonEmpty = filterDrafts.filter((filter) => {
      if (!filter.field) return false;
      if (NO_VALUE_OPERATORS.has(filter.operator)) return true;
      if (Array.isArray(filter.value)) return filter.value.length > 0 && filter.value.some(Boolean);
      return filter.value !== undefined && filter.value !== null && filter.value !== '';
    });
    const hasIncomplete = filterDrafts.some((filter) => (
      filter.field &&
      !NO_VALUE_OPERATORS.has(filter.operator) &&
      (filter.value === undefined || filter.value === null || filter.value === '' ||
        (Array.isArray(filter.value) && filter.value.length === 0))
    ));
    if (hasIncomplete) {
      message.warning('请完整填写筛选条件，或删除空白条件');
      return;
    }
    setFilters(nonEmpty.map(({ key: _key, ...filter }) => filter));
    setPage(1);
    setFilterOpen(false);
  };

  const clearFilters = () => {
    setFilters([]);
    setFilterDrafts([{ key: Date.now(), field: 'name', operator: 'contains', value: '' }]);
    setPage(1);
    setFilterOpen(false);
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
      const idsParam = exportScope === 'selected' && selectedRowKeys.length > 0
        ? selectedRowKeys.join(',')
        : undefined;
      const blob = await recordsApi.export(entityName, {
        search: search.trim() || undefined,
        filters: filters.length > 0 ? filters : undefined,
        orderBy,
        orderDir,
        fields: fieldsParam,
        ids: idsParam,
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
    if (!/\.(xlsx|xls)$/i.test(file.name)) {
      message.warning('请上传 .xlsx 或 .xls 格式的 Excel 文件');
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
            <FieldValue
              field={field}
              value={value}
              mailContext={entity ? { entity, recordId: record.id, recordName: record.name, data: readData(record) } : undefined}
            />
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

  const actionColumn: TableColumnsType<DynamicRecord>[number] = {
      title: '操作',
      key: 'actions',
      width: 140,
      fixed: 'right' as const,
      render: (_: unknown, record: DynamicRecord) => (
        <Space size={2}>
          {canUpdate && <Tooltip title="编辑">
            <Button
              type="text"
              size="small"
              icon={<EditOutlined />}
              onClick={() => navigate(`/record/${entityName}/${record.id}/edit`)}
            />
          </Tooltip>}
          {canCreate && <Tooltip title="复制">
            <Button
              type="text"
              size="small"
              icon={<CopyOutlined />}
              loading={duplicatingId === record.id}
              onClick={() => handleDuplicate(record)}
            />
          </Tooltip>}
          {canDelete && <Popconfirm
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
          </Popconfirm>}
        </Space>
      ),
    };
  const columns: TableColumnsType<DynamicRecord> = [
    ...dataColumns,
    ...(canUpdate || canCreate || canDelete ? [actionColumn] : []),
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
          <Button
            icon={<FilterOutlined />}
            type={filters.length > 0 ? 'primary' : 'default'}
            onClick={openFilterEditor}
          >
            筛选{filters.length > 0 ? ` (${filters.length})` : ''}
          </Button>
          <Button icon={<ReloadOutlined />} onClick={load} loading={loading}>
            刷新
          </Button>
          {canExport && <Button icon={<DownloadOutlined />} onClick={handleExport}>
            导出
          </Button>}
          {canCreate && <Button
            icon={<UploadOutlined />}
            onClick={() => importInputRef.current?.click()}
          >
            导入
          </Button>}
          <input
            ref={importInputRef}
            type="file"
            accept=".xlsx,.xls"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void handleImportFile(file);
            }}
          />
          <div style={{ flex: 1 }} />
          {hasSelection && (canUpdate || canDelete) && (
            <>
              {canUpdate && <Button
                icon={<EditOutlined />}
                onClick={() => { setBatchUpdateOpen(true); batchUpdateForm.resetFields(); setBatchUpdateField(''); }}
                disabled={!entity || (entity?.fields || []).filter((f) => ['varchar','enum','text','number','integer','date','datetime','boolean','email','phone','url'].includes(f.type)).length === 0}
              >
                批量更新
              </Button>}
              {canDelete && <Button
                danger
                icon={<DeleteOutlined />}
                onClick={handleBatchDelete}
                loading={batchDeleting}
              >
                批量删除 ({selectedRowKeys.length})
              </Button>}
            </>
          )}
          {canCreate && <Link to={`/record/${entityName}/new`}>
            <Button type="primary" icon={<PlusOutlined />}>
              新建
            </Button>
          </Link>}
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
              rowSelection={canUpdate || canDelete || canExport ? {
                selectedRowKeys,
                onChange: (keys) => setSelectedRowKeys(keys),
              } : undefined}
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
      <Drawer
        title="自定义筛选"
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        width="min(640px, 100vw)"
        extra={
          <Space>
            <Button onClick={clearFilters}>清除筛选</Button>
            <Button type="primary" onClick={applyFilters}>应用筛选</Button>
          </Space>
        }
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Typography.Text type="secondary">
            可组合多个条件；日期字段支持单日比较或日期范围，条件之间按“同时满足”处理。
          </Typography.Text>
          {filterDrafts.map((filter, index) => {
            const field = getFilterField(filter.field);
            const fieldType = field?.type ?? 'varchar';
            const dateField = fieldType === 'date' || fieldType === 'datetime';
            const format = fieldType === 'date' ? 'YYYY-MM-DD' : 'YYYY-MM-DD HH:mm:ss';
            const enumOptions = field?.options?.enumOptions ?? [];
            const isNoValue = NO_VALUE_OPERATORS.has(filter.operator);
            const isMultiValue = filter.operator === 'in' || filter.operator === 'notIn';
            const isBetween = filter.operator === 'between';

            let valueControl: React.ReactNode = (
              <Input
                value={isMultiValue && Array.isArray(filter.value)
                  ? filter.value.join(', ')
                  : typeof filter.value === 'string' ? filter.value : ''}
                placeholder={isMultiValue ? '多个值用逗号分隔' : '输入筛选值'}
                onChange={(event) => updateFilterDraft(index, {
                  value: isMultiValue
                    ? event.target.value.split(',').map((item) => item.trim()).filter(Boolean)
                    : event.target.value,
                })}
              />
            );
            if (isNoValue) {
              valueControl = <Typography.Text type="secondary">无需填写值</Typography.Text>;
            } else if (dateField && isBetween) {
              const range = Array.isArray(filter.value) && filter.value.length === 2
                ? filter.value.map((item) => (item ? dayjs(String(item)) : null))
                : null;
              valueControl = (
                <DatePicker.RangePicker
                  value={range as never}
                  showTime={fieldType === 'datetime'}
                  format={format}
                  onChange={(_, dateStrings) => updateFilterDraft(index, { value: dateStrings })}
                />
              );
            } else if (dateField) {
              valueControl = (
                <DatePicker
                  value={filter.value ? dayjs(String(filter.value)) : null}
                  showTime={fieldType === 'datetime'}
                  format={format}
                  onChange={(_, dateString) => updateFilterDraft(index, { value: dateString || undefined })}
                />
              );
            } else if (fieldType === 'enum' || fieldType === 'multiEnum') {
              valueControl = (
                <ServhubSelect
                  style={{ minWidth: 180 }}
                  mode={isMultiValue || fieldType === 'multiEnum' ? 'multiple' : undefined}
                  value={filter.value as never}
                  options={enumOptions.map((option) => ({ value: option.value, label: option.label }))}
                  placeholder="选择选项"
                  allowClear
                  onChange={(value) => updateFilterDraft(index, { value })}
                />
              );
            } else if (fieldType === 'bool' || fieldType === 'boolean') {
              valueControl = (
                <ServhubSelect
                  style={{ minWidth: 120 }}
                  value={filter.value as never}
                  options={[{ value: true, label: '是' }, { value: false, label: '否' }]}
                  placeholder="选择"
                  allowClear
                  onChange={(value) => updateFilterDraft(index, { value })}
                />
              );
            } else if (['int', 'integer', 'number', 'float', 'currency'].includes(fieldType)) {
              if (isBetween) {
                const range = Array.isArray(filter.value) ? filter.value : [undefined, undefined];
                valueControl = (
                  <Space.Compact>
                    <InputNumber value={range[0] as number | undefined} placeholder="最小值" onChange={(value) => updateFilterDraft(index, { value: [value, range[1]] })} />
                    <InputNumber value={range[1] as number | undefined} placeholder="最大值" onChange={(value) => updateFilterDraft(index, { value: [range[0], value] })} />
                  </Space.Compact>
                );
              } else {
                valueControl = (
                  <InputNumber
                    style={{ width: 180 }}
                    value={filter.value as number | undefined}
                    placeholder="输入数值"
                    onChange={(value) => updateFilterDraft(index, { value: value ?? undefined })}
                  />
                );
              }
            } else if (isBetween) {
              const range = Array.isArray(filter.value) ? filter.value : ['', ''];
              valueControl = (
                <Space.Compact>
                  <Input value={String(range[0] ?? '')} placeholder="起始值" onChange={(event) => updateFilterDraft(index, { value: [event.target.value, range[1]] })} />
                  <Input value={String(range[1] ?? '')} placeholder="结束值" onChange={(event) => updateFilterDraft(index, { value: [range[0], event.target.value] })} />
                </Space.Compact>
              );
            }

            return (
              <Space key={filter.key} align="start" style={{ width: '100%' }}>
                <ServhubSelect
                  showSearch
                  optionFilterProp="label"
                  style={{ width: 170 }}
                  value={filter.field || undefined}
                  placeholder="选择字段"
                  options={filterFields.map((item) => ({ value: item.name, label: item.label }))}
                  onChange={(value) => handleFilterFieldChange(index, value)}
                />
                <ServhubSelect
                  style={{ width: 150 }}
                  value={filter.operator}
                  options={FILTER_OPERATOR_OPTIONS}
                  onChange={(value) => updateFilterDraft(index, { operator: value, value: undefined })}
                />
                <div style={{ flex: 1, minWidth: 180 }}>{valueControl}</div>
                <Button
                  type="text"
                  danger
                  icon={<MinusCircleOutlined />}
                  aria-label="删除筛选条件"
                  onClick={() => setFilterDrafts((current) => current.filter((_, itemIndex) => itemIndex !== index))}
                />
              </Space>
            );
          })}
          <Button
            type="dashed"
            block
            icon={<PlusOutlined />}
            onClick={() => setFilterDrafts((current) => [
              ...current,
              { key: Date.now() + current.length, field: 'name', operator: 'contains', value: '' },
            ])}
          >
            添加筛选条件
          </Button>
        </Space>
      </Drawer>
      <Modal
        open={exportModalOpen}
        title="导出字段选择"
        onCancel={() => setExportModalOpen(false)}
        onOk={handleConfirmExport}
        okText="导出"
        width={520}
      >
        <Space direction="vertical" style={{ width: '100%' }}>
          <Form.Item label="导出范围" style={{ marginBottom: 0 }}>
            <Radio.Group value={exportScope} onChange={(e) => setExportScope(e.target.value)}>
              <Radio value="all">全部记录（当前筛选条件）</Radio>
              <Radio value="selected" disabled={!hasSelection}>仅选中记录 {hasSelection ? `(${selectedRowKeys.length}条)` : ''}</Radio>
            </Radio.Group>
          </Form.Item>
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

      <Drawer
        title={`批量更新字段 (选中 ${selectedRowKeys.length} 条)`}
        open={batchUpdateOpen}
        onClose={() => setBatchUpdateOpen(false)}
        width="min(480px, 100vw)"
        extra={
          <Space>
            <Button onClick={() => setBatchUpdateOpen(false)}>取消</Button>
            <Button type="primary" loading={batchUpdating} onClick={async () => {
              try {
                const vals = await batchUpdateForm.validateFields();
                setBatchUpdating(true);
                const fieldDef = entity?.fields?.find((f) => f.name === vals.field);
                let value: unknown = vals.value;
                if (fieldDef?.type === 'enum') {
                  value = vals.value;
                } else if (fieldDef?.type === 'int' || fieldDef?.type === 'float') {
                  value = Number(vals.value);
                } else if (fieldDef?.type === 'bool') {
                  value = Boolean(vals.value);
                }
                const res = await recordsApi.batchUpdate(
                  entityName!,
                  selectedRowKeys.map((k) => String(k)),
                  { [vals.field]: value },
                );
                message.success(`成功更新 ${res.success} 条${res.fail > 0 ? `，失败 ${res.fail} 条` : ''}`);
                setBatchUpdateOpen(false);
                load();
              } catch (e: any) {
                message.error(e?.message ?? '批量更新失败');
              } finally {
                setBatchUpdating(false);
              }
            }}>
              确认更新
            </Button>
          </Space>
        }
      >
        <Form form={batchUpdateForm} layout="vertical">
          <Form.Item label="选择字段" name="field" rules={[{ required: true, message: '请选择要更新的字段' }]}>
            <ServhubSelect
              placeholder="选择要批量更新的字段"
              options={(entity?.fields || [])
                .filter((f) => ['varchar','enum','text','number','integer','date','datetime','boolean'].includes(f.type))
                .map((f) => ({ value: f.name, label: `${f.label} (${f.name})` }))}
              onChange={(val) => { setBatchUpdateField(val); batchUpdateForm.setFieldValue('value', undefined); }}
            />
          </Form.Item>
          {batchUpdateField && (() => {
            const fd = entity?.fields?.find((f) => f.name === batchUpdateField);
            if (fd?.type === 'enum') {
              return (
                <Form.Item label="值" name="value" rules={[{ required: true, message: '请选择值' }]}>
                  <ServhubSelect
                    placeholder="选择目标值"
                    options={(fd.options?.enumOptions ?? []).map((o) => ({ value: o.value, label: o.label }))}
                  />
                </Form.Item>
              );
            }
            if (fd?.type === 'bool') {
              return (
                <Form.Item label="值" name="value" rules={[{ required: true }]} valuePropName="checked">
                  <Switch />
                </Form.Item>
              );
            }
            if (fd?.type === 'int' || fd?.type === 'float') {
              return (
                <Form.Item label="值" name="value" rules={[{ required: true, message: '请输入值' }]}>
                  <InputNumber style={{ width: '100%' }} placeholder="输入数值" />
                </Form.Item>
              );
            }
            if (fd?.type === 'date') {
              return (
                <Form.Item label="值" name="value" rules={[{ required: true, message: '请选择日期' }]}>
                  <DatePicker style={{ width: '100%' }} format="YYYY-MM-DD" onChange={(d) => batchUpdateForm.setFieldValue('value', d ? d.format('YYYY-MM-DD') : undefined)} />
                </Form.Item>
              );
            }
            if (fd?.type === 'datetime') {
              return (
                <Form.Item label="值" name="value" rules={[{ required: true, message: '请选择时间' }]}>
                  <DatePicker showTime style={{ width: '100%' }} format="YYYY-MM-DD HH:mm:ss" onChange={(d) => batchUpdateForm.setFieldValue('value', d ? d.format('YYYY-MM-DD HH:mm:ss') : undefined)} />
                </Form.Item>
              );
            }
            return (
              <Form.Item label="值" name="value" rules={[{ required: true, message: '请输入值' }]}>
                <Input placeholder="输入目标值" />
              </Form.Item>
            );
          })()}
        </Form>
      </Drawer>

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
