import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import {
  decryptSecret,
  encryptSecret,
  parseJson,
  sanitizeConnectorConfig,
  toJson,
} from './bi-center.util';
import {
  REMOTE_CONNECTOR_TYPES,
  REMOTE_SECRET_FIELDS,
  buildRemoteConfig,
  fetchRemoteRows,
  isRemoteConnectorType,
  listRemoteTables,
  sanitizeRemoteConfig,
  testRemoteConnection,
} from './bi-center-connectors.remote';

/** 支持的数据源类型：数据库 + HTTP API + 在线文档 / 多维表格（国内与国际版） */
export const CONNECTOR_TYPES = ['mysql', 'postgresql', 'http_api', ...REMOTE_CONNECTOR_TYPES] as const;
export type ConnectorType = (typeof CONNECTOR_TYPES)[number];

interface ConnectorRow {
  id: string;
  name: string;
  type: string;
  config: string;
  description?: string | null;
  status?: string;
  lastError?: string | null;
  lastTestAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
}

interface RemoteImportOptions {
  tableName?: string;
  tableId?: string;
  sql?: string;
  limit?: number;
}

const MAX_IMPORT_ROWS = 50000;

function cleanError(error: any): string {
  const raw = String(error?.message ?? error ?? '未知错误');
  return raw.replace(/\s+/g, ' ').slice(0, 300);
}

/** 只允许单条只读 SELECT / WITH 查询 */
export function assertReadOnlySql(sql: string): string {
  const text = String(sql ?? '').trim().replace(/;+\s*$/, '');
  if (!text) throw new BadRequestException('请填写 SQL 查询语句');
  if (text.length > 20000) throw new BadRequestException('SQL 语句过长');
  if (text.includes(';')) throw new BadRequestException('只允许单条只读查询，不能包含分号');
  if (!/^(select|with)\b/i.test(text)) throw new BadRequestException('只允许 SELECT / WITH 只读查询');
  const forbidden = /\b(insert|update|delete|drop|alter|truncate|create|grant|revoke|replace|merge|call|exec|execute|attach|detach|pragma|vacuum|load_file|into\s+outfile|into\s+dumpfile)\b/i;
  if (forbidden.test(text)) throw new BadRequestException('查询包含写操作或危险关键字，已拒绝执行');
  return text;
}

function quoteIdentifier(type: string, name: string): string {
  const raw = String(name ?? '').trim();
  if (!raw) throw new BadRequestException('请选择要导入的数据表');
  if (/[`";]/.test(raw)) throw new BadRequestException('数据表名称不合法');
  return type === 'postgresql' ? `"${raw.replace(/"/g, '""')}"` : `\`${raw.replace(/`/g, '``')}\``;
}

function normalizeHttpHeaders(input: any): Record<string, string> {
  if (input === null || input === undefined || input === '') return {};
  let source = input;
  if (typeof input === 'string') {
    try {
      source = JSON.parse(input);
    } catch {
      throw new BadRequestException('请求头需要是合法的 JSON 对象');
    }
  }
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    throw new BadRequestException('请求头需要是 JSON 对象');
  }
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (!key.trim()) continue;
    result[key.trim()] = String(value ?? '');
  }
  return result;
}

@Injectable()
export class BiCenterConnectorsService {
  constructor(private readonly prisma: PrismaService) {}

  private toPublic(row: ConnectorRow) {
    const config = parseJson<Record<string, any>>(row.config, {});
    return {
      id: row.id,
      name: row.name,
      type: row.type,
      description: row.description ?? '',
      status: row.status ?? 'idle',
      lastTestAt: row.lastTestAt ?? null,
      lastError: row.lastError ?? null,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      config: isRemoteConnectorType(row.type) ? sanitizeRemoteConfig(row.type, config) : sanitizeConnectorConfig(row.type, config),
      tableCount: (row as any)._count?.tables ?? (row as any).tableCount ?? 0,
    };
  }

  private buildConfig(type: string, incoming: any, existing?: Record<string, any>) {
    const raw = incoming && typeof incoming === 'object' ? incoming : {};
    if (isRemoteConnectorType(type)) {
      return buildRemoteConfig(type, raw, existing);
    }
    if (type === 'http_api') {
      const url = String(raw.url ?? '').trim();
      if (!url) throw new BadRequestException('请填写 API 地址');
      if (!/^https?:\/\//i.test(url)) throw new BadRequestException('API 地址需以 http:// 或 https:// 开头');
      const method = String(raw.method ?? 'GET').toUpperCase();
      if (!['GET', 'POST'].includes(method)) throw new BadRequestException('仅支持 GET / POST 请求');
      return {
        url,
        method,
        headers: normalizeHttpHeaders(raw.headers),
        body: typeof raw.body === 'string' ? raw.body : raw.body ? JSON.stringify(raw.body) : '',
        dataPath: String(raw.dataPath ?? '').trim(),
      };
    }
    const host = String(raw.host ?? '').trim();
    const database = String(raw.database ?? '').trim();
    const username = String(raw.username ?? '').trim();
    if (!host) throw new BadRequestException('请填写主机地址');
    if (!database) throw new BadRequestException('请填写数据库名');
    if (!username) throw new BadRequestException('请填写用户名');
    if (/[\s/]/.test(host)) throw new BadRequestException('主机地址不合法');
    const defaultPort = type === 'postgresql' ? 5432 : 3306;
    const port = raw.port === '' || raw.port === undefined || raw.port === null ? defaultPort : Number(raw.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new BadRequestException('端口号不合法');
    let password = '';
    if (typeof raw.password === 'string' && raw.password !== '******') {
      password = raw.password;
    } else if (existing?.password) {
      password = decryptSecret(existing.password);
    }
    return { host, port, database, username, password };
  }

  /** 加密数据源配置中的密钥字段（已是密文的不重复加密） */
  private encryptSecrets(type: string, config: Record<string, any>) {
    const fields = isRemoteConnectorType(type)
      ? (REMOTE_SECRET_FIELDS[type] ?? [])
      : (type === 'mysql' || type === 'postgresql' ? ['password'] : []);
    for (const key of fields) {
      const value = config[key];
      if (typeof value === 'string' && value && !value.startsWith('enc:v1:')) {
        config[key] = encryptSecret(value);
      }
    }
  }

  /** 解密在线文档类数据源的密钥字段，仅用于发起远端请求 */
  private decryptRemoteConfig(type: string, config: Record<string, any>): Record<string, any> {
    const next: Record<string, any> = { ...config };
    for (const key of REMOTE_SECRET_FIELDS[type] ?? []) {
      if (typeof next[key] === 'string') next[key] = decryptSecret(next[key]);
    }
    return next;
  }

  async list() {
    const rows = await this.prisma.biConnector.findMany({
      orderBy: { updatedAt: 'desc' },
      include: { _count: { select: { tables: true } } },
    });
    return rows.map((row) => this.toPublic(row as any));
  }

  async get(id: string) {
    const row = await this.prisma.biConnector.findUnique({
      where: { id },
      include: { _count: { select: { tables: true } } },
    });
    if (!row) throw new NotFoundException('数据源不存在');
    return this.toPublic(row as any);
  }

  async create(dto: { name?: string; type?: string; description?: string; config?: any }, userId?: string) {
    const name = String(dto.name ?? '').trim();
    if (!name) throw new BadRequestException('请填写数据源名称');
    const type = String(dto.type ?? '').trim();
    if (!CONNECTOR_TYPES.includes(type as ConnectorType)) throw new BadRequestException('不支持的数据源类型');
    const duplicated = await this.prisma.biConnector.findFirst({ where: { name } });
    if (duplicated) throw new ConflictException('已存在同名数据源');
    const config: Record<string, any> = this.buildConfig(type, dto.config);
    this.encryptSecrets(type, config);
    const row = await this.prisma.biConnector.create({
      data: {
        name,
        type,
        description: String(dto.description ?? '').trim() || null,
        config: toJson(config),
        createdById: userId ?? null,
      },
    });
    return this.toPublic(row as any);
  }

  async update(
    id: string,
    dto: { name?: string; description?: string; config?: any },
  ) {
    const existing = await this.prisma.biConnector.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('数据源不存在');
    let name = existing.name;
    if (dto.name !== undefined) {
      const nextName = String(dto.name).trim();
      if (!nextName) throw new BadRequestException('请填写数据源名称');
      const duplicated = await this.prisma.biConnector.findFirst({ where: { name: nextName, id: { not: id } } });
      if (duplicated) throw new ConflictException('已存在同名数据源');
      name = nextName;
    }
    const currentConfig = parseJson<Record<string, any>>(existing.config, {});
    let nextConfig: Record<string, any> = currentConfig;
    if (dto.config !== undefined) {
      nextConfig = this.buildConfig(existing.type, dto.config, currentConfig) as Record<string, any>;
      this.encryptSecrets(existing.type, nextConfig);
    }
    const row = await this.prisma.biConnector.update({
      where: { id },
      data: {
        name,
        description: dto.description !== undefined ? (String(dto.description).trim() || null) : existing.description,
        config: toJson(nextConfig),
      },
      include: { _count: { select: { tables: true } } },
    });
    return this.toPublic(row as any);
  }

  async remove(id: string) {
    const existing = await this.prisma.biConnector.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('数据源不存在');
    await this.prisma.biConnector.delete({ where: { id } });
    return { success: true };
  }

  private async withMysql<T>(config: any, fn: (conn: any) => Promise<T>): Promise<T> {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mysql = require('mysql2/promise');
    const conn = await mysql.createConnection({
      host: config.host,
      port: config.port || 3306,
      user: config.username,
      password: decryptSecret(config.password),
      database: config.database,
      connectTimeout: 6000,
      decimalNumbers: true,
      multipleStatements: false,
    });
    try {
      return await fn(conn);
    } finally {
      await conn.end().catch(() => undefined);
    }
  }

  private async withPostgres<T>(config: any, fn: (client: any) => Promise<T>): Promise<T> {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { Client } = require('pg');
    const client = new Client({
      host: config.host,
      port: config.port || 5432,
      user: config.username,
      password: decryptSecret(config.password),
      database: config.database,
      connectionTimeoutMillis: 6000,
      statement_timeout: 20000,
      query_timeout: 20000,
    });
    await client.connect();
    try {
      return await fn(client);
    } finally {
      await client.end().catch(() => undefined);
    }
  }

  private async fetchHttpRows(config: any, limit: number): Promise<Record<string, any>[]> {
    const headers: Record<string, string> = { ...(config.headers ?? {}) };
    let body: string | undefined;
    if (config.method === 'POST' && config.body) {
      body = String(config.body);
      if (!Object.keys(headers).some((key) => key.toLowerCase() === 'content-type')) {
        headers['Content-Type'] = 'application/json';
      }
    }
    const response = await fetch(config.url, {
      method: config.method || 'GET',
      headers,
      body,
      signal: AbortSignal.timeout(8000),
      redirect: 'follow',
    });
    if (!response.ok) {
      throw new BadRequestException(`API 请求失败：HTTP ${response.status}`);
    }
    const text = await response.text();
    if (text.length > 10 * 1024 * 1024) throw new BadRequestException('API 响应超过 10MB 限制');
    let payload: any;
    try {
      payload = JSON.parse(text);
    } catch {
      throw new BadRequestException('API 返回内容不是合法 JSON');
    }
    let target: any = payload;
    const dataPath = String(config.dataPath ?? '').trim();
    if (dataPath) {
      for (const segment of dataPath.split('.')) {
        if (target === null || target === undefined) break;
        target = target[segment];
      }
    } else if (!Array.isArray(target)) {
      // 未指定数据路径：在响应中逐层查找记录数组（如 { data: { list: [...] } }）
      const findArray = (node: any, depth: number): any[] | null => {
        if (Array.isArray(node)) return node;
        if (!node || typeof node !== 'object' || depth > 4) return null;
        const keys = Object.keys(node);
        const preferred = ['list', 'items', 'rows', 'records', 'data', 'result', 'content'];
        for (const key of preferred) {
          if (key in node) {
            const found = findArray(node[key], depth + 1);
            if (found) return found;
          }
        }
        for (const key of keys) {
          if (preferred.includes(key)) continue;
          const found = findArray(node[key], depth + 1);
          if (found) return found;
        }
        return null;
      };
      target = findArray(payload, 0);
    }
    if (!Array.isArray(target)) {
      throw new BadRequestException('未在 API 响应中找到数组数据，请填写数据路径（如 data.list）');
    }
    const rows: Record<string, any>[] = [];
    for (const item of target.slice(0, limit)) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        rows.push(item as Record<string, any>);
      } else {
        rows.push({ value: item });
      }
    }
    return rows;
  }

  async test(id: string) {
    const existing = await this.prisma.biConnector.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('数据源不存在');
    const config = parseJson<Record<string, any>>(existing.config, {});
    const startedAt = Date.now();
    let ok = false;
    let message = '';
    let detail = '';
    try {
      if (existing.type === 'mysql') {
        await this.withMysql(config, async (conn) => {
          await conn.query({ sql: 'SELECT 1', timeout: 6000 });
        });
      } else if (existing.type === 'postgresql') {
        await this.withPostgres(config, async (client) => {
          await client.query('SELECT 1');
        });
      } else if (existing.type === 'http_api') {
        await this.fetchHttpRows(config, 5);
      } else if (isRemoteConnectorType(existing.type)) {
        detail = await testRemoteConnection(existing.type, this.decryptRemoteConfig(existing.type, config));
      } else {
        throw new BadRequestException('不支持的数据源类型');
      }
      ok = true;
      message = '连接成功';
    } catch (error) {
      message = cleanError(error);
    }
    const latencyMs = Date.now() - startedAt;
    const updated = await this.prisma.biConnector.update({
      where: { id },
      data: {
        status: ok ? 'success' : 'failed',
        lastTestAt: new Date(),
        lastError: ok ? null : message,
      },
      include: { _count: { select: { tables: true } } },
    });
    const successText = detail ? `连接成功：${detail}（${latencyMs} ms）` : `连接成功（${latencyMs} ms）`;
    return { ok, message: ok ? successText : `连接失败：${message}`, latencyMs, connector: this.toPublic(updated as any) };
  }

  async remoteTables(id: string) {
    const existing = await this.prisma.biConnector.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('数据源不存在');
    const config = parseJson<Record<string, any>>(existing.config, {});
    if (isRemoteConnectorType(existing.type)) {
      const cfg = this.decryptRemoteConfig(existing.type, config);
      return listRemoteTables(existing.type, cfg);
    }
    try {
      if (existing.type === 'mysql') {
        return await this.withMysql(config, async (conn) => {
          const [rows] = await conn.query({ sql: 'SHOW TABLES', timeout: 8000 });
          return (rows as any[]).map((row) => ({
            name: String(Object.values(row)[0] ?? ''),
            type: 'table',
          })).filter((item) => item.name);
        });
      }
      if (existing.type === 'postgresql') {
        return await this.withPostgres(config, async (client) => {
          const res = await client.query(
            "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name",
          );
          return (res.rows as any[]).map((row) => ({ name: String(row.name), type: 'table' }));
        });
      }
      return [];
    } catch (error) {
      throw new BadRequestException(`读取数据表失败：${cleanError(error)}`);
    }
  }

  /** 从外部数据源读取数据行（用于创建数据集） */
  async fetchRows(id: string, options: RemoteImportOptions): Promise<{
    rows: Record<string, any>[];
    connector: ConnectorRow;
    /** 在线文档类数据源实际读取的数据表（未指定时由平台默认选中的第一个表） */
    resolvedTable?: { tableId: string; tableName: string };
  }> {
    const existing = await this.prisma.biConnector.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('数据源不存在');
    const config = parseJson<Record<string, any>>(existing.config, {});
    const rawLimit = Number(options.limit);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0
      ? Math.min(Math.floor(rawLimit), MAX_IMPORT_ROWS)
      : MAX_IMPORT_ROWS;
    try {
      if (isRemoteConnectorType(existing.type)) {
        const cfg = this.decryptRemoteConfig(existing.type, config);
        const result = await fetchRemoteRows(existing.type, cfg, {
          tableId: options.tableId,
          tableName: options.tableName,
          limit,
        });
        return {
          rows: result.rows,
          connector: existing as any,
          resolvedTable: { tableId: result.id, tableName: result.name },
        };
      }
      if (existing.type === 'mysql') {
        const sql = options.sql
          ? assertReadOnlySql(options.sql)
          : `SELECT * FROM ${quoteIdentifier('mysql', options.tableName ?? '')}`;
        const wrapped = `SELECT * FROM (${sql}) AS _bi_src LIMIT ${limit}`;
        const rows = await this.withMysql(config, async (conn) => {
          const [result] = await conn.query({ sql: wrapped, timeout: 30000 });
          return result as Record<string, any>[];
        });
        return { rows, connector: existing as any };
      }
      if (existing.type === 'postgresql') {
        const sql = options.sql
          ? assertReadOnlySql(options.sql)
          : `SELECT * FROM ${quoteIdentifier('postgresql', options.tableName ?? '')}`;
        const wrapped = `SELECT * FROM (${sql}) AS _bi_src LIMIT ${limit}`;
        const rows = await this.withPostgres(config, async (client) => {
          const res = await client.query(wrapped);
          return res.rows as Record<string, any>[];
        });
        return { rows, connector: existing as any };
      }
      if (existing.type === 'http_api') {
        const rows = await this.fetchHttpRows(config, limit);
        return { rows, connector: existing as any };
      }
      throw new BadRequestException('不支持的数据源类型');
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      throw new BadRequestException(`读取数据失败：${cleanError(error)}`);
    }
  }
}
