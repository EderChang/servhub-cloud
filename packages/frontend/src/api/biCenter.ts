// BI 中心（DataEase 风格）接口封装
import { request } from './client';
import type {
  AiInsightResult,
  BoardDetail,
  BoardSummary,
  ChartDetail,
  ChartSummary,
  ConnectorItem,
  FieldMeta,
  PublicSharePayload,
  QueryInput,
  QueryResult,
  ShareItem,
  TableDetail,
  TableSummary,
  TemplateItem,
  WorkbenchOverview,
} from '../pages/bi-center/types';

const BASE = '/bi-center';
/** 看板/图表批量取数时静默失败，避免多组件同时弹错误 toast（错误由组件内展示） */
const SILENT = { headers: { 'X-Silent-Error': '1' } };

export const biCenterApi = {
  // ── 工作台 ───────────────────────────────────────────────
  overview: () => request<WorkbenchOverview>({ method: 'GET', url: `${BASE}/overview` }),
  touchVisit: (data: { resourceType: string; resourceId: string; favorite?: boolean }) =>
    request({ method: 'POST', url: `${BASE}/visits`, data }),
  templates: () => request<TemplateItem[]>({ method: 'GET', url: `${BASE}/templates` }),
  applyTemplate: (key: string) =>
    request<{ boardId: string; tableId: string }>({ method: 'POST', url: `${BASE}/templates/${key}/apply` }),

  // ── 数据源 ───────────────────────────────────────────────
  listConnectors: () => request<ConnectorItem[]>({ method: 'GET', url: `${BASE}/connectors` }),
  createConnector: (data: any) => request<ConnectorItem>({ method: 'POST', url: `${BASE}/connectors`, data }),
  updateConnector: (id: string, data: any) =>
    request<ConnectorItem>({ method: 'PATCH', url: `${BASE}/connectors/${id}`, data }),
  deleteConnector: (id: string) => request({ method: 'DELETE', url: `${BASE}/connectors/${id}` }),
  testConnector: (id: string) =>
    request<{ ok: boolean; message: string; latencyMs: number; connector: ConnectorItem }>({
      method: 'POST',
      url: `${BASE}/connectors/${id}/test`,
    }),
  remoteTables: (id: string) =>
    request<Array<{ id?: string; name: string; type?: string }>>({ method: 'GET', url: `${BASE}/connectors/${id}/tables` }),

  // ── 数据集 ───────────────────────────────────────────────
  listTables: (search?: string) =>
    request<TableSummary[]>({ method: 'GET', url: `${BASE}/tables`, params: { search } }),
  getTable: (id: string) => request<TableDetail>({ method: 'GET', url: `${BASE}/tables/${id}` }),
  uploadTable: (file: File, meta?: { name?: string; description?: string }) => {
    const form = new FormData();
    form.append('file', file);
    if (meta?.name) form.append('name', meta.name);
    if (meta?.description) form.append('description', meta.description);
    return request<TableDetail>({
      method: 'POST',
      url: `${BASE}/tables/upload`,
      data: form,
      timeout: 180_000,
    });
  },
  importTable: (data: { connectorId: string; name?: string; description?: string; tableId?: string; tableName?: string; sql?: string; limit?: number }) =>
    request<TableDetail>({ method: 'POST', url: `${BASE}/tables/import`, data, timeout: 180_000 }),
  refreshTable: (id: string) =>
    request<TableDetail & { refreshedAt?: string; addedFields?: string[]; hiddenFields?: string[] }>({
      method: 'POST',
      url: `${BASE}/tables/${id}/refresh`,
      timeout: 180_000,
    }),
  updateTable: (id: string, data: { name?: string; description?: string; syncIntervalMinutes?: number | null }) =>
    request<TableDetail>({ method: 'PATCH', url: `${BASE}/tables/${id}`, data }),
  deleteTable: (id: string) => request({ method: 'DELETE', url: `${BASE}/tables/${id}` }),
  previewTable: (id: string, params: { page?: number; pageSize?: number; search?: string }) =>
    request<{ fields: FieldMeta[]; rows: Array<Record<string, any>>; total: number; page: number; pageSize: number; totalRows: number }>({
      method: 'GET',
      url: `${BASE}/tables/${id}/rows`,
      params,
    }),
  exportTable: (id: string) =>
    request<Blob>({ method: 'GET', url: `${BASE}/tables/${id}/export`, responseType: 'blob', timeout: 120_000 }),
  addCalculatedField: (
    tableId: string,
    data: { displayName: string; expression: string; dataType?: string; role?: string; format?: string | null },
  ) => request<FieldMeta>({ method: 'POST', url: `${BASE}/tables/${tableId}/fields`, data }),
  validateExpression: (tableId: string, expression: string) =>
    request<{ valid: boolean; error?: string; referenced?: string[]; previewValues?: any[] }>({
      method: 'POST',
      url: `${BASE}/tables/${tableId}/fields/validate`,
      data: { expression },
      ...SILENT,
    }),
  updateField: (
    tableId: string,
    fieldId: string,
    data: { displayName?: string; role?: string; visible?: boolean; format?: string | null; dataType?: string; expression?: string },
  ) => request<FieldMeta>({ method: 'PATCH', url: `${BASE}/tables/${tableId}/fields/${fieldId}`, data }),
  deleteField: (tableId: string, fieldId: string) =>
    request({ method: 'DELETE', url: `${BASE}/tables/${tableId}/fields/${fieldId}` }),

  // ── 查询引擎 ─────────────────────────────────────────────
  query: (query: QueryInput) =>
    request<QueryResult>({ method: 'POST', url: `${BASE}/query`, data: query, ...SILENT }),
  validateMeasureFormula: (tableId: string, formula: string) =>
    request<{ valid: boolean; error?: string; referenced?: string[]; refs?: Array<{ field: string; agg: string }> }>({
      method: 'POST',
      url: `${BASE}/query/validate-measure`,
      data: { tableId, formula },
      ...SILENT,
    }),

  // ── 图表 ────────────────────────────────────────────────
  listCharts: (params?: { search?: string; tableId?: string }) =>
    request<ChartSummary[]>({ method: 'GET', url: `${BASE}/charts`, params }),
  getChart: (id: string) => request<ChartDetail>({ method: 'GET', url: `${BASE}/charts/${id}` }),
  createChart: (data: { name: string; tableId: string; chartType: string; description?: string; config?: any }) =>
    request<ChartSummary & { config: any }>({ method: 'POST', url: `${BASE}/charts`, data }),
  updateChart: (id: string, data: { name?: string; description?: string; chartType?: string; config?: any }) =>
    request<ChartSummary & { config: any }>({ method: 'PATCH', url: `${BASE}/charts/${id}`, data }),
  deleteChart: (id: string) => request({ method: 'DELETE', url: `${BASE}/charts/${id}` }),
  duplicateChart: (id: string) => request<ChartSummary>({ method: 'POST', url: `${BASE}/charts/${id}/duplicate` }),
  chartData: (id: string) =>
    request<{ chartId: string; chartType: string; style: Record<string, any>; result: QueryResult }>({
      method: 'POST',
      url: `${BASE}/charts/${id}/data`,
      ...SILENT,
    }),
  exportChart: (id: string) =>
    request<Blob>({ method: 'GET', url: `${BASE}/charts/${id}/export`, responseType: 'blob', timeout: 120_000 }),

  // ── 仪表板 / 大屏 ────────────────────────────────────────
  listBoards: (params?: { kind?: string; search?: string }) =>
    request<BoardSummary[]>({ method: 'GET', url: `${BASE}/boards`, params }),
  getBoard: (id: string) => request<BoardDetail>({ method: 'GET', url: `${BASE}/boards/${id}` }),
  createBoard: (data: { name: string; kind?: string; width?: number; height?: number; theme?: string; description?: string }) =>
    request<BoardDetail>({ method: 'POST', url: `${BASE}/boards`, data }),
  updateBoard: (id: string, data: any) =>
    request<BoardDetail>({ method: 'PATCH', url: `${BASE}/boards/${id}`, data }),
  deleteBoard: (id: string) => request({ method: 'DELETE', url: `${BASE}/boards/${id}` }),
  publishBoard: (id: string) => request<BoardDetail>({ method: 'POST', url: `${BASE}/boards/${id}/publish` }),
  restoreBoard: (id: string) =>
    request<BoardDetail>({ method: 'POST', url: `${BASE}/boards/${id}/restore-published` }),
  duplicateBoard: (id: string) => request<BoardDetail>({ method: 'POST', url: `${BASE}/boards/${id}/duplicate` }),

  // ── 分享 ────────────────────────────────────────────────
  listShares: () => request<ShareItem[]>({ method: 'GET', url: `${BASE}/shares` }),
  createShare: (data: { boardId: string; password?: string; expireAt?: string }) =>
    request<ShareItem>({ method: 'POST', url: `${BASE}/shares`, data }),
  updateShare: (id: string, data: { enabled?: boolean; password?: string | null; expireAt?: string | null }) =>
    request<ShareItem>({ method: 'PATCH', url: `${BASE}/shares/${id}`, data }),
  deleteShare: (id: string) => request({ method: 'DELETE', url: `${BASE}/shares/${id}` }),

  // ── 公开分享访问 ─────────────────────────────────────────
  publicAccess: (token: string, password?: string) =>
    request<PublicSharePayload>({
      method: 'GET',
      url: `${BASE}/public/shares/${token}`,
      params: password ? { password } : undefined,
      ...SILENT,
    }),
  publicQuery: (token: string, password: string | undefined, query: QueryInput) =>
    request<QueryResult>({
      method: 'POST',
      url: `${BASE}/public/shares/${token}/query`,
      data: { password, query },
      ...SILENT,
    }),
  publicAi: (token: string, password: string | undefined, data: { tableId: string; question?: string }) =>
    request<AiInsightResult>({
      method: 'POST',
      url: `${BASE}/public/shares/${token}/ai`,
      data: { password, ...data },
      ...SILENT,
    }),

  // ── 智能体（数据洞察） ────────────────────────────────────
  aiInsight: (data: { tableId: string; question?: string }) =>
    request<AiInsightResult>({ method: 'POST', url: `${BASE}/ai/insight`, data, timeout: 120_000, ...SILENT }),
};

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function errorText(error: any, fallback = '操作失败'): string {
  return error?.response?.data?.error?.message
    || error?.message
    || fallback;
}
