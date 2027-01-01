import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert,
  Button,
  Input,
  Modal,
  Popconfirm,
  Space,
  Spin,
  Tooltip,
  Upload,
  message,
} from 'antd';
import {
  CloudUploadOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  ImportOutlined,
  InboxOutlined,
  ReloadOutlined,
  SearchOutlined,
  SyncOutlined,
  TableOutlined,
} from '@ant-design/icons';
import { biCenterApi, downloadBlob, errorText } from '../../api/biCenter';
import type { TableDetail, TableSummary } from './types';
import { SOURCE_TYPE_LABELS } from './constants';
import { formatTime } from './format';
import { EmptyHint } from './ui';
import ConnectorImportModal from './ConnectorImportModal';

export default function TableList() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [loading, setLoading] = useState(true);
  const [list, setList] = useState<TableSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [keyword, setKeyword] = useState('');
  const [uploadOpen, setUploadOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [uploadName, setUploadName] = useState('');
  const [uploadDesc, setUploadDesc] = useState('');
  const [uploading, setUploading] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);

  const load = useCallback(async (search?: string) => {
    setLoading(true);
    try {
      const rows = await biCenterApi.listTables(search?.trim() || undefined);
      setList(rows);
      setError(null);
    } catch (e) {
      setError(errorText(e, '数据集列表加载失败'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (searchParams.get('upload') === '1') {
      setUploadOpen(true);
      searchParams.delete('upload');
      setSearchParams(searchParams, { replace: true });
    } else if (searchParams.get('import') === '1') {
      setImportOpen(true);
      searchParams.delete('import');
      setSearchParams(searchParams, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openUpload = () => {
    setFile(null);
    setUploadName('');
    setUploadDesc('');
    setUploadOpen(true);
  };

  const pickFile = (picked: File | null) => {
    setFile(picked);
    if (picked) {
      const base = picked.name.replace(/\.[^.]+$/, '');
      setUploadName((prev) => prev || base);
    }
  };

  const submitUpload = async () => {
    if (!file) {
      message.warning('请选择要上传的 Excel 或 CSV 文件');
      return;
    }
    if (!uploadName.trim()) {
      message.warning('请填写数据集名称');
      return;
    }
    setUploading(true);
    try {
      const table = await biCenterApi.uploadTable(file, {
        name: uploadName.trim(),
        description: uploadDesc.trim() || undefined,
      });
      message.success(`数据集「${table.name}」创建成功，共 ${table.rowCount} 行`);
      setUploadOpen(false);
      navigate(`/bi-center/tables/${table.id}`);
    } catch (e) {
      message.error(errorText(e, '上传失败'));
    } finally {
      setUploading(false);
    }
  };

  const removeTable = async (item: TableSummary) => {
    try {
      await biCenterApi.deleteTable(item.id);
      message.success('数据集已删除');
      void load(keyword);
    } catch (e) {
      message.error(errorText(e, '删除数据集失败'));
    }
  };

  const refreshTable = async (item: TableSummary) => {
    setRefreshingId(item.id);
    try {
      const res = await biCenterApi.refreshTable(item.id);
      const extra = res.addedFields?.length ? `，新增字段：${res.addedFields.join('、')}` : '';
      message.success(`「${item.name}」已刷新，共 ${res.rowCount} 行${extra}`);
      void load(keyword);
    } catch (e) {
      message.error(errorText(e, '刷新数据集失败'));
      void load(keyword);
    } finally {
      setRefreshingId(null);
    }
  };

  const exportTable = async (item: TableSummary) => {
    setExportingId(item.id);
    try {
      const blob = await biCenterApi.exportTable(item.id);
      downloadBlob(blob, `${item.name}.xlsx`);
    } catch (e) {
      message.error(errorText(e, '导出失败'));
    } finally {
      setExportingId(null);
    }
  };

  const onSearch = (value: string) => {
    setKeyword(value);
    void load(value);
  };

  return (
    <div className="bic-page">
      <div className="bic-toolbar">
        <div className="bic-toolbar-spacer" />
        <Input
          allowClear
          prefix={<SearchOutlined style={{ color: 'var(--bic-muted)' }} />}
          placeholder="搜索数据集名称"
          style={{ width: 200 }}
          value={keyword}
          onChange={(e) => { setKeyword(e.target.value); if (!e.target.value) void load(''); }}
          onPressEnter={() => onSearch(keyword)}
        />
        <Button icon={<ReloadOutlined />} onClick={() => load(keyword)} loading={loading}>刷新</Button>
        <Button icon={<ImportOutlined />} onClick={() => setImportOpen(true)}>从数据源导入</Button>
        <Button type="primary" icon={<CloudUploadOutlined />} onClick={openUpload}>上传 Excel / CSV</Button>
      </div>

      {error && <Alert type="error" showIcon message={error} action={<Button size="small" onClick={() => load(keyword)}>重试</Button>} />}

      {loading && list.length === 0 ? (
        <div className="bic-loading-block"><Spin tip="正在加载数据集..." /></div>
      ) : list.length === 0 ? (
        <div className="bic-card">
          <EmptyHint
            text={keyword
              ? `没有找到名称包含「${keyword}」的数据集`
              : '还没有数据集。上传 Excel / CSV 文件，或从 MySQL / PostgreSQL / HTTP API 及飞书、钉钉、腾讯文档、企业微信、WPS、Lark、Notion、Airtable、Google Sheets、Microsoft Excel Online 等数据源导入数据表，即可开始制作图表。'}
          >
            <Space>
              <Button type="primary" icon={<CloudUploadOutlined />} onClick={openUpload}>上传 Excel / CSV</Button>
              <Button icon={<ImportOutlined />} onClick={() => setImportOpen(true)}>从数据源导入</Button>
            </Space>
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
              onClick={() => navigate(`/bi-center/tables/${item.id}`)}
              onKeyDown={(e) => { if (e.key === 'Enter') navigate(`/bi-center/tables/${item.id}`); }}
            >
              <div className="bic-entity-card-head">
                <span className="bic-entity-icon"><TableOutlined /></span>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="bic-entity-name" title={item.name}>{item.name}</div>
                  <div className="bic-entity-sub">
                    {SOURCE_TYPE_LABELS[item.sourceType] ?? item.sourceType}
                    {item.connectorName ? ` · ${item.connectorName}` : ''}
                  </div>
                </div>
                <span className={`bic-tag${item.sourceType === 'demo' ? ' is-green' : ''}`}>
                  {SOURCE_TYPE_LABELS[item.sourceType] ?? item.sourceType}
                </span>
              </div>
              <div className="bic-entity-desc">{item.description || '暂无说明'}</div>
              <div className="bic-entity-meta">
                <span>{item.rowCount.toLocaleString('zh-CN')} 行</span>
                <span>{item.fieldCount ?? 0} 个字段</span>
                <span>{item.chartCount ?? 0} 个图表</span>
              </div>
              <div className="bic-entity-foot">
                <span className="bic-inline-note">更新于 {formatTime(item.updatedAt)}</span>
                <div className="bic-entity-actions" onClick={(e) => e.stopPropagation()} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}>
                  {item.connectorId && (
                    <Tooltip title="从数据源刷新数据">
                      <Button
                        type="text"
                        size="small"
                        icon={<SyncOutlined />}
                        loading={refreshingId === item.id}
                        onClick={() => refreshTable(item)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
                      />
                    </Tooltip>
                  )}
                  <Tooltip title="编辑数据集">
                    <Button type="text" size="small" icon={<EditOutlined />} onClick={() => navigate(`/bi-center/tables/${item.id}`)} />
                  </Tooltip>
                  <Tooltip title="导出数据">
                    <Button
                      type="text"
                      size="small"
                      icon={<DownloadOutlined />}
                      loading={exportingId === item.id}
                      onClick={() => exportTable(item)}
                    />
                  </Tooltip>
                  <Popconfirm
                    title="删除数据集"
                    description="删除后会同时删除基于该数据集创建的图表，已放入看板的组件将无法取数。确定删除吗？"
                    okText="删除"
                    cancelText="取消"
                    okButtonProps={{ danger: true }}
                    onConfirm={() => removeTable(item)}
                  >
                    <Tooltip title="删除数据集">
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
        open={uploadOpen}
        title="上传 Excel / CSV 创建数据集"
        width={560}
        okText="开始上传"
        cancelText="取消"
        confirmLoading={uploading}
        onOk={submitUpload}
        onCancel={() => { if (!uploading) setUploadOpen(false); }}
        maskClosable={false}
        destroyOnClose
      >
        <div className="bic-form-stack">
          <div className="bic-form-row">
            <label className="bic-form-label">数据文件</label>
            <Upload.Dragger
              accept=".xlsx,.xls,.csv"
              maxCount={1}
              fileList={file ? [{ uid: '-1', name: file.name, status: 'done' as const }] : []}
              beforeUpload={(picked) => {
                pickFile(picked as unknown as File);
                return false;
              }}
              onRemove={() => {
                pickFile(null);
                return false;
              }}
            >
              <p className="ant-upload-drag-icon" style={{ marginBottom: 6 }}>
                <InboxOutlined style={{ color: 'var(--bic-primary)' }} />
              </p>
              <p className="ant-upload-text" style={{ marginBottom: 4 }}>点击选择或拖拽文件到此处</p>
              <p className="ant-upload-hint" style={{ marginBottom: 0 }}>
                支持 .xlsx / .xls / .csv，单个文件不超过 30MB，最多 100000 行；首个非空行作为表头
              </p>
            </Upload.Dragger>
          </div>
          <div className="bic-form-row">
            <label className="bic-form-label">数据集名称</label>
            <Input
              value={uploadName}
              onChange={(e) => setUploadName(e.target.value)}
              placeholder="例如：2026 年门店销售明细"
              maxLength={80}
            />
          </div>
          <div className="bic-form-row">
            <label className="bic-form-label">说明</label>
            <Input
              value={uploadDesc}
              onChange={(e) => setUploadDesc(e.target.value)}
              placeholder="可选：描述该数据集的业务含义与统计口径"
              maxLength={200}
            />
          </div>
        </div>
      </Modal>

      <ConnectorImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={(table: TableDetail) => {
          setImportOpen(false);
          navigate(`/bi-center/tables/${table.id}`);
        }}
      />
    </div>
  );
}
