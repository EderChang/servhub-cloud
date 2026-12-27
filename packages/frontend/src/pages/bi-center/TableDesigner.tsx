import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Alert,
  Button,
  Input,
  Modal,
  Popconfirm,
  Radio,
  Select,
  Space,
  Spin,
  Switch,
  Table,
  Tooltip,
  message,
} from 'antd';
import {
  ArrowLeftOutlined,
  BarChartOutlined,
  CheckCircleFilled,
  CloseCircleFilled,
  DeleteOutlined,
  DownloadOutlined,
  FunctionOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  SettingOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import { biCenterApi, downloadBlob, errorText } from '../../api/biCenter';
import type { FieldMeta, TableDetail } from './types';
import { FORMAT_OPTIONS, SOURCE_TYPE_LABELS, fieldTypeLabel, isRemoteConnectorType } from './constants';
import { formatTime, formatValue } from './format';

interface PreviewState {
  fields: FieldMeta[];
  rows: Array<Record<string, any>>;
  total: number;
  page: number;
  pageSize: number;
  totalRows: number;
}

interface FieldForm {
  id?: string;
  isCalculated: boolean;
  displayName: string;
  dataType: string;
  role: string;
  visible: boolean;
  format: string;
  expression: string;
}

interface ValidationState {
  valid: boolean;
  error?: string;
  referenced?: string[];
  previewValues?: any[];
}

const TYPE_LETTER: Record<string, string> = { number: '#', date: '日', boolean: '布', string: '文' };

const SYNC_INTERVAL_OPTIONS = [
  { value: 0, label: '手动刷新' },
  { value: 15, label: '每 15 分钟' },
  { value: 60, label: '每小时' },
  { value: 360, label: '每 6 小时' },
  { value: 1440, label: '每天' },
];

export default function TableDesigner() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [table, setTable] = useState<TableDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [fieldSearch, setFieldSearch] = useState('');
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [searchDraft, setSearchDraft] = useState('');
  const [searchKeyword, setSearchKeyword] = useState('');
  const [exporting, setExporting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [savingSync, setSavingSync] = useState(false);
  const [syncInterval, setSyncInterval] = useState(0);
  const visitedRef = useRef(false);

  const [fieldModalOpen, setFieldModalOpen] = useState(false);
  const [fieldForm, setFieldForm] = useState<FieldForm>({
    isCalculated: true,
    displayName: '',
    dataType: 'number',
    role: 'measure',
    visible: true,
    format: 'auto',
    expression: '',
  });
  const [fieldSaving, setFieldSaving] = useState(false);
  const [validating, setValidating] = useState(false);
  const [validation, setValidation] = useState<ValidationState | null>(null);

  const loadTable = useCallback(async () => {
    if (!id) return;
    try {
      const detail = await biCenterApi.getTable(id);
      setTable(detail);
      setNameDraft(detail.name);
      setSyncInterval(Number(detail.sourceConfig?.syncIntervalMinutes) || 0);
      setError(null);
      if (!visitedRef.current) {
        visitedRef.current = true;
        biCenterApi.touchVisit({ resourceType: 'table', resourceId: id }).catch(() => undefined);
      }
    } catch (e) {
      setError(errorText(e, '数据集加载失败'));
    } finally {
      setLoading(false);
    }
  }, [id]);

  const loadPreview = useCallback(async (nextPage: number, nextSize: number, keyword: string) => {
    if (!id) return;
    setPreviewLoading(true);
    try {
      const res = await biCenterApi.previewTable(id, {
        page: nextPage,
        pageSize: nextSize,
        search: keyword || undefined,
      });
      setPreview(res);
    } catch (e) {
      message.error(errorText(e, '数据预览加载失败'));
    } finally {
      setPreviewLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void loadTable();
  }, [loadTable]);

  useEffect(() => {
    void loadPreview(page, pageSize, searchKeyword);
  }, [loadPreview, page, pageSize, searchKeyword]);

  const refreshAll = async () => {
    await loadTable();
    await loadPreview(page, pageSize, searchKeyword);
  };

  const saveName = async () => {
    if (!table || !id) return;
    const next = nameDraft.trim();
    if (!next || next === table.name) {
      setNameDraft(table.name);
      return;
    }
    try {
      const updated = await biCenterApi.updateTable(id, { name: next });
      setTable((prev) => (prev ? { ...prev, ...updated } : prev));
      setNameDraft(updated.name);
      message.success('数据集名称已更新');
    } catch (e) {
      setNameDraft(table.name);
      message.error(errorText(e, '重命名失败'));
    }
  };

  const refreshData = async () => {
    if (!id) return;
    setRefreshing(true);
    try {
      const res = await biCenterApi.refreshTable(id);
      const extra = res.addedFields?.length ? `，新增字段：${res.addedFields.join('、')}` : '';
      message.success(`已从数据源刷新，共 ${res.rowCount} 行${extra}`);
      await loadTable();
      setPage(1);
      await loadPreview(1, pageSize, searchKeyword);
    } catch (e) {
      message.error(errorText(e, '刷新数据集失败'));
      void loadTable();
    } finally {
      setRefreshing(false);
    }
  };

  const saveSyncInterval = async (value: number) => {
    if (!id) return;
    setSavingSync(true);
    try {
      const updated = await biCenterApi.updateTable(id, { syncIntervalMinutes: value });
      setTable((prev) => (prev ? { ...prev, ...updated } : prev));
      setSyncInterval(value);
      message.success(value > 0 ? `已开启定时刷新：${SYNC_INTERVAL_OPTIONS.find((item) => item.value === value)?.label ?? `${value} 分钟`}自动重新拉取` : '已关闭定时刷新，仍可随时手动刷新数据');
    } catch (e) {
      message.error(errorText(e, '保存刷新设置失败'));
    } finally {
      setSavingSync(false);
    }
  };

  const exportTable = async () => {
    if (!id || !table) return;
    setExporting(true);
    try {
      const blob = await biCenterApi.exportTable(id);
      downloadBlob(blob, `${table.name}.xlsx`);
    } catch (e) {
      message.error(errorText(e, '导出失败'));
    } finally {
      setExporting(false);
    }
  };

  // ── 字段弹窗 ────────────────────────────────────────────────
  const openCreateField = () => {
    setFieldForm({
      isCalculated: true,
      displayName: '',
      dataType: 'number',
      role: 'measure',
      visible: true,
      format: 'auto',
      expression: '',
    });
    setValidation(null);
    setFieldModalOpen(true);
  };

  const openEditField = (field: FieldMeta) => {
    setFieldForm({
      id: field.id,
      isCalculated: field.isCalculated,
      displayName: field.displayName,
      dataType: field.dataType,
      role: field.role,
      visible: field.visible,
      format: field.format || 'auto',
      expression: field.expression || '',
    });
    setValidation(null);
    setFieldModalOpen(true);
  };

  const patchField = (value: Partial<FieldForm>) => {
    setValidation(null);
    setFieldForm((prev) => ({ ...prev, ...value }));
  };

  const changeFieldDataType = (dataType: string) => {
    setValidation(null);
    setFieldForm((prev) => ({
      ...prev,
      dataType,
      role: dataType === 'number' ? prev.role : 'dimension',
      format: dataType === 'number' ? prev.format : 'auto',
    }));
  };

  const validateFormula = async (): Promise<ValidationState | null> => {
    if (!id) return null;
    if (!fieldForm.expression.trim()) {
      message.warning('请先填写计算公式');
      return null;
    }
    setValidating(true);
    try {
      const res = await biCenterApi.validateExpression(id, fieldForm.expression.trim());
      setValidation(res);
      return res;
    } catch (e) {
      const fail = { valid: false, error: errorText(e, '校验失败') };
      setValidation(fail);
      return fail;
    } finally {
      setValidating(false);
    }
  };

  const submitField = async () => {
    if (!id) return;
    const displayName = fieldForm.displayName.trim();
    if (!displayName) {
      message.warning('请填写字段名称');
      return;
    }
    if (fieldForm.isCalculated) {
      if (!fieldForm.expression.trim()) {
        message.warning('请填写计算公式');
        return;
      }
      const checked = await validateFormula();
      if (checked && !checked.valid) return;
    }
    setFieldSaving(true);
    try {
      if (fieldForm.id) {
        await biCenterApi.updateField(id, fieldForm.id, {
          displayName,
          role: fieldForm.role,
          visible: fieldForm.visible,
          format: fieldForm.dataType === 'number' && fieldForm.format !== 'auto' ? fieldForm.format : null,
          ...(fieldForm.isCalculated
            ? { dataType: fieldForm.dataType, expression: fieldForm.expression.trim() }
            : {}),
        });
        message.success('字段已更新');
      } else {
        await biCenterApi.addCalculatedField(id, {
          displayName,
          expression: fieldForm.expression.trim(),
          dataType: fieldForm.dataType,
          role: fieldForm.role,
          format: fieldForm.dataType === 'number' && fieldForm.format !== 'auto' ? fieldForm.format : null,
        });
        message.success('计算字段已添加');
      }
      setFieldModalOpen(false);
      await refreshAll();
    } catch (e) {
      message.error(errorText(e, '保存字段失败'));
    } finally {
      setFieldSaving(false);
    }
  };

  const removeField = async (field: FieldMeta) => {
    if (!id) return;
    try {
      await biCenterApi.deleteField(id, field.id);
      message.success('计算字段已删除');
      await refreshAll();
    } catch (e) {
      message.error(errorText(e, '删除字段失败'));
    }
  };

  const filteredFields = useMemo(() => {
    const fields = table?.fields ?? [];
    const keyword = fieldSearch.trim().toLowerCase();
    if (!keyword) return fields;
    return fields.filter((field) =>
      field.displayName.toLowerCase().includes(keyword)
      || field.name.toLowerCase().includes(keyword));
  }, [table?.fields, fieldSearch]);

  const columns = useMemo(() => {
    const fields = preview?.fields ?? table?.fields ?? [];
    return fields.map((field) => ({
      title: (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          {field.displayName}
          {field.isCalculated && (
            <Tooltip title={`计算字段：${field.expression || ''}`}>
              <FunctionOutlined style={{ color: 'var(--bic-primary)', fontSize: 11 }} />
            </Tooltip>
          )}
          {!field.visible && <span className="bic-tag" style={{ height: 16, lineHeight: '14px', padding: '0 4px' }}>隐藏</span>}
        </span>
      ),
      dataIndex: field.name,
      key: field.name,
      align: field.dataType === 'number' ? ('right' as const) : ('left' as const),
      width: field.dataType === 'date' ? 150 : undefined,
      ellipsis: true,
      render: (value: any) => {
        if (value === null || value === undefined || value === '') {
          return <span style={{ color: 'var(--bic-muted)' }}>—</span>;
        }
        if (field.dataType === 'number') {
          return formatValue(value, field.format && field.format !== 'auto' ? field.format : undefined, { compact: false });
        }
        if (field.dataType === 'boolean' || typeof value === 'boolean') return value ? '是' : '否';
        return String(value);
      },
    }));
  }, [preview?.fields, table?.fields]);

  if (loading && !table) {
    return (
      <div className="bic-page">
        <div className="bic-loading-block"><Spin tip="正在加载数据集..." /></div>
      </div>
    );
  }

  if (error || !table) {
    return (
      <div className="bic-page">
        <Alert
          type="error"
          showIcon
          message={error || '数据集不存在或已被删除'}
          action={<Button size="small" onClick={() => navigate('/bi-center/tables')}>返回数据集列表</Button>}
        />
      </div>
    );
  }

  const visibleCount = table.fields.filter((f) => f.visible).length;
  const calcCount = table.fields.filter((f) => f.isCalculated).length;
  const remoteSource = isRemoteConnectorType(table.sourceType);
  const lastSyncAt = table.sourceConfig?.lastSyncAt ? formatTime(String(table.sourceConfig.lastSyncAt)) : '';
  const syncOptions = SYNC_INTERVAL_OPTIONS.some((item) => item.value === syncInterval)
    ? SYNC_INTERVAL_OPTIONS
    : [...SYNC_INTERVAL_OPTIONS, { value: syncInterval, label: `每 ${syncInterval} 分钟` }];

  return (
    <div className="bic-page">
      <div className="bic-designer-head">
        <Button icon={<ArrowLeftOutlined />} onClick={() => navigate('/bi-center/tables')}>返回</Button>
        <Input
          className="bic-designer-name"
          value={nameDraft}
          onChange={(e) => setNameDraft(e.target.value)}
          onBlur={saveName}
          onPressEnter={(e) => (e.target as HTMLInputElement).blur()}
          maxLength={80}
          title="修改后失焦即保存"
        />
        <span className="bic-tag is-primary">{SOURCE_TYPE_LABELS[table.sourceType] ?? table.sourceType}</span>
        <span className="bic-tag">{table.rowCount.toLocaleString('zh-CN')} 行</span>
        <span className="bic-tag">{table.fields.length} 个字段 · {calcCount} 个计算字段</span>
        {table.description && (
          <span className="bic-designer-sub" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 320 }} title={table.description}>
            {table.description}
          </span>
        )}
        {table.connectorId && (
          <span
            className="bic-designer-sub"
            style={{ whiteSpace: 'nowrap' }}
            title={`来源数据源：${table.connectorName || '—'}${lastSyncAt ? `，最近同步：${lastSyncAt}` : ''}`}
          >
            来源：{table.connectorName || '数据源'}{lastSyncAt ? ` · 同步于 ${lastSyncAt}` : ''}
          </span>
        )}
        <div style={{ flex: 1 }} />
        {table.connectorId && (
          <>
            <Tooltip title={remoteSource ? '定时从在线文档重新拉取数据并替换当前记录' : '定时从数据源重新拉取数据并替换当前记录'}>
              <Select
                value={syncInterval}
                loading={savingSync}
                disabled={savingSync}
                onChange={saveSyncInterval}
                options={syncOptions}
                style={{ width: 128 }}
              />
            </Tooltip>
            <Tooltip title={remoteSource ? '立即从在线文档重新拉取数据' : '立即从数据源重新拉取数据'}>
              <Button icon={<SyncOutlined />} loading={refreshing} onClick={refreshData}>刷新数据</Button>
            </Tooltip>
          </>
        )}
        <Button icon={<DownloadOutlined />} loading={exporting} onClick={exportTable}>导出 Excel</Button>
        <Button type="primary" icon={<BarChartOutlined />} onClick={() => navigate(`/bi-center/charts?create=1&tableId=${table.id}`)}>
          新建图表
        </Button>
      </div>

      <div className="bic-table-designer">
        <div className="bic-panel bic-table-designer-left">
          <div className="bic-panel-head">
            <span>字段 <small>{filteredFields.length} / {table.fields.length}，可见 {visibleCount}</small></span>
            <Button size="small" type="primary" ghost icon={<PlusOutlined />} onClick={openCreateField}>计算字段</Button>
          </div>
          <div className="bic-panel-body">
            <Input
              allowClear
              size="small"
              prefix={<SearchOutlined style={{ color: 'var(--bic-muted)' }} />}
              placeholder="搜索字段名称"
              value={fieldSearch}
              onChange={(e) => setFieldSearch(e.target.value)}
            />
            <div className="bic-field-list">
              {filteredFields.map((field) => (
                <div className={`bic-field-row${field.isCalculated ? ' is-calc' : ''}`} key={field.id}>
                  <span
                    className={`bic-field-type${field.role === 'measure' ? ' is-measure' : ' is-dim'}`}
                    title={`${field.role === 'measure' ? '指标' : '维度'} · ${fieldTypeLabel(field.dataType)}`}
                  >
                    {field.isCalculated ? <FunctionOutlined style={{ fontSize: 11 }} /> : (TYPE_LETTER[field.dataType] ?? '文')}
                  </span>
                  <div className="bic-field-main">
                    <span className="bic-field-name">{field.displayName}</span>
                    <span className="bic-field-code" title={field.isCalculated ? field.expression || '' : field.name}>
                      {field.isCalculated ? `= ${field.expression || ''}` : field.name}
                    </span>
                  </div>
                  <div className="bic-field-add" style={{ opacity: 1 }}>
                    <button
                      type="button"
                      className="bic-mini-btn"
                      title="字段设置"
                      onClick={() => openEditField(field)}
                    >
                      <SettingOutlined />
                    </button>
                    {field.isCalculated && (
                      <Popconfirm
                        title="删除计算字段"
                        description="基于该字段的图表配置可能失效，确定删除吗？"
                        okText="删除"
                        cancelText="取消"
                        okButtonProps={{ danger: true }}
                        onConfirm={() => removeField(field)}
                      >
                        <button type="button" className="bic-mini-btn" title="删除计算字段">
                          <DeleteOutlined />
                        </button>
                      </Popconfirm>
                    )}
                  </div>
                </div>
              ))}
              {filteredFields.length === 0 && (
                <div className="bic-ds-empty">没有匹配的字段</div>
              )}
            </div>
            <div className="bic-ds-hint">
              维度用于分组（如日期、渠道、地区），指标用于汇总计算（如销售额、订单数）。计算字段支持四则运算与常用函数，例如 <code>销售额 / 订单数</code>。
            </div>
          </div>
        </div>

        <div className="bic-panel" style={{ flex: 1, minWidth: 0 }}>
          <div className="bic-panel-head">
            <span>数据预览 <small>共 {preview?.totalRows ?? table.rowCount} 行{searchKeyword ? `，匹配 ${preview?.total ?? 0} 行` : ''}</small></span>
            <Space size={6}>
              <Input
                allowClear
                size="small"
                style={{ width: 200 }}
                prefix={<SearchOutlined style={{ color: 'var(--bic-muted)' }} />}
                placeholder="搜索数据内容，回车查询"
                value={searchDraft}
                onChange={(e) => setSearchDraft(e.target.value)}
                onPressEnter={() => { setPage(1); setSearchKeyword(searchDraft.trim()); }}
                onClear={() => { setPage(1); setSearchKeyword(''); }}
              />
              <Button size="small" icon={<ReloadOutlined />} onClick={() => loadPreview(page, pageSize, searchKeyword)}>刷新</Button>
            </Space>
          </div>
          <div className="bic-panel-body" style={{ padding: 12 }}>
            <Table
              className="bic-project-table"
              rowKey={(_, index) => String(index)}
              size="small"
              loading={previewLoading}
              columns={columns as any}
              dataSource={preview?.rows ?? []}
              scroll={{ x: 'max-content', y: 'calc(100vh - 430px)' }}
              pagination={{
                current: page,
                pageSize,
                total: preview?.total ?? 0,
                showSizeChanger: true,
                pageSizeOptions: ['20', '50', '100'],
                showTotal: (total) => `共 ${total} 行`,
                onChange: (nextPage, nextSize) => {
                  if (nextSize !== pageSize) {
                    setPageSize(nextSize);
                    setPage(1);
                  } else {
                    setPage(nextPage);
                  }
                },
              }}
            />
          </div>
        </div>
      </div>

      <Modal
        open={fieldModalOpen}
        title={fieldForm.id ? `字段设置 · ${fieldForm.displayName || '未命名'}` : '添加计算字段'}
        width={600}
        okText={fieldForm.id ? '保存' : '创建字段'}
        cancelText="取消"
        confirmLoading={fieldSaving}
        onOk={submitField}
        onCancel={() => { if (!fieldSaving) setFieldModalOpen(false); }}
        maskClosable={false}
        destroyOnClose
      >
        <div className="bic-form-stack">
          <div className="bic-form-grid-2">
            <div className="bic-form-row">
              <label className="bic-form-label">字段名称（展示名）</label>
              <Input
                value={fieldForm.displayName}
                onChange={(e) => patchField({ displayName: e.target.value })}
                placeholder="例如：客单价"
                maxLength={40}
              />
            </div>
            <div className="bic-form-row">
              <label className="bic-form-label">字段类型</label>
              {fieldForm.isCalculated ? (
                <Select
                  value={fieldForm.dataType}
                  onChange={changeFieldDataType}
                  options={[
                    { value: 'number', label: '数值' },
                    { value: 'string', label: '文本' },
                    { value: 'date', label: '日期' },
                    { value: 'boolean', label: '布尔' },
                  ]}
                />
              ) : (
                <div className="bic-inline-note" style={{ lineHeight: '32px' }}>
                  {fieldTypeLabel(fieldForm.dataType)}（由数据自动识别，不可修改）
                </div>
              )}
            </div>
          </div>

          <div className="bic-form-grid-2">
            <div className="bic-form-row">
              <label className="bic-form-label">字段角色</label>
              <Radio.Group
                value={fieldForm.role}
                onChange={(e) => patchField({ role: e.target.value })}
                optionType="button"
                buttonStyle="solid"
                options={[
                  { value: 'dimension', label: '维度（分组）' },
                  { value: 'measure', label: '指标（汇总）', disabled: fieldForm.dataType !== 'number' },
                ]}
              />
            </div>
            <div className="bic-form-row">
              <label className="bic-form-label">展示格式</label>
              <Select
                value={fieldForm.format}
                disabled={fieldForm.dataType !== 'number'}
                onChange={(value) => patchField({ format: value })}
                options={FORMAT_OPTIONS}
              />
            </div>
          </div>

          {fieldForm.isCalculated && (
            <>
              <div className="bic-form-row">
                <label className="bic-form-label">计算公式</label>
                <Input.TextArea
                  value={fieldForm.expression}
                  onChange={(e) => patchField({ expression: e.target.value })}
                  rows={3}
                  className="bic-mono"
                  placeholder="例如：销售额 / 订单数   或   IF(销售额 > 10000, 1, 0)"
                />
              </div>
              <div className="bic-ds-block" style={{ paddingBottom: 0, borderBottom: 'none' }}>
                <div className="bic-ds-title">
                  <span>可用字段（点击插入）</span>
                  <Button size="small" loading={validating} onClick={validateFormula}>校验公式</Button>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                  {table.fields
                    .filter((field) => field.id !== fieldForm.id)
                    .map((field) => (
                      <button
                        type="button"
                        key={field.id}
                        className="bic-mini-btn"
                        title={`插入 [${field.displayName}]`}
                        onClick={() => patchField({ expression: `${fieldForm.expression}[${field.displayName}]` })}
                      >
                        [{field.displayName}]
                      </button>
                    ))}
                </div>
                <div className="bic-ds-hint">
                  支持 + - * / % 四则运算与比较、AND / OR；常用函数：IF、IFNULL、ROUND、ABS、CEIL、FLOOR、SQRT、POWER、MOD、CONCAT、LOWER、UPPER、LENGTH、TRIM、LEFT、RIGHT、YEAR、MONTH、DAY、DATEDIFF。除以 0 时结果为空。
                </div>
              </div>
              {validation && (
                <Alert
                  type={validation.valid ? 'success' : 'error'}
                  showIcon
                  icon={validation.valid ? <CheckCircleFilled /> : <CloseCircleFilled />}
                  message={validation.valid
                    ? `公式有效${validation.referenced?.length ? `，引用字段：${validation.referenced.join('、')}` : ''}`
                    : (validation.error || '公式有误')}
                  description={validation.valid && validation.previewValues?.length
                    ? `前 ${validation.previewValues.length} 行试算结果：${validation.previewValues.map((value) => (value === null || value === undefined ? '空' : String(value))).join('，')}`
                    : undefined}
                />
              )}
            </>
          )}

          {fieldForm.id && (
            <div className="bic-prop-row" style={{ justifyContent: 'flex-start', gap: 10 }}>
              <span className="bic-prop-label">在图表字段面板中显示</span>
              <Switch
                size="small"
                checked={fieldForm.visible}
                onChange={(checked) => patchField({ visible: checked })}
              />
              <span className="bic-inline-note">关闭后字段仍参与预览与计算，但不会出现在图表设计器的可选字段中</span>
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
