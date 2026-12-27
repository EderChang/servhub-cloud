import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Input, InputNumber, Modal, Radio, Select, message } from 'antd';
import { biCenterApi, errorText } from '../../api/biCenter';
import type { ConnectorItem, TableDetail } from './types';
import { CONNECTOR_TYPE_META, isRemoteConnectorType } from './constants';

interface RemoteTableOption {
  id?: string;
  name: string;
  type?: string;
}

/**
 * 从数据源导入数据集：
 * - 数据库：选择数据表或自定义只读 SQL；
 * - HTTP API：直接读取接口返回的 JSON 记录；
 * - 在线文档 / 多维表格（飞书、钉钉、腾讯文档、企业微信、WPS、Lark、Notion、Airtable、Google Sheets、Microsoft Excel Online）：选择平台数据表 / 工作表后拉取记录。
 */
export default function ConnectorImportModal({
  open,
  connectorId: initialConnectorId,
  onClose,
  onImported,
}: {
  open: boolean;
  connectorId?: string;
  onClose: () => void;
  onImported: (table: TableDetail) => void;
}) {
  const [connectors, setConnectors] = useState<ConnectorItem[]>([]);
  const [connectorId, setConnectorId] = useState<string | undefined>(initialConnectorId);
  const [remoteTables, setRemoteTables] = useState<RemoteTableOption[]>([]);
  const [loadingTables, setLoadingTables] = useState(false);
  const [mode, setMode] = useState<'table' | 'sql'>('table');
  const [tableRef, setTableRef] = useState<string | undefined>();
  const [sql, setSql] = useState('');
  const [limit, setLimit] = useState<number | null>(5000);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const selected = useMemo(
    () => connectors.find((item) => item.id === connectorId),
    [connectors, connectorId],
  );
  const isHttpApi = selected?.type === 'http_api';
  const isDatabase = selected?.type === 'mysql' || selected?.type === 'postgresql';
  const isRemote = isRemoteConnectorType(selected?.type);
  const tableLabel = isRemote ? (selected?.type === 'google_sheets' ? '工作表' : '数据表') : '数据表';

  const loadRemoteTables = useCallback(async (id: string, type?: string) => {
    if (type === 'http_api') {
      setRemoteTables([]);
      return;
    }
    setLoadingTables(true);
    setLoadError(null);
    try {
      const list = await biCenterApi.remoteTables(id);
      const options: RemoteTableOption[] = (list ?? [])
        .filter((item) => item && item.name)
        .map((item: any) => ({ id: item.id ? String(item.id) : undefined, name: String(item.name), type: item.type }));
      setRemoteTables(options);
      if (options.length === 1) setTableRef(options[0].id || options[0].name);
    } catch (e) {
      setRemoteTables([]);
      setLoadError(errorText(e, isRemoteConnectorType(type)
        ? '读取数据表列表失败，请检查数据源凭证与权限后重试'
        : '读取数据表列表失败，可改用自定义 SQL 导入'));
    } finally {
      setLoadingTables(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setLoadError(null);
    setName('');
    setDescription('');
    setSql('');
    setTableRef(undefined);
    setLimit(5000);
    setMode('table');
    setConnectorId(initialConnectorId);
    biCenterApi.listConnectors()
      .then((list) => {
        setConnectors(list);
        const current = initialConnectorId ?? list[0]?.id;
        setConnectorId(current);
        const found = list.find((item) => item.id === current);
        if (current) void loadRemoteTables(current, found?.type);
      })
      .catch((e) => setLoadError(errorText(e, '数据源列表加载失败')));
  }, [open, initialConnectorId, loadRemoteTables]);

  const handleConnectorChange = (id: string) => {
    setConnectorId(id);
    setTableRef(undefined);
    setRemoteTables([]);
    setMode('table');
    const found = connectors.find((item) => item.id === id);
    void loadRemoteTables(id, found?.type);
  };

  const submit = async () => {
    if (!connectorId) {
      message.warning('请选择数据源');
      return;
    }
    if (!isHttpApi) {
      if (mode === 'table' && !tableRef) {
        message.warning(`请选择要导入的${tableLabel}`);
        return;
      }
      if (mode === 'sql' && !sql.trim()) {
        message.warning('请填写只读 SQL 查询语句');
        return;
      }
    }
    setSubmitting(true);
    try {
      const payload: any = {
        connectorId,
        name: name.trim() || undefined,
        description: description.trim() || undefined,
        limit: limit || undefined,
      };
      if (!isHttpApi) {
        if (mode === 'sql') {
          payload.sql = sql.trim();
        } else {
          const picked = remoteTables.find((item) => (item.id || item.name) === tableRef);
          payload.tableName = picked?.name ?? tableRef;
          // 远程平台优先用平台表 ID 精确定位（Google 表格 / Notion / 飞书等同名表也能区分）
          if (picked?.id) payload.tableId = picked.id;
        }
      }
      const table = await biCenterApi.importTable(payload);
      message.success(`已导入数据集「${table.name}」，共 ${table.rowCount} 行`);
      onImported(table);
    } catch (e) {
      message.error(errorText(e, '导入数据集失败'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      title="从数据源导入数据集"
      width={560}
      okText="开始导入"
      cancelText="取消"
      confirmLoading={submitting}
      onOk={submit}
      onCancel={() => { if (!submitting) onClose(); }}
      destroyOnClose
      maskClosable={false}
    >
      <div className="bic-form-stack" style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 4 }}>
        {loadError && <Alert type="warning" showIcon message={loadError} />}
        <div className="bic-form-row">
          <label className="bic-form-label">数据源</label>
          <Select
            value={connectorId}
            placeholder="请选择数据源"
            onChange={handleConnectorChange}
            options={connectors.map((item) => ({
              value: item.id,
              label: `${item.name}（${CONNECTOR_TYPE_META[item.type]?.label ?? item.type}）`,
            }))}
          />
        </div>
        <div className="bic-form-row">
          <label className="bic-form-label">导入方式</label>
          {isHttpApi ? (
            <div className="bic-inline-note">将请求该 API 地址，并自动识别返回 JSON 中的记录数组作为数据行（最多 50000 行）。</div>
          ) : isRemote ? (
            <div className="bic-inline-note">
              将从{CONNECTOR_TYPE_META[selected?.type ?? '']?.label ?? '在线文档'}读取所选数据表的记录作为数据集（最多 50000 行），导入后可随时手动或定时刷新。
            </div>
          ) : (
            <Radio.Group
              value={mode}
              onChange={(e) => setMode(e.target.value)}
              optionType="button"
              buttonStyle="solid"
              size="small"
              options={[
                { label: '选择数据表', value: 'table' },
                { label: '自定义 SQL', value: 'sql' },
              ]}
            />
          )}
        </div>
        {!isHttpApi && mode === 'table' && (
          <div className="bic-form-row">
            <label className="bic-form-label">{tableLabel}</label>
            <Select
              showSearch
              value={tableRef}
              loading={loadingTables}
              placeholder={`请选择要导入的${tableLabel}`}
              onChange={setTableRef}
              optionFilterProp="label"
              options={remoteTables.map((item) => ({ value: item.id || item.name, label: item.name }))}
              notFoundContent={loadingTables ? '读取中...' : `未读取到${tableLabel}`}
            />
          </div>
        )}
        {isDatabase && mode === 'sql' && (
          <div className="bic-form-row">
            <label className="bic-form-label">查询 SQL</label>
            <Input.TextArea
              value={sql}
              onChange={(e) => setSql(e.target.value)}
              rows={4}
              placeholder="仅支持单条只读 SELECT / WITH 查询，例如：SELECT * FROM orders WHERE created_at >= '2026-01-01'"
              className="bic-mono"
            />
          </div>
        )}
        <div className="bic-form-grid-2">
          <div className="bic-form-row">
            <label className="bic-form-label">数据集名称</label>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="留空则使用表名 / 自动命名"
              maxLength={80}
            />
          </div>
          <div className="bic-form-row">
            <label className="bic-form-label">最多导入行数</label>
            <InputNumber
              value={limit}
              onChange={(v) => setLimit(v)}
              min={1}
              max={50000}
              step={500}
              style={{ width: '100%' }}
            />
          </div>
        </div>
        <div className="bic-form-row">
          <label className="bic-form-label">说明</label>
          <Input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="可选：描述该数据集的业务含义"
            maxLength={200}
          />
        </div>
      </div>
    </Modal>
  );
}
