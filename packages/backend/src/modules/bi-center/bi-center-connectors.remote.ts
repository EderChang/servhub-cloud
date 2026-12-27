import { BadRequestException } from '@nestjs/common';

/**
 * BI 中心 · 在线文档 / 多维表格数据源（国内 + 国际版）
 * 支持：飞书多维表格、钉钉 AI 表格、腾讯文档智能表格、企业微信智能表格、WPS 多维表格（金山文档 ksheet），
 *      国际版 Lark 多维表格、Notion Database、Airtable、Google Sheets、Microsoft Excel Online（Graph）。
 * 说明：所有配置中的密钥字段会由连接器服务统一加密后再落库；此处只负责参数校验与远端 API 调用。
 */

export const REMOTE_CONNECTOR_TYPES = [
  'feishu_bitable',
  'dingtalk_notable',
  'tencent_docs',
  'wecom_doc',
  'wps_bitable',
  'lark_bitable',
  'notion',
  'airtable',
  'google_sheets',
  'ms_excel',
] as const;
export type RemoteConnectorType = (typeof REMOTE_CONNECTOR_TYPES)[number];

/** 各平台需要加密存储的密钥字段 */
export const REMOTE_SECRET_FIELDS: Record<string, string[]> = {
  feishu_bitable: ['appSecret'],
  lark_bitable: ['appSecret'],
  dingtalk_notable: ['appSecret'],
  tencent_docs: ['accessToken'],
  wecom_doc: ['corpSecret'],
  wps_bitable: ['accessToken'],
  notion: ['token'],
  airtable: ['token'],
  google_sheets: ['apiKey', 'accessToken'],
  ms_excel: ['clientSecret'],
};

/** 各平台默认开放平台地址（支持在配置中填写 apiBase 覆盖，便于代理或私有化网关） */
export const REMOTE_DEFAULT_BASE: Record<string, string> = {
  feishu_bitable: 'https://open.feishu.cn',
  lark_bitable: 'https://open.larksuite.com',
  dingtalk_notable: 'https://api.dingtalk.com',
  tencent_docs: 'https://docs.qq.com',
  wecom_doc: 'https://qyapi.weixin.qq.com',
  wps_bitable: 'https://developer.kdocs.cn',
  notion: 'https://api.notion.com',
  airtable: 'https://api.airtable.com',
  google_sheets: 'https://sheets.googleapis.com',
  ms_excel: 'https://graph.microsoft.com/v1.0',
};

export const REMOTE_TYPE_LABELS: Record<string, string> = {
  feishu_bitable: '飞书多维表格',
  dingtalk_notable: '钉钉 AI 表格',
  tencent_docs: '腾讯文档智能表格',
  wecom_doc: '企业微信智能表格',
  wps_bitable: 'WPS 多维表格',
  lark_bitable: 'Lark 多维表格（国际版）',
  notion: 'Notion Database',
  airtable: 'Airtable',
  google_sheets: 'Google Sheets',
  ms_excel: 'Microsoft Excel Online',
};

export function isRemoteConnectorType(type: string): type is RemoteConnectorType {
  return (REMOTE_CONNECTOR_TYPES as readonly string[]).includes(type);
}

export interface RemoteTableRef {
  id: string;
  name: string;
  type?: string;
}

const MAX_REMOTE_ROWS = 50000;

/** 去除首尾空格、末尾斜杠 */
function trimText(value: any): string {
  return String(value ?? '').trim();
}

function normalizeBase(value: any, fallback: string): string {
  const raw = trimText(value) || fallback;
  if (!/^https?:\/\//i.test(raw)) throw new BadRequestException('API 地址需以 http:// 或 https:// 开头');
  return raw.replace(/\/+$/, '');
}

/** 从粘贴的链接中提取标识（未匹配时原样返回，去掉查询串） */
function extractId(value: any, patterns: RegExp[]): string {
  const raw = trimText(value);
  for (const pattern of patterns) {
    const match = raw.match(pattern);
    if (match && match[1]) return match[1];
  }
  return raw.replace(/[?#].*$/, '').replace(/\/+$/, '');
}

function cleanError(error: any): string {
  const raw = String(error?.message ?? error ?? '未知错误');
  if (/aborted|timeout/i.test(raw)) return '请求超时，请检查网络或 API 地址';
  return raw.replace(/\s+/g, ' ').slice(0, 300);
}

function extractMessage(data: any, status: number): string {
  if (!data || typeof data !== 'object') return `HTTP ${status}`;
  const candidates = [
    data.msg,
    data.message,
    data.errmsg,
    data.error_msg,
    data.error_description,
    data.error?.message,
    typeof data.error === 'string' ? data.error : '',
  ];
  const found = candidates.find((item) => typeof item === 'string' && item.trim());
  if (found) return String(found).slice(0, 200);
  if (data.code !== undefined) return `错误码 ${data.code}`;
  return `HTTP ${status}`;
}

interface HttpJsonOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: any;
}

/** 统一的 JSON 请求封装：超时 15s、错误信息尽量透出平台原始提示 */
async function requestJson<T = any>(url: string, options: HttpJsonOptions, label: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: options.method ?? 'GET',
      headers: options.headers,
      body: options.body,
      signal: AbortSignal.timeout(15000),
      redirect: 'follow',
    });
  } catch (error) {
    throw new BadRequestException(`${label}请求失败：${cleanError(error)}`);
  }
  const text = await response.text();
  let data: any = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text.slice(0, 200) };
    }
  }
  if (!response.ok) {
    throw new BadRequestException(`${label}失败：${extractMessage(data, response.status)}`);
  }
  return data as T;
}

function jsonHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return { 'Content-Type': 'application/json; charset=utf-8', ...extra };
}

/** 把各平台复杂的单元格值（文本数组、选项、人员、附件、链接等）压平成可入库的标量 */
export function flattenRemoteValue(value: any, depth = 0): any {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Date) return value.toISOString();
  if (depth > 4) return '';
  if (Array.isArray(value)) {
    const parts = value
      .map((item) => flattenRemoteValue(item, depth + 1))
      .filter((item) => item !== '' && item !== null && item !== undefined);
    return parts.join(', ');
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, any>;
    // 文本 / 链接 / 选项 / 人员 / 附件等结构
    if (typeof obj.text === 'string' && obj.text.trim()) {
      const link = obj.link || obj.url;
      return link && typeof link === 'string' && link !== obj.text ? `${obj.text} (${link})` : obj.text;
    }
    if (typeof obj.name === 'string' && obj.name.trim()) return obj.name;
    if (typeof obj.title === 'string' && obj.title.trim()) return obj.title;
    if (typeof obj.label === 'string' && obj.label.trim()) return obj.label;
    if (obj.value !== undefined && (typeof obj.value !== 'object' || obj.value === null)) return obj.value;
    if (typeof obj.link === 'string') return obj.link;
    if (typeof obj.url === 'string') return obj.url;
    try {
      return JSON.stringify(obj);
    } catch {
      return '';
    }
  }
  return String(value);
}

function flattenFieldsObject(fields: any): Record<string, any> {
  const result: Record<string, any> = {};
  if (fields && typeof fields === 'object' && !Array.isArray(fields)) {
    for (const [key, value] of Object.entries(fields)) {
      result[String(key).trim()] = flattenRemoteValue(value);
    }
  }
  return result;
}

// ─────────────────────────────────────────────────────────────
// 平台鉴权
// ─────────────────────────────────────────────────────────────

async function feishuAccessToken(base: string, appId: string, appSecret: string, platform: string): Promise<string> {
  const data = await requestJson(
    `${base}/open-apis/auth/v3/tenant_access_token/internal`,
    { method: 'POST', headers: jsonHeaders(), body: JSON.stringify({ app_id: appId, app_secret: appSecret }) },
    `${platform}鉴权`,
  );
  if (Number(data.code) !== 0 || !data.tenant_access_token) {
    throw new BadRequestException(`${platform}鉴权失败：${data.msg || `错误码 ${data.code}`}`);
  }
  return String(data.tenant_access_token);
}

function assertFeishu(data: any, label: string) {
  if (Number(data?.code) !== 0) {
    throw new BadRequestException(`${label}失败：${data?.msg || `错误码 ${data?.code}`}`);
  }
}

async function dingtalkAccessToken(base: string, appKey: string, appSecret: string): Promise<string> {
  const data = await requestJson(
    `${base}/v1.0/oauth2/accessToken`,
    { method: 'POST', headers: jsonHeaders(), body: JSON.stringify({ appKey, appSecret }) },
    '钉钉鉴权',
  );
  if (!data.accessToken) throw new BadRequestException(`钉钉鉴权失败：${extractMessage(data, 200)}`);
  return String(data.accessToken);
}

function assertDingtalkOk(data: any, label: string) {
  // 钉钉新版 OpenAPI 成功时返回业务 JSON；失败时 HTTP 非 2xx 已在上层抛出，部分场景会返回 code + message
  if (data && typeof data === 'object' && data.code && data.success === false) {
    throw new BadRequestException(`${label}失败：${data.message || data.code}`);
  }
}

async function tencentHeaders(config: any): Promise<Record<string, string>> {
  return {
    'Access-Token': config.accessToken,
    'Client-Id': config.clientId,
    'Open-Id': config.openId,
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
}

function assertTencentOk(data: any, label: string) {
  if (Number(data?.ret) !== 0) {
    throw new BadRequestException(`${label}失败：${data?.msg || `错误码 ${data?.ret}`}${data?.ret !== undefined ? `（${data.ret}）` : ''}`);
  }
}

async function wecomAccessToken(base: string, corpId: string, corpSecret: string): Promise<string> {
  const data = await requestJson(
    `${base}/cgi-bin/gettoken?corpid=${encodeURIComponent(corpId)}&corpsecret=${encodeURIComponent(corpSecret)}`,
    { method: 'GET' },
    '企业微信鉴权',
  );
  if (Number(data.errcode) !== 0 || !data.access_token) {
    throw new BadRequestException(`企业微信鉴权失败：${data.errmsg || `errcode ${data.errcode}`}`);
  }
  return String(data.access_token);
}

function assertWecomOk(data: any, label: string) {
  if (Number(data?.errcode) !== 0) {
    throw new BadRequestException(`${label}失败：${data?.errmsg || `errcode ${data?.errcode}`}${data?.errcode !== undefined ? `（${data.errcode}）` : ''}`);
  }
}

async function kdocsTokenFromFile(base: string, fileToken: string, accessToken: string): Promise<void> {
  // kdocs 不需要换取 token，仅做参数占位；实际鉴权通过 access_token 查询参数传递
  void base; void fileToken; void accessToken;
}

async function wpsAccessToken(_base: string, accessToken: string): Promise<string> {
  return accessToken;
}

function assertKdocsOk(data: any, label: string) {
  if (Number(data?.code) !== 0) {
    const msg = data?.msg || data?.message || `code ${data?.code}`;
    throw new BadRequestException(`${label}失败：${msg}`);
  }
}

async function msAccessToken(loginBase: string, tenantId: string, clientId: string, clientSecret: string): Promise<string> {
  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    scope: 'https://graph.microsoft.com/.default',
    grant_type: 'client_credentials',
  }).toString();
  const data = await requestJson(
    `${loginBase}/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`,
    { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body },
    'Microsoft 登录鉴权',
  );
  if (!data.access_token) throw new BadRequestException(`Microsoft 登录鉴权失败：${extractMessage(data, 200)}`);
  return String(data.access_token);
}

// ─────────────────────────────────────────────────────────────
// 配置构建与脱敏
// ─────────────────────────────────────────────────────────────

const SECRET_MASK = '******';

function resolveSecret(
  raw: Record<string, any>,
  existing: Record<string, any> | undefined,
  key: string,
  label: string,
  required = true,
): string {
  const input = raw?.[key];
  let value: string;
  if (typeof input === 'string' && input !== '' && input !== SECRET_MASK) value = input;
  else value = String(existing?.[key] ?? '');
  if (required && !value) throw new BadRequestException(`请填写${label}`);
  return value;
}

/** 校验并构建在线文档类数据源配置（existing 用于编辑时保留未改动的密钥） */
export function buildRemoteConfig(type: RemoteConnectorType, raw: any, existing?: Record<string, any>): Record<string, any> {
  const input = raw && typeof raw === 'object' ? raw : {};
  const prev = existing && typeof existing === 'object' ? existing : undefined;
  const base = normalizeBase(input.apiBase, REMOTE_DEFAULT_BASE[type]);

  switch (type) {
    case 'feishu_bitable':
    case 'lark_bitable': {
      const appId = trimText(input.appId ?? prev?.appId);
      if (!appId) throw new BadRequestException('请填写 App ID');
      const appSecret = resolveSecret(input, prev, 'appSecret', 'App Secret');
      const appToken = extractId(input.appToken ?? prev?.appToken, [/\/base\/([A-Za-z0-9]+)/]);
      if (!appToken) throw new BadRequestException('请填写多维表格 App Token（多维表格链接 /base/ 后面的那串字符）');
      return { appId, appSecret, appToken, apiBase: base };
    }
    case 'dingtalk_notable': {
      const appKey = trimText(input.appKey ?? prev?.appKey);
      if (!appKey) throw new BadRequestException('请填写 AppKey');
      const appSecret = resolveSecret(input, prev, 'appSecret', 'AppSecret');
      const baseId = trimText(input.baseId ?? prev?.baseId);
      if (!baseId) throw new BadRequestException('请填写 AI 表格 ID（baseId）');
      const operatorId = trimText(input.operatorId ?? prev?.operatorId);
      if (!operatorId) throw new BadRequestException('请填写操作人 unionId（operatorId）');
      return { appKey, appSecret, baseId, operatorId, apiBase: base };
    }
    case 'tencent_docs': {
      const clientId = trimText(input.clientId ?? prev?.clientId);
      if (!clientId) throw new BadRequestException('请填写 Client ID');
      const openId = trimText(input.openId ?? prev?.openId);
      if (!openId) throw new BadRequestException('请填写 Open ID');
      const accessToken = resolveSecret(input, prev, 'accessToken', 'Access Token');
      const fileId = extractId(input.fileId ?? prev?.fileId, [/\/smartsheet\/([^/?#]+)/, /\/sheet\/([^/?#]+)/]);
      if (!fileId) throw new BadRequestException('请填写智能表格文档 ID（fileID）');
      return { clientId, openId, accessToken, fileId, apiBase: base };
    }
    case 'wecom_doc': {
      const corpId = trimText(input.corpId ?? prev?.corpId);
      if (!corpId) throw new BadRequestException('请填写企业 ID（corpid）');
      const corpSecret = resolveSecret(input, prev, 'corpSecret', '应用 Secret');
      const docId = trimText(input.docId ?? prev?.docId);
      if (!docId) throw new BadRequestException('请填写智能表格 docid');
      return { corpId, corpSecret, docId, apiBase: base };
    }
    case 'wps_bitable': {
      const accessToken = resolveSecret(input, prev, 'accessToken', 'Access Token');
      const fileToken = extractId(input.fileToken ?? prev?.fileToken, [/\/ksheet\/([^/?#]+)/, /\/sheet\/([^/?#]+)/]);
      if (!fileToken) throw new BadRequestException('请填写金山文档智能表格 file_token');
      return { accessToken, fileToken, apiBase: base };
    }
    case 'notion': {
      const token = resolveSecret(input, prev, 'token', ' Integration Token');
      return { token, apiBase: base };
    }
    case 'airtable': {
      const token = resolveSecret(input, prev, 'token', ' Personal Access Token');
      const baseId = extractId(input.baseId ?? prev?.baseId, [/airtable\.com\/(app[A-Za-z0-9]+)/]);
      if (!baseId) throw new BadRequestException('请填写 Base ID（如 appXXXXXXXXXXXXXX）');
      return { token, baseId, apiBase: base };
    }
    case 'google_sheets': {
      const spreadsheetId = extractId(input.spreadsheetId ?? prev?.spreadsheetId, [/\/spreadsheets\/d\/([A-Za-z0-9_-]+)/]);
      if (!spreadsheetId) throw new BadRequestException('请填写 Google 表格 Spreadsheet ID');
      const apiKey = resolveSecret(input, prev, 'apiKey', 'API Key', false);
      const accessToken = resolveSecret(input, prev, 'accessToken', 'OAuth Access Token', false);
      if (!apiKey && !accessToken) throw new BadRequestException('API Key 与 OAuth Access Token 至少填写一项');
      return { spreadsheetId, apiKey, accessToken, apiBase: base };
    }
    case 'ms_excel': {
      const tenantId = trimText(input.tenantId ?? prev?.tenantId);
      if (!tenantId) throw new BadRequestException('请填写 Tenant ID（目录 ID）');
      const clientId = trimText(input.clientId ?? prev?.clientId);
      if (!clientId) throw new BadRequestException('请填写 Client ID（应用 ID）');
      const clientSecret = resolveSecret(input, prev, 'clientSecret', 'Client Secret');
      const driveId = trimText(input.driveId ?? prev?.driveId);
      if (!driveId) throw new BadRequestException('请填写 Drive ID（OneDrive / SharePoint 驱动器 ID）');
      const itemId = trimText(input.itemId ?? prev?.itemId);
      if (!itemId) throw new BadRequestException('请填写 Excel 文件的 DriveItem ID');
      const loginBase = normalizeBase(input.loginBase, 'https://login.microsoftonline.com');
      return { tenantId, clientId, clientSecret, driveId, itemId, apiBase: base, loginBase };
    }
    default:
      throw new BadRequestException('不支持的在线文档数据源类型');
  }
}

/** 返回给前端的脱敏配置 */
export function sanitizeRemoteConfig(type: string, config: Record<string, any> | null | undefined) {
  const cfg = config && typeof config === 'object' ? config : {};
  const result: Record<string, any> = { apiBase: cfg.apiBase ?? REMOTE_DEFAULT_BASE[type] ?? '' };
  const nonSecretKeys: Record<string, string[]> = {
    feishu_bitable: ['appId', 'appToken'],
    lark_bitable: ['appId', 'appToken'],
    dingtalk_notable: ['appKey', 'baseId', 'operatorId'],
    tencent_docs: ['clientId', 'openId', 'fileId'],
    wecom_doc: ['corpId', 'docId'],
    wps_bitable: ['fileToken'],
    notion: [],
    airtable: ['baseId'],
    google_sheets: ['spreadsheetId'],
    ms_excel: ['tenantId', 'clientId', 'driveId', 'itemId', 'loginBase'],
  };
  for (const key of nonSecretKeys[type] ?? []) result[key] = cfg[key] ?? '';
  const secretFields = REMOTE_SECRET_FIELDS[type] ?? [];
  for (const key of secretFields) {
    const flag = `has${key.charAt(0).toUpperCase()}${key.slice(1)}`;
    result[flag] = Boolean(cfg[key]);
  }
  if (type === 'google_sheets') result.hasCredential = Boolean(cfg.apiKey || cfg.accessToken);
  return result;
}

// ─────────────────────────────────────────────────────────────
// 各平台实现：test / listTables / fetchRows
// ─────────────────────────────────────────────────────────────

interface RemoteContext {
  type: RemoteConnectorType;
  config: Record<string, any>;
  /** 解密后的配置（含明文密钥） */
  cfg: Record<string, any>;
}

async function listFeishuTables(base: string, token: string, appToken: string): Promise<RemoteTableRef[]> {
  const tables: RemoteTableRef[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 20; page += 1) {
    const query = new URLSearchParams({ page_size: '100' });
    if (pageToken) query.set('page_token', pageToken);
    const data = await requestJson(
      `${base}/open-apis/bitable/v1/apps/${encodeURIComponent(appToken)}/tables?${query.toString()}`,
      { headers: { Authorization: `Bearer ${token}` } },
      '读取飞书多维表格数据表',
    );
    assertFeishu(data, '读取飞书多维表格数据表');
    const items = data?.data?.items ?? [];
    for (const item of items) {
      if (item?.table_id) tables.push({ id: String(item.table_id), name: String(item.name || item.table_id) });
    }
    if (!data?.data?.has_more || !data?.data?.page_token) break;
    pageToken = String(data.data.page_token);
  }
  return tables;
}

async function fetchFeishuRows(base: string, token: string, appToken: string, tableId: string, limit: number): Promise<Record<string, any>[]> {
  const rows: Record<string, any>[] = [];
  let pageToken: string | undefined;
  while (rows.length < limit) {
    const query = new URLSearchParams({ page_size: String(Math.min(500, limit - rows.length)) });
    if (pageToken) query.set('page_token', pageToken);
    const data = await requestJson(
      `${base}/open-apis/bitable/v1/apps/${encodeURIComponent(appToken)}/tables/${encodeURIComponent(tableId)}/records?${query.toString()}`,
      { headers: { Authorization: `Bearer ${token}` } },
      '读取飞书多维表格记录',
    );
    assertFeishu(data, '读取飞书多维表格记录');
    const items = data?.data?.items ?? [];
    for (const item of items) rows.push(flattenFieldsObject(item?.fields));
    if (!data?.data?.has_more || !data?.data?.page_token || items.length === 0) break;
    pageToken = String(data.data.page_token);
  }
  return rows.slice(0, limit);
}

async function listFeishuContext(ctx: RemoteContext): Promise<RemoteTableRef[]> {
  const base = ctx.cfg.apiBase;
  const token = await feishuAccessToken(base, ctx.cfg.appId, ctx.cfg.appSecret, REMOTE_TYPE_LABELS[ctx.type]);
  return listFeishuTables(base, token, ctx.cfg.appToken);
}

async function listDingtalkTables(ctx: RemoteContext): Promise<RemoteTableRef[]> {
  const base = ctx.cfg.apiBase;
  const token = await dingtalkAccessToken(base, ctx.cfg.appKey, ctx.cfg.appSecret);
  const data = await requestJson(
    `${base}/v1.0/notable/bases/${encodeURIComponent(ctx.cfg.baseId)}/sheets?operatorId=${encodeURIComponent(ctx.cfg.operatorId)}`,
    { headers: { 'x-acs-dingtalk-access-token': token } },
    '读取钉钉 AI 表格数据表',
  );
  assertDingtalkOk(data, '读取钉钉 AI 表格数据表');
  const list = data?.value ?? data?.sheets ?? [];
  return (Array.isArray(list) ? list : [])
    .filter((item: any) => item && (item.id || item.sheetId))
    .map((item: any) => ({ id: String(item.id ?? item.sheetId), name: String(item.name ?? item.title ?? item.id) }));
}

async function fetchDingtalkRows(ctx: RemoteContext, sheetId: string, limit: number): Promise<Record<string, any>[]> {
  const base = ctx.cfg.apiBase;
  const token = await dingtalkAccessToken(base, ctx.cfg.appKey, ctx.cfg.appSecret);
  const rows: Record<string, any>[] = [];
  let nextToken: string | undefined;
  while (rows.length < limit) {
    const body: Record<string, any> = { maxResults: Math.min(100, limit - rows.length) };
    if (nextToken) body.nextToken = nextToken;
    const data = await requestJson(
      `${base}/v1.0/notable/bases/${encodeURIComponent(ctx.cfg.baseId)}/sheets/${encodeURIComponent(sheetId)}/records/list?operatorId=${encodeURIComponent(ctx.cfg.operatorId)}`,
      { method: 'POST', headers: jsonHeaders({ 'x-acs-dingtalk-access-token': token }), body: JSON.stringify(body) },
      '读取钉钉 AI 表格记录',
    );
    assertDingtalkOk(data, '读取钉钉 AI 表格记录');
    const records = data?.records ?? data?.value ?? [];
    for (const record of Array.isArray(records) ? records : []) {
      rows.push(flattenFieldsObject(record?.fields ?? record?.values ?? record));
    }
    // 部分平台/版本 maxResults 会被限制为更小值，按实际返回判断
    if (!data?.hasMore || !data?.nextToken || (Array.isArray(records) && records.length === 0)) break;
    nextToken = String(data.nextToken);
  }
  return rows.slice(0, limit);
}

async function listTencentTables(ctx: RemoteContext): Promise<RemoteTableRef[]> {
  const base = ctx.cfg.apiBase;
  const headers = await tencentHeaders(ctx.cfg);
  const data = await requestJson(
    `${base}/openapi/smartbook/v2/files/${encodeURIComponent(ctx.cfg.fileId)}/sheets`,
    { headers },
    '读取腾讯文档智能表格子表',
  );
  assertTencentOk(data, '读取腾讯文档智能表格子表');
  const sheets = data?.data?.getSheet ?? data?.data?.sheets ?? [];
  return (Array.isArray(sheets) ? sheets : [])
    .filter((item: any) => item && (item.sheetID || item.sheet_id))
    .map((item: any) => ({ id: String(item.sheetID ?? item.sheet_id), name: String(item.title ?? item.name ?? item.sheetID) }));
}

async function fetchTencentRows(ctx: RemoteContext, sheetId: string, limit: number): Promise<Record<string, any>[]> {
  const base = ctx.cfg.apiBase;
  const headers = await tencentHeaders(ctx.cfg);
  const rows: Record<string, any>[] = [];
  let offset = 0;
  while (rows.length < limit) {
    const pageSize = Math.min(200, limit - rows.length);
    const data = await requestJson(
      `${base}/openapi/smartbook/v2/files/${encodeURIComponent(ctx.cfg.fileId)}/sheets/${encodeURIComponent(sheetId)}`,
      { method: 'POST', headers, body: JSON.stringify({ getRecords: { offset, limit: pageSize } }) },
      '读取腾讯文档智能表格记录',
    );
    assertTencentOk(data, '读取腾讯文档智能表格记录');
    const payload = data?.data?.getRecords ?? {};
    const records = Array.isArray(payload.records) ? payload.records : [];
    for (const record of records) rows.push(flattenFieldsObject(record?.values ?? record?.fields));
    offset += records.length;
    if (!payload.hasMore || records.length === 0) break;
    if (payload.next !== undefined && Number.isFinite(Number(payload.next))) offset = Number(payload.next);
  }
  return rows.slice(0, limit);
}

async function listWecomTables(ctx: RemoteContext): Promise<RemoteTableRef[]> {
  const base = ctx.cfg.apiBase;
  const token = await wecomAccessToken(base, ctx.cfg.corpId, ctx.cfg.corpSecret);
  const data = await requestJson(
    `${base}/cgi-bin/wedoc/smartsheet/get_sheet?access_token=${encodeURIComponent(token)}`,
    { method: 'POST', headers: jsonHeaders(), body: JSON.stringify({ docid: ctx.cfg.docId, need_all_type_sheet: true }) },
    '读取企业微信智能表格子表',
  );
  assertWecomOk(data, '读取企业微信智能表格子表');
  const sheets = Array.isArray(data?.sheet_list) ? data.sheet_list : [];
  return sheets
    .filter((item: any) => item && item.sheet_id && (!item.type || item.type === 'smartsheet'))
    .map((item: any) => ({ id: String(item.sheet_id), name: String(item.title ?? item.name ?? item.sheet_id) }));
}

async function fetchWecomRows(ctx: RemoteContext, sheetId: string, limit: number): Promise<Record<string, any>[]> {
  const base = ctx.cfg.apiBase;
  const token = await wecomAccessToken(base, ctx.cfg.corpId, ctx.cfg.corpSecret);
  const rows: Record<string, any>[] = [];
  let offset = 0;
  while (rows.length < limit) {
    const pageSize = Math.min(1000, limit - rows.length);
    const data = await requestJson(
      `${base}/cgi-bin/wedoc/smartsheet/get_records?access_token=${encodeURIComponent(token)}`,
      {
        method: 'POST',
        headers: jsonHeaders(),
        body: JSON.stringify({
          docid: ctx.cfg.docId,
          sheet_id: sheetId,
          key_type: 'CELL_VALUE_KEY_TYPE_FIELD_TITLE',
          offset,
          limit: pageSize,
        }),
      },
      '读取企业微信智能表格记录',
    );
    assertWecomOk(data, '读取企业微信智能表格记录');
    const records = Array.isArray(data?.records) ? data.records : [];
    for (const record of records) rows.push(flattenFieldsObject(record?.values ?? record?.fields));
    if (typeof data?.next === 'number' && data.next > offset) offset = data.next;
    else offset += records.length;
    if (!data?.has_more || records.length === 0) break;
  }
  return rows.slice(0, limit);
}

async function listWpsTables(ctx: RemoteContext): Promise<RemoteTableRef[]> {
  const base = ctx.cfg.apiBase;
  const token = await wpsAccessToken(base, ctx.cfg.accessToken);
  const data = await requestJson(
    `${base}/api/v1/openapi/ksheet/${encodeURIComponent(ctx.cfg.fileToken)}/sheets?access_token=${encodeURIComponent(token)}`,
    { method: 'GET' },
    '读取 WPS 多维表格数据表',
  );
  assertKdocsOk(data, '读取 WPS 多维表格数据表');
  const sheets = data?.data?.sheets_info ?? data?.data?.sheets ?? [];
  return (Array.isArray(sheets) ? sheets : [])
    .filter((item: any) => item && item.sheet_id !== undefined && item.is_visible !== false)
    .map((item: any) => ({ id: String(item.sheet_id), name: String(item.sheet_name ?? item.name ?? item.title ?? item.sheet_id) }));
}

async function fetchWpsRows(ctx: RemoteContext, sheetId: string, limit: number): Promise<Record<string, any>[]> {
  const base = ctx.cfg.apiBase;
  const token = await wpsAccessToken(base, ctx.cfg.accessToken);
  const rows: Record<string, any>[] = [];
  let pageNum = 1;
  const pageSize = 200;
  while (rows.length < limit) {
    const query = new URLSearchParams({
      access_token: token,
      preferId: 'false',
      pageSize: String(Math.min(pageSize, limit - rows.length)),
      pageNum: String(pageNum),
    });
    const data = await requestJson(
      `${base}/api/v1/openapi/ksheet/${encodeURIComponent(ctx.cfg.fileToken)}/sheets/${encodeURIComponent(sheetId)}/records?${query.toString()}`,
      { method: 'GET' },
      '读取 WPS 多维表格记录',
    );
    assertKdocsOk(data, '读取 WPS 多维表格记录');
    const records = data?.data?.detail?.records ?? data?.data?.records ?? [];
    if (!Array.isArray(records) || records.length === 0) break;
    for (const record of records) rows.push(flattenFieldsObject(record?.fields ?? record));
    if (rows.length >= limit) break;
    // 已到最后不足一页，或服务端明确返回 has_more=false
    if (data?.data?.has_more === false) break;
    if (records.length < pageSize && !data?.data?.has_more) break;
    pageNum += 1;
  }
  return rows.slice(0, limit);
}

function notionPlainText(parts: any): string {
  if (!Array.isArray(parts)) return '';
  return parts.map((part) => (typeof part?.plain_text === 'string' ? part.plain_text : part?.text?.content ?? '')).join('');
}

function notionPropValue(prop: any): any {
  if (!prop || typeof prop !== 'object') return '';
  const type = prop.type;
  const value = prop[type];
  switch (type) {
    case 'title':
    case 'rich_text':
      return notionPlainText(value);
    case 'number':
      return value === null || value === undefined ? '' : value;
    case 'select':
    case 'status':
      return value?.name ?? '';
    case 'multi_select':
      return Array.isArray(value) ? value.map((item: any) => item?.name ?? '').filter(Boolean).join(', ') : '';
    case 'date': {
      if (!value) return '';
      return value.end ? `${value.start ?? ''} ~ ${value.end}` : value.start ?? '';
    }
    case 'checkbox':
      return Boolean(value);
    case 'url':
    case 'email':
    case 'phone_number':
      return value ?? '';
    case 'formula': {
      if (!value) return '';
      const inner = value[value.type];
      if (value.type === 'date') return inner?.start ?? '';
      if (value.type === 'array') return Array.isArray(inner) ? inner.map((item: any) => notionPropValue({ type: item?.type, [item?.type]: item?.[item?.type] })).join(', ') : '';
      return inner ?? '';
    }
    case 'rollup': {
      if (!value) return '';
      if (value.type === 'array' && Array.isArray(value.array)) {
        return value.array.map((item: any) => notionPropValue({ type: item?.type, [item?.type]: item?.[item?.type] })).filter((x: any) => x !== '').join(', ');
      }
      if (value.type === 'date') return value.date?.start ?? '';
      return value[value.type] ?? '';
    }
    case 'relation':
      return Array.isArray(value) ? value.map((item: any) => item?.id ?? '').filter(Boolean).join(', ') : '';
    case 'people':
      return Array.isArray(value) ? value.map((item: any) => item?.name ?? item?.person?.email ?? '').filter(Boolean).join(', ') : '';
    case 'files':
      return Array.isArray(value) ? value.map((item: any) => item?.name ?? '').filter(Boolean).join(', ') : '';
    case 'created_time':
    case 'last_edited_time':
      return value ?? '';
    case 'created_by':
    case 'last_edited_by':
      return value?.name ?? '';
    case 'unique_id':
      return value ? `${value.prefix ? `${value.prefix}-` : ''}${value.number ?? ''}` : '';
    case 'button':
      return value?.label ?? '';
    default:
      return flattenRemoteValue(value);
  }
}

function notionRowsFromResults(results: any[]): Record<string, any>[] {
  return (Array.isArray(results) ? results : []).map((page: any) => {
    const row: Record<string, any> = {};
    const props = page?.properties ?? {};
    for (const [key, prop] of Object.entries(props)) {
      row[String(key).trim()] = flattenRemoteValue(notionPropValue(prop));
    }
    return row;
  });
}

async function notionSearchDatabases(base: string, token: string): Promise<RemoteTableRef[]> {
  const headers = jsonHeaders({ Authorization: `Bearer ${token}`, 'Notion-Version': '2022-06-28' });
  const list: RemoteTableRef[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 10; page += 1) {
    const body: Record<string, any> = {
      filter: { property: 'object', value: 'database' },
      page_size: 100,
    };
    if (cursor) body.start_cursor = cursor;
    const data = await requestJson(`${base}/v1/search`, { method: 'POST', headers, body: JSON.stringify(body) }, '读取 Notion 数据库列表');
    const results = Array.isArray(data?.results) ? data.results : [];
    for (const item of results) {
      if (!item?.id) continue;
      const title = notionPlainText(item.title) || notionPlainText(item.properties?.title?.title) || notionPlainText(item.properties?.Name?.title) || '未命名数据库';
      list.push({ id: String(item.id), name: `${title}（${item.id.slice(0, 8)}）` });
    }
    if (!data?.has_more || !data?.next_cursor) break;
    cursor = String(data.next_cursor);
  }
  return list;
}

async function fetchNotionRows(base: string, token: string, databaseId: string, limit: number): Promise<Record<string, any>[]> {
  const headers = jsonHeaders({ Authorization: `Bearer ${token}`, 'Notion-Version': '2022-06-28' });
  const rows: Record<string, any>[] = [];
  let cursor: string | undefined;
  while (rows.length < limit) {
    const body: Record<string, any> = { page_size: Math.min(100, limit - rows.length) };
    if (cursor) body.start_cursor = cursor;
    const data = await requestJson(
      `${base}/v1/databases/${encodeURIComponent(databaseId)}/query`,
      { method: 'POST', headers, body: JSON.stringify(body) },
      '读取 Notion 数据库记录',
    );
    const batch = notionRowsFromResults(data?.results ?? []);
    rows.push(...batch);
    if (!data?.has_more || !data?.next_cursor || batch.length === 0) break;
    cursor = String(data.next_cursor);
  }
  return rows.slice(0, limit);
}

async function listAirtableTables(ctx: RemoteContext): Promise<RemoteTableRef[]> {
  const base = ctx.cfg.apiBase;
  const data = await requestJson(
    `${base}/v0/meta/bases/${encodeURIComponent(ctx.cfg.baseId)}/tables`,
    { headers: { Authorization: `Bearer ${ctx.cfg.token}` } },
    '读取 Airtable 数据表',
  );
  const tables = Array.isArray(data?.tables) ? data.tables : [];
  return tables
    .filter((item: any) => item && (item.id || item.name))
    .map((item: any) => ({ id: String(item.id ?? item.name), name: String(item.name ?? item.id) }));
}

async function fetchAirtableRows(ctx: RemoteContext, tableId: string, limit: number): Promise<Record<string, any>[]> {
  const base = ctx.cfg.apiBase;
  const rows: Record<string, any>[] = [];
  let offset: string | undefined;
  while (rows.length < limit) {
    const query = new URLSearchParams({ pageSize: String(Math.min(100, limit - rows.length)) });
    if (offset) query.set('offset', offset);
    const data = await requestJson(
      `${base}/v0/${encodeURIComponent(ctx.cfg.baseId)}/${encodeURIComponent(tableId)}?${query.toString()}`,
      { headers: { Authorization: `Bearer ${ctx.cfg.token}` } },
      '读取 Airtable 记录',
    );
    const records = Array.isArray(data?.records) ? data.records : [];
    for (const record of records) rows.push(flattenFieldsObject(record?.fields));
    if (!data?.offset || records.length === 0) break;
    offset = String(data.offset);
  }
  return rows.slice(0, limit);
}

function googleHeaders(cfg: Record<string, any>): Record<string, string> {
  if (cfg.apiKey) return { 'x-goog-api-key': String(cfg.apiKey) };
  return { Authorization: `Bearer ${String(cfg.accessToken)}` };
}

async function googleSheetMeta(base: string, cfg: Record<string, any>): Promise<{ title: string; sheets: RemoteTableRef[] }> {
  const data = await requestJson(
    `${base}/v4/spreadsheets/${encodeURIComponent(cfg.spreadsheetId)}?fields=${encodeURIComponent('properties.title,sheets.properties(sheetId,title,index)')}`,
    { headers: googleHeaders(cfg) },
    '读取 Google 表格信息',
  );
  const sheets = Array.isArray(data?.sheets) ? data.sheets : [];
  const normalized: Array<{ id: string; name: string; index: number }> = sheets
    .map((item: any, i: number) => {
      const props = item?.properties ?? {};
      return {
        id: String(props.sheetId ?? props.title ?? i),
        name: String(props.title ?? `工作表${i + 1}`),
        index: Number.isFinite(Number(props.index)) ? Number(props.index) : i,
      };
    })
    .sort((a: { index: number }, b: { index: number }) => a.index - b.index);
  const list: RemoteTableRef[] = normalized.map((item: { id: string; name: string }) => ({ id: item.id, name: item.name }));
  return { title: String(data?.properties?.title ?? ''), sheets: list };
}

function columnLetter(index: number): string {
  let n = index + 1;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

function matrixToRecords(matrix: any[][], limit: number): Record<string, any>[] {
  const rows = Array.isArray(matrix) ? matrix : [];
  // 找到首个非空行作为表头
  let headerIndex = rows.findIndex((row) => Array.isArray(row) && row.some((cell) => cell !== '' && cell !== null && cell !== undefined));
  if (headerIndex < 0) return [];
  const headerRow = rows[headerIndex] ?? [];
  const width = rows.reduce((max, row) => Math.max(max, Array.isArray(row) ? row.length : 0), headerRow.length);
  const headers: string[] = [];
  const seen = new Map<string, number>();
  for (let i = 0; i < width; i += 1) {
    let name = String(flattenRemoteValue(headerRow[i]) ?? '').trim() || `列${i + 1}`;
    const dup = seen.get(name) ?? 0;
    seen.set(name, dup + 1);
    if (dup > 0) name = `${name}_${dup + 1}`;
    headers.push(name);
  }
  const result: Record<string, any>[] = [];
  for (let r = headerIndex + 1; r < rows.length && result.length < limit; r += 1) {
    const row = Array.isArray(rows[r]) ? rows[r] : [];
    if (!row.some((cell) => cell !== '' && cell !== null && cell !== undefined)) continue;
    const record: Record<string, any> = {};
    headers.forEach((name, i) => {
      record[name] = flattenRemoteValue(row[i]);
    });
    result.push(record);
  }
  return result;
}

async function fetchGoogleRows(ctx: RemoteContext, sheetName: string, limit: number): Promise<Record<string, any>[]> {
  const base = ctx.cfg.apiBase;
  const range = `'${String(sheetName).replace(/'/g, "''")}'`;
  const query = new URLSearchParams({
    majorDimension: 'ROWS',
    valueRenderOption: 'UNFORMATTED_VALUE',
    dateTimeRenderOption: 'FORMATTED_STRING',
  });
  const data = await requestJson(
    `${base}/v4/spreadsheets/${encodeURIComponent(ctx.cfg.spreadsheetId)}/values/${encodeURIComponent(range)}?${query.toString()}`,
    { headers: googleHeaders(ctx.cfg) },
    '读取 Google 表格数据',
  );
  return matrixToRecords(data?.values ?? [], limit);
}

async function msHeaders(ctx: RemoteContext): Promise<Record<string, string>> {
  const token = await msAccessToken(ctx.cfg.loginBase, ctx.cfg.tenantId, ctx.cfg.clientId, ctx.cfg.clientSecret);
  return { Authorization: `Bearer ${token}`, Accept: 'application/json' };
}

function msBasePath(ctx: RemoteContext): string {
  return `${ctx.cfg.apiBase}/drives/${encodeURIComponent(ctx.cfg.driveId)}/items/${encodeURIComponent(ctx.cfg.itemId)}/workbook`;
}

async function listExcelTables(ctx: RemoteContext): Promise<RemoteTableRef[]> {
  const headers = await msHeaders(ctx);
  const data = await requestJson(`${msBasePath(ctx)}/tables?$top=100`, { headers }, '读取 Excel 表格');
  const tables = Array.isArray(data?.value) ? data.value : [];
  return tables
    .filter((item: any) => item && (item.id || item.name))
    .map((item: any) => ({ id: String(item.id ?? item.name), name: String(item.name ?? item.id) }));
}

async function fetchExcelRows(ctx: RemoteContext, tableId: string, limit: number): Promise<Record<string, any>[]> {
  const headers = await msHeaders(ctx);
  const columnsData = await requestJson(
    `${msBasePath(ctx)}/tables/${encodeURIComponent(tableId)}/columns?$top=200`,
    { headers },
    '读取 Excel 表头列',
  );
  const columns = (Array.isArray(columnsData?.value) ? columnsData.value : [])
    .slice()
    .sort((a: any, b: any) => Number(a?.index ?? 0) - Number(b?.index ?? 0));
  const columnNames: string[] = columns.map((col: any, i: number) => String(col?.name ?? `列${i + 1}`));

  const records: Record<string, any>[] = [];
  let nextUrl: string | undefined = `${msBasePath(ctx)}/tables/${encodeURIComponent(tableId)}/rows?$top=${Math.min(500, Math.max(1, limit))}`;
  let pageCount = 0;
  while (nextUrl && records.length < limit && pageCount < 200) {
    pageCount += 1;
    const data: any = await requestJson(nextUrl, { headers }, '读取 Excel 表格行');
    const rows = Array.isArray(data?.value) ? data.value : [];
    // 有些 Graph 版本返回默认翻页链接；若没有则按 $top/$skip 手动翻页
    for (const row of rows) {
      let cells: any[] = [];
      if (Array.isArray(row?.values)) {
        cells = Array.isArray(row.values[0]) ? row.values[0] : row.values;
      }
      const record: Record<string, any> = {};
      const width = Math.max(columnNames.length, cells.length);
      for (let i = 0; i < width; i += 1) {
        const name = columnNames[i] ?? `列${i + 1}`;
        record[name] = flattenRemoteValue(cells[i]);
      }
      records.push(record);
      if (records.length >= limit) break;
    }
    if (data?.['@odata.nextLink']) {
      nextUrl = String(data['@odata.nextLink']);
    } else if (rows.length >= Math.min(500, Math.max(1, limit)) && data?.value?.length > 0) {
      // 如果没有 nextLink 但满页，继续用 $skip 翻页（兼容不支持 nextLink 的代理）
      const skip = records.length;
      nextUrl = `${msBasePath(ctx)}/tables/${encodeURIComponent(tableId)}/rows?$top=${Math.min(500, Math.max(1, limit - records.length))}&$skip=${skip}`;
      if (records.length >= limit) break;
    } else {
      nextUrl = undefined;
    }
  }
  return records.slice(0, limit);
}

// ─────────────────────────────────────────────────────────────
// 对外统一入口
// ─────────────────────────────────────────────────────────────

async function resolveTableId(ctx: RemoteContext, tableId?: string, tableName?: string): Promise<RemoteTableRef> {
  const direct = String(tableId ?? '').trim();
  const label = String(tableName ?? '').trim();
  if (direct && direct !== label) return { id: direct, name: label || direct };
  const tables = await listRemoteTablesForContext(ctx);
  if (direct) {
    const found = tables.find((t) => t.id === direct || t.name === direct);
    if (found) return { id: found.id, name: found.name };
    return { id: direct, name: direct };
  }
  const byName = String(tableName ?? '').trim();
  if (byName) {
    const found = tables.find((t) => t.id === byName || t.name === byName);
    if (found) return { id: found.id, name: found.name };
  }
  // 未指定数据表时默认读取平台上的第一个数据表
  if (tables.length > 0) return { id: tables[0].id, name: tables[0].name };
  throw new BadRequestException('请选择要导入的数据表');
}

export async function testRemoteConnection(type: RemoteConnectorType, cfg: Record<string, any>): Promise<string> {
  const ctx: RemoteContext = { type, config: cfg, cfg };
  switch (type) {
    case 'feishu_bitable':
    case 'lark_bitable': {
      const tables = await listFeishuContext(ctx);
      return `${REMOTE_TYPE_LABELS[type]}鉴权成功，读取到 ${tables.length} 个数据表`;
    }
    case 'dingtalk_notable': {
      const tables = await listDingtalkTables(ctx);
      return `钉钉 AI 表格连接成功，读取到 ${tables.length} 个数据表`;
    }
    case 'tencent_docs': {
      const tables = await listTencentTables(ctx);
      return `腾讯文档智能表格连接成功，读取到 ${tables.length} 个子表`;
    }
    case 'wecom_doc': {
      const tables = await listWecomTables(ctx);
      return `企业微信智能表格连接成功，读取到 ${tables.length} 个子表`;
    }
    case 'wps_bitable': {
      const tables = await listWpsTables(ctx);
      return `WPS 多维表格连接成功，读取到 ${tables.length} 个数据表`;
    }
    case 'notion': {
      const tables = await notionSearchDatabases(cfg.apiBase, cfg.token);
      return `Notion 连接成功，可访问 ${tables.length} 个数据库`;
    }
    case 'airtable': {
      const tables = await listAirtableTables(ctx);
      return `Airtable 连接成功，读取到 ${tables.length} 个数据表`;
    }
    case 'google_sheets': {
      const meta = await googleSheetMeta(cfg.apiBase, cfg);
      return `Google 表格连接成功${meta.title ? `《${meta.title}》` : ''}，共 ${meta.sheets.length} 个工作表`;
    }
    case 'ms_excel': {
      const tables = await listExcelTables(ctx);
      return `Microsoft Excel Online 连接成功，读取到 ${tables.length} 个表格`;
    }
    default:
      throw new BadRequestException('不支持的在线文档数据源类型');
  }
}

async function listRemoteTablesForContext(ctx: RemoteContext): Promise<RemoteTableRef[]> {
  switch (ctx.type) {
    case 'feishu_bitable':
    case 'lark_bitable': {
      const base = ctx.cfg.apiBase;
      const token = await feishuAccessToken(base, ctx.cfg.appId, ctx.cfg.appSecret, REMOTE_TYPE_LABELS[ctx.type]);
      return listFeishuTables(base, token, ctx.cfg.appToken);
    }
    case 'dingtalk_notable':
      return listDingtalkTables(ctx);
    case 'tencent_docs':
      return listTencentTables(ctx);
    case 'wecom_doc':
      return listWecomTables(ctx);
    case 'wps_bitable':
      return listWpsTables(ctx);
    case 'notion':
      return notionSearchDatabases(ctx.cfg.apiBase, ctx.cfg.token);
    case 'airtable':
      return listAirtableTables(ctx);
    case 'google_sheets': {
      const meta = await googleSheetMeta(ctx.cfg.apiBase, ctx.cfg);
      return meta.sheets;
    }
    case 'ms_excel':
      return listExcelTables(ctx);
    default:
      return [];
  }
}

export async function listRemoteTables(type: RemoteConnectorType, cfg: Record<string, any>): Promise<RemoteTableRef[]> {
  const ctx: RemoteContext = { type, config: cfg, cfg };
  return listRemoteTablesForContext(ctx);
}

export async function fetchRemoteRows(
  type: RemoteConnectorType,
  cfg: Record<string, any>,
  options: { tableId?: string; tableName?: string; limit: number },
): Promise<RemoteTableRef & { rows: Record<string, any>[] }> {
  const ctx: RemoteContext = { type, config: cfg, cfg };
  const limit = Math.min(Math.max(1, Math.floor(options.limit || MAX_REMOTE_ROWS)), MAX_REMOTE_ROWS);
  const ref = await resolveTableId(ctx, options.tableId, options.tableName);
  return fetchRemoteRowsByRef(ctx, ref, limit);
}

async function fetchRemoteRowsByRef(ctx: RemoteContext, ref: RemoteTableRef, limit: number): Promise<RemoteTableRef & { rows: Record<string, any>[] }> {
  const { type, cfg } = ctx;
  let rows: Record<string, any>[] = [];
  switch (type) {
    case 'feishu_bitable':
    case 'lark_bitable': {
      const base = cfg.apiBase;
      const token = await feishuAccessToken(base, cfg.appId, cfg.appSecret, REMOTE_TYPE_LABELS[type]);
      rows = await fetchFeishuRows(base, token, cfg.appToken, ref.id, limit);
      break;
    }
    case 'dingtalk_notable':
      rows = await fetchDingtalkRows(ctx, ref.id, limit);
      break;
    case 'tencent_docs':
      rows = await fetchTencentRows(ctx, ref.id, limit);
      break;
    case 'wecom_doc':
      rows = await fetchWecomRows(ctx, ref.id, limit);
      break;
    case 'wps_bitable':
      rows = await fetchWpsRows(ctx, ref.id, limit);
      break;
    case 'notion':
      rows = await fetchNotionRows(cfg.apiBase, cfg.token, ref.id, limit);
      break;
    case 'airtable':
      rows = await fetchAirtableRows(ctx, ref.id, limit);
      break;
    case 'google_sheets': {
      // Google 表格按工作表名称读取；tableId 为 sheetId，需换回名称
      const meta = await googleSheetMeta(cfg.apiBase, cfg);
      const target = meta.sheets.find((s) => s.id === ref.id) ?? meta.sheets.find((s) => s.name === ref.name || s.name === ref.id);
      if (!target) throw new BadRequestException('未找到指定的工作表，请重新读取数据表列表');
      rows = await fetchGoogleRows(ctx, target.name, limit);
      break;
    }
    case 'ms_excel':
      rows = await fetchExcelRows(ctx, ref.id, limit);
      break;
    default:
      throw new BadRequestException('不支持的在线文档数据源类型');
  }
  return { ...ref, rows };
}

// 供外部在需要时保留未使用的工具引用
void kdocsTokenFromFile;
