import {
  BadGatewayException,
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../../prisma/prisma.service';
import { runAsPlatform, runForEachTenant } from '../../common/tenant';
import { fromJsonString, toJsonString } from '../../common/utils';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import {
  BiUploadService,
  ExternalFieldMapping,
} from './bi-upload.service';
import { BiShopService } from './bi-shop.service';

const SOURCE_TYPES = new Set([
  'feishu_base',
  'feishu_cn',
  'lark_global',
  'tencent_docs',
  'dingtalk_docs',
  'http_api',
  'internal_entity',
]);
const SENSITIVE_KEYS = new Set([
  'appSecret',
  'clientSecret',
  'accessToken',
  'apiKey',
  'token',
]);
const SECRET_MASK = '••••••••';
const MAX_RESPONSE_BYTES = 10 * 1024 * 1024;
const MAX_SYNC_ROWS = 10_000;

/** 自动同步的最小间隔（分钟），可用 BI_AUTO_SYNC_MINUTES 覆盖，默认 30 分钟 */
const AUTO_SYNC_MIN_INTERVAL_MINUTES = (() => {
  const raw = process.env.BI_AUTO_SYNC_MINUTES;
  const parsed = raw === undefined || raw === '' ? Number.NaN : Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 30;
})();

/** 上次同步卡住多久后可以重试（毫秒） */
const STALE_SYNCING_THRESHOLD_MS = 10 * 60 * 1000;

/** 是否启用后台定时同步（默认关闭，页面打开时的按需同步始终可用） */
const AUTO_SYNC_SCHEDULER_ENABLED = process.env.BI_AUTO_SYNC_SCHEDULER === 'true';
const AUTO_SYNC_SCHEDULER_INTERVAL_MS =
  (Number(process.env.BI_AUTO_SYNC_SCHEDULER_MINUTES) || 60) * 60 * 1000;

export interface ApiSourceConfig {
  appId?: string;
  appSecret?: string;
  appToken?: string;
  tableId?: string;
  viewId?: string;
  appKey?: string;
  clientId?: string;
  accessToken?: string;
  apiUrl?: string;
  url?: string;
  method?: string;
  headers?: Record<string, string>;
  params?: Record<string, unknown>;
  dataPath?: string;
  pageSize?: number;
  dateField?: string;
  subjectKeyField?: string;
  subjectNameField?: string;
  groupField?: string;
  entityName?: string;
  [key: string]: unknown;
}

export interface SyncFieldMapping extends ExternalFieldMapping {}

interface FetchRowsResult {
  rows: Array<Record<string, unknown>>;
  provider: string;
}

@Injectable()
export class BiApiSourceService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BiApiSourceService.name);
  /** 正在同步的数据源 id，避免并发/重复触发 */
  private readonly syncingSourceIds = new Set<string>();
  private autoSyncTimer?: ReturnType<typeof setInterval>;
  constructor(
    private readonly prisma: PrismaService,
    private readonly uploadService: BiUploadService,
    private readonly biShopService: BiShopService,
  ) {}

  async listSources(
    shopId?: string,
    dashboardType?: string,
    limit = 100,
    offset = 0,
  ) {
    const where = {
      ...(shopId ? { shopId } : {}),
      ...(dashboardType ? { dashboardType } : {}),
    };
    const [total, sources] = await Promise.all([
      this.prisma.biApiSource.count({ where }),
      this.prisma.biApiSource.findMany({
        where,
        take: Math.min(Math.max(limit, 1), 200),
        skip: Math.max(offset, 0),
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    return {
      items: sources.map((source) => this.transformSource(source)),
      total,
      limit,
      offset,
    };
  }

  async getSource(id: string) {
    const source = await this.prisma.biApiSource.findUnique({ where: { id } });
    if (!source) throw new NotFoundException('数据源不存在');
    return this.transformSource(source);
  }

  async createSource(
    dto: {
      shopId?: string;
      projectId?: string;
      dashboardType: string;
      sourceType: string;
      name: string;
      config: ApiSourceConfig;
      syncField?: SyncFieldMapping[] | string;
      isEnabled?: boolean;
    },
    user: AuthenticatedUser,
  ) {
    this.assertSourceType(dto.sourceType);
    try {
      this.validateConfig(dto.sourceType, dto.config);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      console.warn(`[bi-api-source] 创建数据源配置校验失败（${dto.sourceType}）：${reason}；config keys=${Object.keys(dto.config ?? {}).join(',')}`);
      throw error;
    }
    if (dto.sourceType === 'internal_entity') {
      await this.assertInternalEntityAccess(dto.config, user);
    }
    // 店铺只是数据承载档案：不传店铺时按项目自动创建/复用，真实店铺维度来自数据里的店铺字段
    let shopId = dto.shopId;
    if (!shopId) {
      if (!dto.projectId) throw new BadRequestException('请选择店铺或所属项目');
      shopId = await this.biShopService.resolveAutoShop(dto.projectId);
    }
    await this.assertReferences(shopId, dto.dashboardType);

    const source = await this.prisma.biApiSource.create({
      data: {
        shopId,
        dashboardType: dto.dashboardType,
        sourceType: dto.sourceType,
        name: dto.name,
        config: toJsonString(dto.config),
        syncField: this.serializeSyncField(dto.syncField),
        isEnabled: dto.isEnabled ?? true,
        createdById: user.id,
      },
    });
    return this.transformSource(source);
  }

  async updateSource(
    id: string,
    dto: {
      name?: string;
      sourceType?: string;
      config?: ApiSourceConfig;
      syncField?: SyncFieldMapping[] | string;
      isEnabled?: boolean;
    },
    user: AuthenticatedUser,
  ) {
    const source = await this.prisma.biApiSource.findUnique({ where: { id } });
    if (!source) throw new NotFoundException('数据源不存在');

    const currentConfig = fromJsonString<ApiSourceConfig>(source.config, {});
    const nextType = dto.sourceType ?? source.sourceType;
    this.assertSourceType(nextType);
    const nextConfig = dto.config
      ? this.mergeConfig(currentConfig, dto.config)
      : currentConfig;
    this.validateConfig(nextType, nextConfig);
    if (nextType === 'internal_entity') {
      await this.assertInternalEntityAccess(nextConfig, user);
    }

    const updateData: Prisma.BiApiSourceUpdateInput = {
      ...(dto.name !== undefined ? { name: dto.name } : {}),
      ...(dto.sourceType !== undefined ? { sourceType: dto.sourceType } : {}),
      ...(dto.config !== undefined ? { config: toJsonString(nextConfig) } : {}),
      ...(dto.syncField !== undefined
        ? { syncField: this.serializeSyncField(dto.syncField) }
        : {}),
      ...(dto.isEnabled !== undefined ? { isEnabled: dto.isEnabled } : {}),
    };

    const updated = await this.prisma.biApiSource.update({
      where: { id },
      data: updateData,
    });
    return this.transformSource(updated);
  }

  async deleteSource(id: string) {
    const source = await this.prisma.biApiSource.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!source) throw new NotFoundException('数据源不存在');

    await this.prisma.$transaction(async (tx) => {
      await tx.biDataset.deleteMany({ where: { apiSourceId: id } });
      await tx.biApiSource.delete({ where: { id } });
    });
    return { id, deleted: true };
  }

  async testSource(id: string, user: AuthenticatedUser) {
    const source = await this.getRawSource(id);
    const config = fromJsonString<ApiSourceConfig>(source.config, {});
    const result = await this.fetchRows(source.sourceType, config, 20, user);
    return {
      success: true,
      provider: result.provider,
      recordCount: result.rows.length,
      fields: Array.from(
        new Set(result.rows.flatMap((row) => Object.keys(row))),
      ),
      preview: result.rows.slice(0, 3),
    };
  }

  async syncSource(id: string, user: AuthenticatedUser) {
    const source = await this.getRawSource(id);
    if (!source.isEnabled) {
      throw new BadRequestException('数据源已停用，无法同步');
    }

    await this.prisma.biApiSource.update({
      where: { id },
      data: { syncStatus: 'syncing', lastError: null },
    });

    try {
      const config = fromJsonString<ApiSourceConfig>(source.config, {});
      const fieldMappings = fromJsonString<SyncFieldMapping[]>(
        source.syncField,
        [],
      );
      const result = await this.fetchRows(source.sourceType, config, MAX_SYNC_ROWS, user);
      const imported = await this.uploadService.importExternalRows({
        apiSourceId: source.id,
        shopId: source.shopId,
        dashboardType: source.dashboardType,
        datasetName: `${source.name} - 最新同步`,
        sourceType: source.sourceType,
        sourceName: result.provider,
        rows: result.rows,
        fieldMappings,
        dateField: this.stringValue(config.dateField),
        subjectKeyField: this.stringValue(config.subjectKeyField),
        subjectNameField: this.stringValue(config.subjectNameField),
        groupField: this.stringValue(config.groupField),
        userId: user.id,
      });

      const syncedAt = new Date();
      await this.prisma.biApiSource.update({
        where: { id },
        data: {
          syncStatus: 'success',
          lastSyncAt: syncedAt,
          lastSyncCount: imported.importedRows,
          lastError: null,
        },
      });

      return {
        id,
        syncStatus: 'success',
        recordCount: imported.importedRows,
        skippedRows: imported.skippedRows,
        dataset: imported.dataset,
        lastSyncAt: syncedAt,
        message: `同步完成，共导入 ${imported.importedRows} 条数据`,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.prisma.biApiSource.update({
        where: { id },
        data: {
          syncStatus: 'failed',
          lastError: message.slice(0, 1000),
        },
      });
      if (error instanceof BadRequestException) throw error;
      throw new BadGatewayException(`外部数据同步失败：${message}`);
    }
  }

  /**
   * 「过期才同步」：用于页面打开时的自动同步。
   * 只有距离上次同步超过 minIntervalMinutes（默认 30 分钟）的数据源才会真正拉取，
   * 避免每次刷新页面都去打飞书接口。
   */
  async syncSourcesIfStale(
    options: {
      shopId?: string;
      dashboardType?: string;
      minIntervalMinutes?: number;
    },
    user?: AuthenticatedUser,
  ) {
    const intervalMinutes = Number.isFinite(options.minIntervalMinutes)
      ? Math.max(0, Number(options.minIntervalMinutes))
      : AUTO_SYNC_MIN_INTERVAL_MINUTES;

    const sources = await this.prisma.biApiSource.findMany({
      where: {
        isEnabled: true,
        ...(options.shopId && options.shopId !== '__all__' ? { shopId: options.shopId } : {}),
        ...(options.dashboardType ? { dashboardType: options.dashboardType } : {}),
      },
      select: {
        id: true,
        name: true,
        shopId: true,
        dashboardType: true,
        sourceType: true,
        lastSyncAt: true,
        syncStatus: true,
      },
      orderBy: { updatedAt: 'desc' },
    });

    const now = Date.now();
    const items: Array<Record<string, unknown>> = [];

    for (const source of sources) {
      if (this.syncingSourceIds.has(source.id)) {
        items.push({ id: source.id, name: source.name, synced: false, reason: '正在同步中' });
        continue;
      }

      const lastSyncTime = source.lastSyncAt ? source.lastSyncAt.getTime() : 0;
      const ageMinutes = lastSyncTime ? (now - lastSyncTime) / 60000 : Infinity;
      if (ageMinutes < intervalMinutes) {
        items.push({
          id: source.id,
          name: source.name,
          synced: false,
          reason: `距上次同步仅 ${ageMinutes < 100 ? ageMinutes.toFixed(1) : '∞'} 分钟，跳过`,
          lastSyncAt: source.lastSyncAt,
        });
        continue;
      }

      // 卡在 syncing 且没有超过阈值：上次同步大概率仍在进行
      if (source.syncStatus === 'syncing' && lastSyncTime && now - lastSyncTime < STALE_SYNCING_THRESHOLD_MS) {
        items.push({ id: source.id, name: source.name, synced: false, reason: '上一次同步仍在进行' });
        continue;
      }

      if (!user && source.sourceType === 'internal_entity') {
        items.push({ id: source.id, name: source.name, synced: false, reason: '内部实体数据源需要用户上下文' });
        continue;
      }

      this.syncingSourceIds.add(source.id);
      try {
        const result = await this.syncSource(source.id, user as AuthenticatedUser);
        items.push({
          id: source.id,
          name: source.name,
          synced: true,
          recordCount: result.recordCount,
          message: result.message,
          lastSyncAt: result.lastSyncAt,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        items.push({ id: source.id, name: source.name, synced: false, reason: message });
      } finally {
        this.syncingSourceIds.delete(source.id);
      }
    }

    return {
      items,
      checked: sources.length,
      synced: items.filter((item) => item.synced).length,
      intervalMinutes,
    };
  }

  onModuleInit() {
    if (!AUTO_SYNC_SCHEDULER_ENABLED) return;
    this.logger.log(
      `后台定时同步已启用：每 ${AUTO_SYNC_SCHEDULER_INTERVAL_MS / 60000} 分钟检查一次过期数据源`,
    );
    setTimeout(() => void this.runScheduledAutoSync(), 60 * 1000).unref?.();
    this.autoSyncTimer = setInterval(() => void this.runScheduledAutoSync(), AUTO_SYNC_SCHEDULER_INTERVAL_MS);
    this.autoSyncTimer.unref?.();
  }

  onModuleDestroy() {
    if (this.autoSyncTimer) clearInterval(this.autoSyncTimer);
  }

  private async runScheduledAutoSync() {
    try {
      // multi 模式下定时器不在请求上下文里，必须逐租户执行，
      // 否则只有 _default 的过期数据源会被自动同步。
      const results = await runForEachTenant(
        () =>
          runAsPlatform(() =>
            this.prisma.tenant.findMany({ where: { status: 'active' }, select: { id: true } }),
          ).then((rows) => rows.map((row) => row.id)),
        async () => {
          const result = await this.syncSourcesIfStale({});
          if (result.synced) {
            this.logger.log(
              `定时同步完成：${result.items
                .filter((item) => item.synced)
                .map((item) => `${item.name}(${item.recordCount ?? 0} 条)`)
                .join('、')}`,
            );
          }
        },
      );
      for (const item of results) {
        if (!item.ok) {
          this.logger.warn(
            `定时同步异常 tenant=${item.tenantId}: ${item.error instanceof Error ? item.error.message : String(item.error)}`,
          );
        }
      }
    } catch (error) {
      this.logger.warn(`定时同步异常：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async getSyncHistory(id: string) {
    const source = await this.getRawSource(id);
    const items = source.lastSyncAt || source.lastError
      ? [{
          id: `sync-${source.id}`,
          status: source.syncStatus,
          startTime: source.lastSyncAt ?? source.updatedAt,
          endTime: source.lastSyncAt ?? source.updatedAt,
          recordCount: source.lastSyncCount,
          errorMsg: source.lastError ?? undefined,
        }]
      : [];
    return { items, total: items.length };
  }

  private async fetchRows(
    sourceType: string,
    config: ApiSourceConfig,
    limit: number,
    user?: AuthenticatedUser,
  ): Promise<FetchRowsResult> {
    this.validateConfig(sourceType, config);
    if (sourceType === 'internal_entity') {
      if (!user) throw new ForbiddenException('内部实体数据源需要登录用户上下文');
      return this.fetchInternalEntityRows(config, limit, user);
    }
    if (sourceType === 'feishu_base' || sourceType === 'feishu_cn') {
      return this.fetchFeishuRows(config, 'https://open.feishu.cn', limit, '飞书中国版');
    }
    if (sourceType === 'lark_global') {
      return this.fetchFeishuRows(config, 'https://open.larksuite.com', limit, 'Lark 国际版');
    }
    if (sourceType === 'dingtalk_docs') {
      return this.fetchDingTalkRows(config, limit);
    }
    if (sourceType === 'tencent_docs') {
      return this.fetchGenericRows(
        config,
        limit,
        '腾讯文档',
        this.bearerHeaders(config.accessToken),
      );
    }
    return this.fetchGenericRows(
      config,
      limit,
      'HTTP API',
      this.bearerHeaders(config.accessToken),
    );
  }

  private async fetchInternalEntityRows(
    config: ApiSourceConfig,
    limit: number,
    user: AuthenticatedUser,
  ): Promise<FetchRowsResult> {
    const entityName = this.stringValue(config.entityName);
    const entity = await this.prisma.entityDef.findFirst({
      where: { name: entityName },
      select: { id: true, name: true, label: true, isActive: true },
    });
    if (!entity?.isActive) {
      throw new BadRequestException('内部实体不存在或已停用');
    }
    const scopeWhere = await this.getInternalEntityScope(entity.name, user);
    const records = await this.prisma.record.findMany({
      where: {
        entityId: entity.id,
        deletedAt: null,
        ...scopeWhere,
      },
      orderBy: { updatedAt: 'desc' },
      take: Math.min(Math.max(limit, 1), MAX_SYNC_ROWS),
    });
    const rows = records.map((record) => ({
      ...fromJsonString<Record<string, unknown>>(record.data, {}),
      id: record.id,
      name: record.name,
      assignedTeamId: record.assignedTeamId,
      assignedToId: record.assignedToId,
      createdById: record.createdById,
      updatedById: record.updatedById,
      createdAt: record.createdAt.toISOString(),
      updatedAt: record.updatedAt.toISOString(),
    }));
    return { rows, provider: `内部实体 · ${entity.label}` };
  }

  private async assertInternalEntityAccess(
    config: ApiSourceConfig,
    user: AuthenticatedUser,
  ) {
    const entityName = this.stringValue(config.entityName);
    const entity = await this.prisma.entityDef.findFirst({
      where: { name: entityName },
      select: { id: true, isActive: true },
    });
    if (!entity?.isActive) throw new BadRequestException('内部实体不存在或已停用');
    await this.getInternalEntityScope(entityName, user);
  }

  private async getInternalEntityScope(
    entityName: string,
    user: AuthenticatedUser,
  ): Promise<Record<string, unknown>> {
    if (user.roles.includes('admin')) return {};
    const permissions = user.permissions.filter((permission) =>
      (permission.entity === entityName || permission.entity === '*')
      && (permission.action === 'read' || permission.action === '*'),
    );
    if (!permissions.length) {
      throw new ForbiddenException(`缺少内部实体 ${entityName} 的读取权限`);
    }
    const rank = (scope: string | null) => scope === 'all' ? 2 : scope === 'team' ? 1 : 0;
    const scope = permissions.reduce((current, permission) =>
      rank(permission.scope) > rank(current) ? permission.scope : current,
    'self' as string | null);
    if (scope === 'all') return {};
    if (user.type !== 'user') {
      return { OR: [{ assignedToId: user.id }, { createdById: user.id }] };
    }
    if (scope === 'self') {
      return { OR: [{ assignedToId: user.id }, { createdById: user.id }] };
    }
    const memberships = await this.prisma.teamMember.findMany({
      where: { userId: user.id },
      select: { teamId: true },
    });
    const teamIds = memberships.map((item) => item.teamId);
    const members = teamIds.length
      ? await this.prisma.teamMember.findMany({
          where: { teamId: { in: teamIds } },
          select: { userId: true },
        })
      : [];
    const userIds = Array.from(new Set([user.id, ...members.map((item) => item.userId)]));
    return {
      OR: [
        ...(teamIds.length ? [{ assignedTeamId: { in: teamIds } }] : []),
        { assignedToId: { in: userIds } },
        { createdById: { in: userIds } },
      ],
    };
  }

  private async fetchFeishuRows(
    config: ApiSourceConfig,
    baseUrl: string,
    limit: number,
    provider: string,
  ): Promise<FetchRowsResult> {
    const tokenResponse = await this.fetchJson(
      `${baseUrl}/open-apis/auth/v3/tenant_access_token/internal`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          app_id: config.appId,
          app_secret: config.appSecret,
        }),
      },
    );
    const token = this.stringValue(
      (tokenResponse as Record<string, unknown>).tenant_access_token,
    );
    if (!token) {
      throw new Error(
        this.stringValue((tokenResponse as Record<string, unknown>).msg) ||
          '未获取到 tenant_access_token',
      );
    }

    const rows: Array<Record<string, unknown>> = [];
    let pageToken = '';
    const pageSize = Math.min(
      Math.max(Number(config.pageSize) || 200, 1),
      500,
    );
    do {
      const url = new URL(
        `${baseUrl}/open-apis/bitable/v1/apps/${encodeURIComponent(String(config.appToken))}/tables/${encodeURIComponent(String(config.tableId))}/records`,
      );
      url.searchParams.set('page_size', String(Math.min(pageSize, limit - rows.length)));
      if (pageToken) url.searchParams.set('page_token', pageToken);
      if (config.viewId) url.searchParams.set('view_id', String(config.viewId));

      const payload = await this.fetchJson(url.toString(), {
        headers: { Authorization: `Bearer ${token}` },
      }) as Record<string, unknown>;
      const data = (payload.data ?? {}) as Record<string, unknown>;
      const items = Array.isArray(data.items) ? data.items : [];
      rows.push(
        ...items
          .map((item) => this.normalizeProviderRow(item))
          .filter((item): item is Record<string, unknown> => Boolean(item)),
      );
      pageToken = data.has_more ? this.stringValue(data.page_token) : '';
    } while (pageToken && rows.length < limit);

    return { rows: rows.slice(0, limit), provider };
  }

  private async fetchDingTalkRows(
    config: ApiSourceConfig,
    limit: number,
  ): Promise<FetchRowsResult> {
    const tokenUrl = new URL('https://oapi.dingtalk.com/gettoken');
    tokenUrl.searchParams.set('appkey', String(config.appKey));
    tokenUrl.searchParams.set('appsecret', String(config.appSecret));
    const tokenPayload = await this.fetchJson(tokenUrl.toString()) as Record<string, unknown>;
    const token = this.stringValue(tokenPayload.access_token);
    if (!token) {
      throw new Error(this.stringValue(tokenPayload.errmsg) || '未获取到钉钉 access_token');
    }

    const apiUrl = new URL(String(config.apiUrl));
    apiUrl.searchParams.set('access_token', token);
    return this.fetchGenericRows(
      { ...config, apiUrl: apiUrl.toString() },
      limit,
      '钉钉文档',
    );
  }

  private async fetchGenericRows(
    config: ApiSourceConfig,
    limit: number,
    provider: string,
    extraHeaders: Record<string, string> = {},
  ): Promise<FetchRowsResult> {
    const url = new URL(String(config.apiUrl || config.url));
    for (const [key, value] of Object.entries(config.params ?? {})) {
      if (value !== undefined && value !== null) {
        url.searchParams.set(key, String(value));
      }
    }

    const payload = await this.fetchJson(url.toString(), {
      method: String(config.method || 'GET').toUpperCase(),
      headers: {
        Accept: 'application/json',
        ...(config.headers ?? {}),
        ...extraHeaders,
      },
    });
    const rowValue = this.getByPath(
      payload,
      this.stringValue(config.dataPath) || 'data.rows',
    );
    const fallback = Array.isArray(payload)
      ? payload
      : this.getByPath(payload, 'data.items') ?? this.getByPath(payload, 'items');
    const items = Array.isArray(rowValue)
      ? rowValue
      : Array.isArray(fallback)
        ? fallback
        : [];
    const rows = items
      .map((item) => this.normalizeProviderRow(item))
      .filter((item): item is Record<string, unknown> => Boolean(item))
      .slice(0, limit);
    return { rows, provider };
  }

  private async fetchJson(url: string, init: RequestInit = {}) {
    this.assertAllowedUrl(url);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20_000);
    try {
      const response = await fetch(url, {
        ...init,
        signal: controller.signal,
      });
      const text = await response.text();
      if (text.length > MAX_RESPONSE_BYTES) {
        throw new Error('外部接口响应超过 10MB 限制');
      }
      if (!response.ok) {
        throw new Error(`接口返回 HTTP ${response.status}: ${text.slice(0, 300)}`);
      }
      try {
        return JSON.parse(text) as unknown;
      } catch {
        throw new Error('外部接口返回的不是有效 JSON');
      }
    } finally {
      clearTimeout(timeout);
    }
  }

  private assertAllowedUrl(value: string) {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new BadRequestException('外部接口 URL 格式无效');
    }
    const localHttp =
      url.protocol === 'http:' &&
      ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
    if (url.protocol !== 'https:' && !localHttp) {
      throw new BadRequestException('外部接口必须使用 HTTPS');
    }
    if (url.username || url.password) {
      throw new BadRequestException('URL 中不能包含用户名或密码');
    }
  }

  private normalizeProviderRow(value: unknown): Record<string, unknown> | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const record = value as Record<string, unknown>;
    const raw = record.fields && typeof record.fields === 'object'
      ? record.fields as Record<string, unknown>
      : record;
    return Object.fromEntries(
      Object.entries(raw).map(([key, item]) => [key, this.normalizeCellValue(item)]),
    );
  }

  private normalizeCellValue(value: unknown): unknown {
    if (Array.isArray(value)) {
      const normalized = value.map((item) => this.normalizeCellValue(item));
      return normalized.every((item) => typeof item !== 'object')
        ? normalized.join(', ')
        : JSON.stringify(normalized);
    }
    if (value && typeof value === 'object') {
      const item = value as Record<string, unknown>;
      for (const key of ['text', 'name', 'value', 'link']) {
        if (item[key] !== undefined && typeof item[key] !== 'object') {
          return item[key];
        }
      }
      return JSON.stringify(item);
    }
    return value;
  }

  private getByPath(value: unknown, path: string): unknown {
    if (!path) return value;
    return path.split('.').filter(Boolean).reduce<unknown>((current, key) => {
      if (!current || typeof current !== 'object') return undefined;
      return (current as Record<string, unknown>)[key];
    }, value);
  }

  private bearerHeaders(token: unknown): Record<string, string> {
    const value = this.stringValue(token);
    return value ? { Authorization: `Bearer ${value}` } : {};
  }

  private validateConfig(sourceType: string, config: ApiSourceConfig) {
    const required: Record<string, string[]> = {
      feishu_base: ['appId', 'appSecret', 'appToken', 'tableId'],
      feishu_cn: ['appId', 'appSecret', 'appToken', 'tableId'],
      lark_global: ['appId', 'appSecret', 'appToken', 'tableId'],
      tencent_docs: ['apiUrl', 'accessToken'],
      dingtalk_docs: ['appKey', 'appSecret', 'apiUrl'],
      http_api: [config.apiUrl ? 'apiUrl' : 'url'],
      internal_entity: ['entityName', 'dateField'],
    };
    const missing = (required[sourceType] ?? []).filter(
      (key) => !this.stringValue(config[key]),
    );
    if (missing.length) {
      throw new BadRequestException(`数据源配置缺少：${missing.join(', ')}`);
    }
    const endpoint = this.stringValue(config.apiUrl || config.url);
    if (endpoint) this.assertAllowedUrl(endpoint);
  }

  private assertSourceType(sourceType: string) {
    if (!SOURCE_TYPES.has(sourceType)) {
      throw new BadRequestException('不支持的数据源类型');
    }
  }

  private async assertReferences(shopId: string, dashboardType: string) {
    if (dashboardType === 'overview') {
      throw new BadRequestException('保留看板标识 overview 不可绑定数据源');
    }
    const [shop, dashboard] = await Promise.all([
      this.prisma.biShop.findUnique({ where: { id: shopId }, select: { id: true } }),
      this.prisma.biDashboardDefinition.findFirst({
        where: { key: dashboardType },
        select: { id: true, isActive: true },
      }),
    ]);
    if (!shop) throw new BadRequestException('店铺不存在');
    if (!dashboard?.isActive) throw new BadRequestException('看板实体不存在或已停用');
  }

  private async getRawSource(id: string) {
    const source = await this.prisma.biApiSource.findUnique({ where: { id } });
    if (!source) throw new NotFoundException('数据源不存在');
    return source;
  }

  private serializeSyncField(value?: SyncFieldMapping[] | string) {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value === 'string') {
      try {
        const parsed = JSON.parse(value);
        return Array.isArray(parsed) ? toJsonString(parsed) : null;
      } catch {
        throw new BadRequestException('同步字段配置不是有效 JSON');
      }
    }
    return toJsonString(value);
  }

  private mergeConfig(current: ApiSourceConfig, incoming: ApiSourceConfig) {
    const next: ApiSourceConfig = { ...current, ...incoming };
    for (const key of SENSITIVE_KEYS) {
      const value = incoming[key];
      if (value === undefined || value === '' || value === SECRET_MASK) {
        next[key] = current[key];
      }
    }
    const incomingHeaders = incoming.headers;
    if (incomingHeaders && current.headers) {
      next.headers = { ...current.headers, ...incomingHeaders };
      for (const [key, value] of Object.entries(incomingHeaders)) {
        if (value === SECRET_MASK) next.headers[key] = current.headers[key];
      }
    }
    return next;
  }

  private sanitizeConfig(config: ApiSourceConfig) {
    const safe: ApiSourceConfig = { ...config };
    for (const key of SENSITIVE_KEYS) {
      if (safe[key]) safe[key] = SECRET_MASK;
    }
    if (safe.headers) {
      safe.headers = { ...safe.headers };
      for (const key of Object.keys(safe.headers)) {
        if (/authorization|token|api[-_]?key/i.test(key)) {
          safe.headers[key] = SECRET_MASK;
        }
      }
    }
    return safe;
  }

  private stringValue(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
  }

  private transformSource(source: {
    id: string;
    shopId: string;
    dashboardType: string;
    sourceType: string;
    name: string;
    config: string;
    syncField: string | null;
    syncStatus: string;
    lastSyncAt: Date | null;
    lastSyncCount: number;
    lastError: string | null;
    isEnabled: boolean;
    createdById: string | null;
    createdAt: Date;
    updatedAt: Date;
  }) {
    const config = fromJsonString<ApiSourceConfig>(source.config, {});
    return {
      ...source,
      config: this.sanitizeConfig(config),
      syncField: fromJsonString<SyncFieldMapping[]>(source.syncField, []),
    };
  }
}
