import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert,
  Button,
  Input,
  Modal,
  Popconfirm,
  Select,
  Spin,
  Tooltip,
  message,
} from 'antd';
import {
  CopyOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { biCenterApi, downloadBlob, errorText } from '../../api/biCenter';
import type { ChartSummary, ChartType, TableSummary } from './types';
import { chartTypeLabel } from './constants';
import { formatRelative } from './format';
import { EmptyHint } from './ui';
import ChartTypeIcon from './ChartTypeIcon';
import ChartTypePicker from './ChartTypePicker';

export default function ChartList() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [loading, setLoading] = useState(true);
  const [list, setList] = useState<ChartSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [keyword, setKeyword] = useState('');
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [tables, setTables] = useState<TableSummary[]>([]);
  const [tablesLoading, setTablesLoading] = useState(false);
  const [newName, setNewName] = useState('');
  const [newTableId, setNewTableId] = useState<string | undefined>();
  const [newType, setNewType] = useState<ChartType>('bar');
  const [creating, setCreating] = useState(false);

  const load = useCallback(async (search?: string) => {
    setLoading(true);
    try {
      const rows = await biCenterApi.listCharts({ search: search?.trim() || undefined });
      setList(rows);
      setError(null);
    } catch (e) {
      setError(errorText(e, '图表列表加载失败'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openCreate = useCallback((tableId?: string) => {
    setNewName('');
    setNewType('bar');
    setNewTableId(tableId);
    setCreateOpen(true);
    setTablesLoading(true);
    biCenterApi.listTables()
      .then((rows) => {
        setTables(rows);
        if (!tableId && rows.length > 0) setNewTableId((prev) => prev ?? rows[0].id);
      })
      .catch((e) => message.error(errorText(e, '数据集列表加载失败')))
      .finally(() => setTablesLoading(false));
  }, []);

  useEffect(() => {
    if (searchParams.get('create') === '1') {
      const tableId = searchParams.get('tableId') || undefined;
      openCreate(tableId);
      searchParams.delete('create');
      searchParams.delete('tableId');
      setSearchParams(searchParams, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submitCreate = async () => {
    if (!newName.trim()) {
      message.warning('请填写图表名称');
      return;
    }
    if (!newTableId) {
      message.warning('请选择数据集');
      return;
    }
    setCreating(true);
    try {
      const created = await biCenterApi.createChart({
        name: newName.trim(),
        tableId: newTableId,
        chartType: newType,
      });
      message.success('图表已创建');
      setCreateOpen(false);
      navigate(`/bi-center/charts/${created.id}`);
    } catch (e) {
      message.error(errorText(e, '创建图表失败'));
    } finally {
      setCreating(false);
    }
  };

  const duplicate = async (item: ChartSummary) => {
    try {
      const copy = await biCenterApi.duplicateChart(item.id);
      message.success(`已复制为「${copy.name}」`);
      void load(keyword);
    } catch (e) {
      message.error(errorText(e, '复制图表失败'));
    }
  };

  const remove = async (item: ChartSummary) => {
    try {
      await biCenterApi.deleteChart(item.id);
      message.success('图表已删除');
      void load(keyword);
    } catch (e) {
      message.error(errorText(e, '删除图表失败'));
    }
  };

  const exportChart = async (item: ChartSummary) => {
    setExportingId(item.id);
    try {
      const blob = await biCenterApi.exportChart(item.id);
      downloadBlob(blob, `${item.name}.xlsx`);
    } catch (e) {
      message.error(errorText(e, '导出失败'));
    } finally {
      setExportingId(null);
    }
  };

  return (
    <div className="bic-page">
      <div className="bic-toolbar">
        <div className="bic-toolbar-spacer" />
        <Input
          allowClear
          prefix={<SearchOutlined style={{ color: 'var(--bic-muted)' }} />}
          placeholder="搜索图表名称"
          style={{ width: 200 }}
          value={keyword}
          onChange={(e) => { setKeyword(e.target.value); if (!e.target.value) void load(''); }}
          onPressEnter={() => load(keyword)}
        />
        <Button icon={<ReloadOutlined />} onClick={() => load(keyword)} loading={loading}>刷新</Button>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => openCreate()}>新建图表</Button>
      </div>

      {error && <Alert type="error" showIcon message={error} action={<Button size="small" onClick={() => load(keyword)}>重试</Button>} />}

      {loading && list.length === 0 ? (
        <div className="bic-loading-block"><Spin tip="正在加载图表..." /></div>
      ) : list.length === 0 ? (
        <div className="bic-card">
          <EmptyHint
            text={keyword
              ? `没有找到名称包含「${keyword}」的图表`
              : '还没有图表。先准备数据集，再选择数据集与图表类型即可开始设计图表。'}
          >
            <Button type="primary" icon={<PlusOutlined />} onClick={() => openCreate()}>新建图表</Button>
          </EmptyHint>
        </div>
      ) : (
        <div className="bic-entity-grid">
          {list.map((item) => (
            <div
              key={item.id}
              className="bic-entity-card"
              role="button"
              tabIndex={0}
              onClick={() => navigate(`/bi-center/charts/${item.id}`)}
              onKeyDown={(e) => { if (e.key === 'Enter') navigate(`/bi-center/charts/${item.id}`); }}
            >
              <div className="bic-entity-card-head">
                <span className="bic-entity-icon"><ChartTypeIcon type={item.chartType} size={22} /></span>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="bic-entity-name" title={item.name}>{item.name}</div>
                  <div className="bic-entity-sub" title={item.tableName}>数据集：{item.tableName || '—'}</div>
                </div>
                <span className="bic-tag is-primary">{chartTypeLabel(item.chartType)}</span>
              </div>
              <div className="bic-entity-desc">{item.description || '暂未填写图表说明'}</div>
              <div className="bic-entity-meta">
                <span>维度 {item.dimensionCount ?? 0}</span>
                <span>指标 {item.measureCount ?? 0}</span>
                <span>更新于 {formatRelative(item.updatedAt)}</span>
              </div>
              <div className="bic-entity-foot">
                <span className="bic-inline-note">点击卡片进入图表设计器</span>
                <div className="bic-entity-actions" onClick={(e) => e.stopPropagation()} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}>
                  <Tooltip title="编辑图表">
                    <Button type="text" size="small" icon={<EditOutlined />} onClick={() => navigate(`/bi-center/charts/${item.id}`)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }} />
                  </Tooltip>
                  <Tooltip title="复制图表">
                    <Button type="text" size="small" icon={<CopyOutlined />} onClick={() => duplicate(item)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }} />
                  </Tooltip>
                  <Tooltip title="导出数据">
                    <Button
                      type="text"
                      size="small"
                      icon={<DownloadOutlined />}
                      loading={exportingId === item.id}
                      onClick={() => exportChart(item)}
                    />
                  </Tooltip>
                  <Popconfirm
                    title="删除图表"
                    description="删除后无法再复用该图表，已放入看板的组件仍保留其查询配置。确定删除吗？"
                    okText="删除"
                    cancelText="取消"
                    okButtonProps={{ danger: true }}
                    onConfirm={() => remove(item)}
                  >
                    <Tooltip title="删除图表">
                      <Button type="text" size="small" danger icon={<DeleteOutlined />} />
                    </Tooltip>
                  </Popconfirm>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={createOpen}
        title="新建图表"
        width={620}
        okText="创建并开始设计"
        cancelText="取消"
        confirmLoading={creating}
        onOk={submitCreate}
        onCancel={() => { if (!creating) setCreateOpen(false); }}
        maskClosable={false}
        destroyOnClose
      >
        <div className="bic-form-stack">
          <div className="bic-form-grid-2">
            <div className="bic-form-row">
              <label className="bic-form-label">图表名称</label>
              <Input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="例如：各渠道销售额占比"
                maxLength={80}
              />
            </div>
            <div className="bic-form-row">
              <label className="bic-form-label">数据集</label>
              <Select
                showSearch
                loading={tablesLoading}
                value={newTableId}
                placeholder="请选择数据集"
                onChange={setNewTableId}
                optionFilterProp="label"
                options={tables.map((table) => ({
                  value: table.id,
                  label: `${table.name}（${table.rowCount} 行）`,
                }))}
                notFoundContent={tablesLoading ? '加载中...' : '暂无数据集，请先上传或导入数据集'}
              />
            </div>
          </div>
          {!tablesLoading && tables.length === 0 && (
            <Alert
              type="warning"
              showIcon
              message="还没有可用的数据集"
              description="请先到「数据集」页面上传 Excel / CSV 或从数据源导入数据表。"
              action={<Button size="small" onClick={() => { setCreateOpen(false); navigate('/bi-center/tables'); }}>前往数据集</Button>}
            />
          )}
          <div className="bic-form-row">
            <label className="bic-form-label">图表类型</label>
            <ChartTypePicker value={newType} onChange={setNewType} />
          </div>
        </div>
      </Modal>
    </div>
  );
}
