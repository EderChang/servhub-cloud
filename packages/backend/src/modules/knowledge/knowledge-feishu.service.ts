import { currentTenantId } from '../../common/tenant';
import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { toJsonString, fromJsonString } from '../../common/utils';
import { DocxRenderer, OBJ_TYPE_LABEL, escapeHtml, textToHtml } from './knowledge-docx';
import { renderBitableTable, renderGridTable } from './knowledge-sheet';
import { promises as fs } from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { getUploadDir } from '../attachments/attachments.service';
import { buildExcerpt, buildSearchText } from './knowledge.service';

/** 飞书集成配置（存在 KnowledgeIntegration.config 里） */
export interface FeishuKnowledgeConfig {
  /** 自建应用 App ID */
  appId?: string;
  /** 自建应用 App Secret */
  appSecret?: string;
  /** API 域名：feishu=open.feishu.cn，larksuite=open.larksuite.com */
  apiBase?: 'feishu' | 'larksuite';
  /** 组织 Web 域名，如 https://xxx.feishu.cn，用于生成「打开原文」链接 */
  webBase?: string;
}

interface FeishuNode {
  space_id: string;
  node_token: string;
  obj_token: string;
  obj_type: string;
  parent_node_token?: string;
  node_type?: string;
  origin_node_token?: string;
  title: string;
  has_child?: boolean;
  has_perm?: boolean;
}

export interface FeishuSpace {
  spaceId: string;
  name: string;
  description: string;
  spaceType: string;
  visibility: string;
}

export interface FeishuTreeNode {
  token: string;
  title: string;
  objType: string;
  hasChild: boolean;
  url: string | null;
  children?: FeishuTreeNode[];
}

const API_BASES: Record<string, string> = {
  feishu: 'https://open.feishu.cn',
  larksuite: 'https://open.larksuite.com',
};

/** 单次同步最多抓取的节点数，避免误点整库导致长时间占用 */
const MAX_IMPORT_NODES = 800;
/** 电子表格：单表最多同步的行/列（飞书默认网格常远大于真实数据） */
const MAX_SHEET_ROWS = 500;
const MAX_SHEET_COLS = 50;
/** 多维表格：单表最多同步的记录数与分页数 */
const MAX_BITABLE_RECORDS = 500;
const BITABLE_PAGE_SIZE = 200;
/** 单篇文档最多落盘的图片数（防止超大文档拖慢同步） */
const MAX_IMAGES_PER_DOC = 120;
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
/** 平台内上传图片上限（前端会先压到 1600px webp，这里只兜底） */
const MAX_LOCAL_IMAGE_BYTES = 5 * 1024 * 1024;
/** 图片落盘目录（在 uploads 卷内，容器重建不丢） */
const MEDIA_SUBDIR = 'knowledge';
const REQUEST_TIMEOUT_MS = 20_000;
/**
 * 飞书写入时同步维护派生列：excerpt（列表摘要）与 searchText（检索镜像）。
 * 少了这一步，同步进来的文档在知识库里搜不到、列表也不显示摘要。
 */
function derivedContent(title: string, content: string) {
  return {
    excerpt: buildExcerpt(content, undefined, 300),
    searchText: buildSearchText({ title, content }),
  };
}
const IMAGE_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/bmp': 'bmp',
  'image/svg+xml': 'svg',
};

@Injectable()
export class KnowledgeFeishuService {
  private readonly logger = new Logger(KnowledgeFeishuService.name);
  /** appId → { token, expireAt } */
  private tokenCache = new Map<string, { token: string; expireAt: number }>();

  constructor(private readonly prisma: PrismaService) {}

  // ────────────────────────────── 配置 ──────────────────────────────

  private async readConfig(): Promise<FeishuKnowledgeConfig> {
    const row = await this.prisma.knowledgeIntegration.findFirst({
      where: { type: 'feishu' },
    });
    return row ? fromJsonString<FeishuKnowledgeConfig>(row.config, {}) : {};
  }

  async getConfig() {
    const [row, config] = await Promise.all([
      this.prisma.knowledgeIntegration.findFirst({ where: { type: 'feishu' } }),
      this.readConfig(),
    ]);
    return {
      appId: config.appId ?? '',
      hasSecret: Boolean(config.appSecret),
      apiBase: config.apiBase ?? 'feishu',
      webBase: config.webBase ?? '',
      status: row?.status ?? 'inactive',
      lastError: row?.lastError ?? null,
      lastTestAt: row?.lastTestAt ?? null,
      updatedAt: row?.updatedAt ?? null,
    };
  }

  async saveConfig(
    input: FeishuKnowledgeConfig & { clearSecret?: boolean },
    user: AuthenticatedUser,
  ) {
    const current = await this.readConfig();
    const next: FeishuKnowledgeConfig = {
      appId: (input.appId ?? current.appId ?? '').trim(),
      appSecret: input.clearSecret
        ? ''
        : input.appSecret?.trim()
          ? input.appSecret.trim()
          : current.appSecret ?? '',
      apiBase: input.apiBase ?? current.apiBase ?? 'feishu',
      webBase: (input.webBase ?? current.webBase ?? '').trim().replace(/\/+$/, ''),
    };
    if (!next.appId || (!next.appSecret && !input.clearSecret)) {
      throw new BadRequestException('请填写 App ID 与 App Secret');
    }
    if (next.apiBase !== 'feishu' && next.apiBase !== 'larksuite') {
      next.apiBase = 'feishu';
    }
    await this.prisma.knowledgeIntegration.upsert({
      where: { tenantId_type: { tenantId: currentTenantId(), type: 'feishu' } },
      create: {
        type: 'feishu',
        config: toJsonString(next),
        status: 'inactive',
        updatedById: user?.id ?? null,
      },
      update: {
        config: toJsonString(next),
        status: 'inactive',
        lastError: null,
        updatedById: user?.id ?? null,
      },
    });
    this.tokenCache.clear();
    return this.getConfig();
  }

  private async requireConfig(): Promise<FeishuKnowledgeConfig & { appId: string; appSecret: string }> {
    const config = await this.readConfig();
    if (!config.appId || !config.appSecret) {
      throw new BadRequestException('尚未配置飞书应用，请先在「飞书同步」里填写 App ID 与 App Secret');
    }
    return {
      ...config,
      appId: config.appId,
      appSecret: config.appSecret,
    };
  }

  private apiBase(config: FeishuKnowledgeConfig): string {
    return API_BASES[config.apiBase ?? 'feishu'] ?? API_BASES.feishu;
  }

  private docUrl(config: FeishuKnowledgeConfig, node: FeishuNode): string | null {
    if (!config.webBase) return null;
    return `${config.webBase}/wiki/${node.node_token}`;
  }

  // ────────────────────────────── HTTP ──────────────────────────────

  private async tenantToken(config: FeishuKnowledgeConfig): Promise<string> {
    const key = `${config.appId}:${config.apiBase}`;
    const cached = this.tokenCache.get(key);
    if (cached && cached.expireAt > Date.now() + 60_000) return cached.token;

    const payload = await this.request<{ tenant_access_token?: string; msg?: string }>(
      `${this.apiBase(config)}/open-apis/auth/v3/tenant_access_token/internal`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ app_id: config.appId, app_secret: config.appSecret }),
      },
    );
    if (!payload.tenant_access_token) {
      throw new BadGatewayException(payload.msg || '获取飞书 tenant_access_token 失败');
    }
    this.tokenCache.set(key, {
      token: payload.tenant_access_token,
      expireAt: Date.now() + 90 * 60_000,
    });
    return payload.tenant_access_token;
  }

  private async request<T>(url: string, init: RequestInit = {}): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await fetch(url, { ...init, signal: controller.signal });
      const text = await res.text();
      let json: Record<string, unknown> = {};
      try {
        json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
      } catch {
        throw new BadGatewayException(`飞书返回了非 JSON 响应（HTTP ${res.status}）`);
      }
      const code = Number(json.code ?? 0);
      if (!res.ok || (code !== 0 && code !== undefined && !Number.isNaN(code))) {
        const msg = String(json.msg ?? json.message ?? `HTTP ${res.status}`);
        throw new BadGatewayException(`飞书接口错误：${msg}`);
      }
      return (json.data ?? json) as T;
    } catch (error) {
      if (error instanceof BadGatewayException) throw error;
      const message = error instanceof Error ? error.message : String(error);
      throw new BadGatewayException(
        message.includes('abort') ? '飞书接口超时，请稍后重试' : `调用飞书接口失败：${message}`,
      );
    } finally {
      clearTimeout(timer);
    }
  }

  private async apiGet<T>(config: FeishuKnowledgeConfig, path: string, query: Record<string, string | number | undefined> = {}) {
    const token = await this.tenantToken(config);
    const url = new URL(`${this.apiBase(config)}${path}`);
    Object.entries(query).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') {
        url.searchParams.set(key, String(value));
      }
    });
    return this.request<T>(url.toString(), {
      headers: { Authorization: `Bearer ${token}` },
    });
  }

  private async apiPost<T>(
    config: FeishuKnowledgeConfig,
    path: string,
    body: Record<string, unknown> = {},
    query: Record<string, string | number | undefined> = {},
  ) {
    const token = await this.tenantToken(config);
    const url = new URL(`${this.apiBase(config)}${path}`);
    Object.entries(query).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') {
        url.searchParams.set(key, String(value));
      }
    });
    return this.request<T>(url.toString(), {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  // ────────────────────────────── 测试 / 空间 / 节点 ──────────────────────────────

  async testConnection(user?: AuthenticatedUser) {
    try {
      const config = await this.requireConfig();
      await this.tenantToken(config);
      const spaces = await this.listSpaces();
      await this.prisma.knowledgeIntegration.updateMany({
        where: { type: 'feishu' },
        data: {
          status: 'active',
          lastError: null,
          lastTestAt: new Date(),
          updatedById: user?.id ?? null,
        },
      });
      return {
        ok: true,
        spaceCount: spaces.length,
        message: spaces.length
          ? `连接成功，可访问 ${spaces.length} 个知识空间`
          : '凭证有效，但应用还不在任何知识空间里（可访问 0 个）。可在飞书把应用/机器人加入知识空间后再刷新，或改用「粘贴文档链接导入」',
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.prisma.knowledgeIntegration
        .updateMany({ where: { type: 'feishu' }, data: { status: 'error', lastError: message.slice(0, 500) } })
        .catch(() => undefined);
      throw error;
    }
  }

  async listSpaces(): Promise<FeishuSpace[]> {
    const config = await this.requireConfig();
    const items: FeishuSpace[] = [];
    let pageToken = '';
    do {
      const data = await this.apiGet<{
        items?: Array<Record<string, unknown>>;
        has_more?: boolean;
        page_token?: string;
      }>(config, '/open-apis/wiki/v2/spaces', { page_size: 50, page_token: pageToken });
      for (const item of data.items ?? []) {
        items.push({
          spaceId: String(item.space_id ?? ''),
          name: String(item.name ?? '未命名空间'),
          description: String(item.description ?? ''),
          spaceType: String(item.space_type ?? ''),
          visibility: String(item.visibility ?? ''),
        });
      }
      pageToken = data.has_more ? String(data.page_token ?? '') : '';
    } while (pageToken && items.length < 200);
    return items.filter((item) => item.spaceId);
  }

  private mapNode(raw: Record<string, unknown>): FeishuNode {
    return {
      space_id: String(raw.space_id ?? ''),
      node_token: String(raw.node_token ?? ''),
      obj_token: String(raw.obj_token ?? ''),
      obj_type: String(raw.obj_type ?? ''),
      parent_node_token: raw.parent_node_token ? String(raw.parent_node_token) : undefined,
      node_type: raw.node_type ? String(raw.node_type) : undefined,
      title: String(raw.title ?? '未命名'),
      has_child: Boolean(raw.has_child),
      has_perm: raw.has_perm === undefined ? true : Boolean(raw.has_perm),
    };
  }

  async listNodes(spaceId: string, parentToken?: string): Promise<FeishuTreeNode[]> {
    if (!spaceId) throw new BadRequestException('缺少知识空间 ID');
    const config = await this.requireConfig();
    const result: FeishuTreeNode[] = [];
    let pageToken = '';
    do {
      const data = await this.apiGet<{
        items?: Array<Record<string, unknown>>;
        has_more?: boolean;
        page_token?: string;
      }>(config, `/open-apis/wiki/v2/spaces/${encodeURIComponent(spaceId)}/nodes`, {
        page_size: 50,
        parent_node_token: parentToken,
        page_token: pageToken,
      });
      for (const item of data.items ?? []) {
        const node = this.mapNode(item);
        if (!node.node_token) continue;
        result.push({
          token: node.node_token,
          title: node.title,
          objType: node.obj_type,
          hasChild: Boolean(node.has_child),
          url: this.docUrl(config, node),
        });
      }
      pageToken = data.has_more ? String(data.page_token ?? '') : '';
    } while (pageToken && result.length < 500);
    return result;
  }

  private async getNode(config: FeishuKnowledgeConfig, nodeToken: string): Promise<FeishuNode> {
    const data = await this.apiGet<{ node?: Record<string, unknown> }>(
      config,
      '/open-apis/wiki/v2/spaces/get_node',
      { token: nodeToken, obj_type: 'wiki' },
    );
    const raw = data.node;
    if (!raw) throw new NotFoundException('飞书节点不存在或无权限');
    return this.mapNode(raw);
  }

  // ────────────────────────────── 导入 ──────────────────────────────

  async importNodes(
    input: {
      spaceId: string;
      tokens: string[];
      parentId?: string | null;
      projectId?: string | null;
      includeDescendants?: boolean;
    },
    user: AuthenticatedUser,
  ) {
    const spaceId = input.spaceId;
    const tokens = Array.from(new Set((input.tokens ?? []).filter(Boolean)));
    if (!tokens.length) throw new BadRequestException('请选择要导入的飞书节点');
    const config = await this.requireConfig();

    // 校验目标父级
    let parentId = input.parentId ?? null;
    if (parentId) {
      const parent = await this.prisma.knowledgeDoc.findFirst({
        where: { id: parentId, deletedAt: null },
        select: { id: true },
      });
      if (!parent) throw new BadRequestException('目标父级不存在');
    }

    const counters = { created: 0, updated: 0, failed: 0, total: 0 };
    const failures: Array<{ title: string; error: string }> = [];
    const includeDescendants = input.includeDescendants !== false;

    const walk = async (token: string, targetParentId: string | null, depth: number): Promise<void> => {
      if (counters.total >= MAX_IMPORT_NODES) return;
      counters.total += 1;
      let node: FeishuNode;
      try {
        node = await this.getNode(config, token);
      } catch (error) {
        counters.failed += 1;
        failures.push({ title: token, error: error instanceof Error ? error.message : String(error) });
        return;
      }

      try {
        // 先按「同一空间 + node_token」找；找不到再跨空间找一次：
        // 飞书里把节点挪到别的知识空间时 node_token 不变，不该重复建一份
        let existing = await this.prisma.knowledgeDoc.findFirst({
          where: {
            deletedAt: null,
            sourceToken: node.node_token,
            sourceSpaceId: spaceId,
          },
        });
        if (!existing) {
          existing = await this.prisma.knowledgeDoc.findFirst({
            where: { deletedAt: null, source: 'feishu', sourceToken: node.node_token },
          });
        }

        let docId: string;
        if (existing) {
          const content = await this.buildContent(config, node).catch(() => null);
          // 飞书里挪过目录：按本次导入选择的目标父级更新，避免层级不同步
          const parentChanged = (existing.parentId ?? null) !== (targetParentId ?? null);
          await this.prisma.knowledgeDoc.update({
            where: { id: existing.id },
            data: {
              title: node.title,
              ...(content !== null ? { content, ...derivedContent(node.title, content) } : {}),
              ...(parentChanged ? { parentId: targetParentId } : {}),
              sourceSpaceId: spaceId,
              sourceObjToken: node.obj_token,
              sourceObjType: node.obj_type,
              sourceUrl: this.docUrl(config, node),
              syncedAt: new Date(),
              updatedById: user?.id ?? null,
            },
          });
          docId = existing.id;
          counters.updated += 1;
        } else {
          const content = await this.buildContent(config, node).catch((error) => {
            const message = error instanceof Error ? error.message : String(error);
            return `<p style="color:#aaa">飞书内容同步失败：${escapeHtml(message)}</p>`;
          });
          const created = await this.prisma.knowledgeDoc.create({
            data: {
              title: node.title,
              content,
              ...derivedContent(node.title, content),
              type: 'document',
              parentId: targetParentId,
              projectId: input.projectId || null,
              source: 'feishu',
              sourceSpaceId: spaceId,
              sourceToken: node.node_token,
              sourceObjToken: node.obj_token,
              sourceObjType: node.obj_type,
              sourceUrl: this.docUrl(config, node),
              syncedAt: new Date(),
              createdById: user?.id ?? null,
              updatedById: user?.id ?? null,
            },
          });
          docId = created.id;
          counters.created += 1;
        }

        if (includeDescendants && node.has_child && depth < 6) {
          const children = await this.listNodes(spaceId, node.node_token).catch(() => []);
          for (const child of children) {
            if (counters.total >= MAX_IMPORT_NODES) break;
            await walk(child.token, docId, depth + 1);
          }
        }
      } catch (error) {
        counters.failed += 1;
        failures.push({
          title: node.title,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    };

    for (const token of tokens) {
      await walk(token, parentId, 0);
    }

    return {
      ...counters,
      truncated: counters.total >= MAX_IMPORT_NODES,
      failures: failures.slice(0, 20),
    };
  }

  /**
   * 解析飞书链接，取出可用的 token。
   * 支持知识库节点（/wiki/）、新版文档（/docx/）、旧版文档（/docs/）、
   * 电子表格（/sheets/）、多维表格（/base/），也接受直接粘贴 token。
   */
  parseLink(input: string): {
    kind: 'wiki' | 'docx' | 'doc' | 'sheet' | 'bitable';
    token: string;
  } {
    const raw = String(input ?? '').trim();
    if (!raw) throw new BadRequestException('请填写飞书文档链接');
    const patterns: Array<{ kind: 'wiki' | 'docx' | 'doc' | 'sheet' | 'bitable'; re: RegExp }> = [
      { kind: 'wiki', re: /\/wiki\/([A-Za-z0-9_-]{6,})/ },
      { kind: 'docx', re: /\/docx\/([A-Za-z0-9_-]{6,})/ },
      { kind: 'doc', re: /\/docs\/([A-Za-z0-9_-]{6,})/ },
      { kind: 'sheet', re: /\/sheets\/([A-Za-z0-9_-]{6,})/ },
      { kind: 'bitable', re: /\/base\/([A-Za-z0-9_-]{6,})/ },
    ];
    for (const item of patterns) {
      const matched = raw.match(item.re);
      if (matched) return { kind: item.kind, token: matched[1] };
    }
    // 允许直接粘贴 token（飞书文档 token 一般是 20+ 位字母数字）
    if (/^[A-Za-z0-9_-]{10,}$/.test(raw)) return { kind: 'docx', token: raw };
    throw new BadRequestException(
      '无法识别该链接，请粘贴飞书文档/知识库页面地址（包含 /wiki/、/docx/、/sheets/ 或 /base/ 的完整 URL）',
    );
  }

  private async docxTitle(config: FeishuKnowledgeConfig, documentId: string): Promise<string> {
    const data = await this.apiGet<{ document?: { title?: string } }>(
      config,
      `/open-apis/docx/v1/documents/${encodeURIComponent(documentId)}`,
    ).catch(() => ({ document: undefined }));
    return String(data.document?.title ?? '').trim() || '未命名飞书文档';
  }

  /** 表格类文档的标题（电子表格 / 多维表格） */
  private async tableTitle(
    config: FeishuKnowledgeConfig,
    kind: 'sheet' | 'bitable',
    token: string,
  ): Promise<string> {
    try {
      if (kind === 'sheet') {
        const data = await this.apiGet<{ spreadsheet?: { title?: string } }>(
          config,
          `/open-apis/sheets/v3/spreadsheets/${encodeURIComponent(token)}`,
        );
        return String(data.spreadsheet?.title ?? '').trim() || '未命名飞书表格';
      }
      const data = await this.apiGet<{ app?: { name?: string } }>(
        config,
        `/open-apis/bitable/v1/apps/${encodeURIComponent(token)}`,
      );
      return String(data.app?.name ?? '').trim() || '未命名多维表格';
    } catch {
      return kind === 'sheet' ? '未命名飞书表格' : '未命名多维表格';
    }
  }

  /** 按链接导入（不依赖知识空间列表，适合只授权了单篇文档的场景） */
  async importByLink(
    input: {
      url: string;
      parentId?: string | null;
      projectId?: string | null;
      includeDescendants?: boolean;
    },
    user: AuthenticatedUser,
  ) {
    const config = await this.requireConfig();
    const parsed = this.parseLink(input.url);

    // 知识库节点：交给通用导入流程，可一并带出子节点
    if (parsed.kind === 'wiki') {
      const node = await this.getNode(config, parsed.token);
      if (!node.space_id) {
        throw new BadRequestException('无法获取该知识库节点所属空间，请检查应用是否已加入对应知识空间');
      }
      return this.importNodes(
        {
          spaceId: node.space_id,
          tokens: [node.node_token],
          parentId: input.parentId ?? null,
          projectId: input.projectId ?? null,
          includeDescendants: input.includeDescendants,
        },
        user,
      );
    }

    // 普通云文档：直接按文档 token 抓内容
    let parentId = input.parentId ?? null;
    if (parentId) {
      const parent = await this.prisma.knowledgeDoc.findFirst({
        where: { id: parentId, deletedAt: null },
        select: { id: true },
      });
      if (!parent) throw new BadRequestException('目标父级不存在');
    }

    const title =
      parsed.kind === 'sheet' || parsed.kind === 'bitable'
        ? await this.tableTitle(config, parsed.kind, parsed.token)
        : await this.docxTitle(config, parsed.token);
    const content = await this.buildContentByToken(config, parsed.kind, parsed.token);
    const webPath: Record<string, string> = {
      doc: 'docs',
      docx: 'docx',
      sheet: 'sheets',
      bitable: 'base',
    };
    const sourceUrl = config.webBase
      ? `${config.webBase}/${webPath[parsed.kind] ?? 'docx'}/${parsed.token}`
      : String(input.url).trim();

    const existing = await this.prisma.knowledgeDoc.findFirst({
      where: { deletedAt: null, source: 'feishu', sourceObjToken: parsed.token },
    });

    let result: { created: number; updated: number };
    if (existing) {
      await this.prisma.knowledgeDoc.update({
        where: { id: existing.id },
        data: {
          title,
          content,
          ...derivedContent(title, content),
          sourceObjType: parsed.kind,
          sourceUrl,
          syncedAt: new Date(),
          updatedById: user?.id ?? null,
        },
      });
      result = { created: 0, updated: 1 };
    } else {
      await this.prisma.knowledgeDoc.create({
        data: {
          title,
          content,
          ...derivedContent(title, content),
          type: 'document',
          parentId,
          projectId: input.projectId || null,
          source: 'feishu',
          sourceSpaceId: '',
          sourceToken: parsed.token,
          sourceObjToken: parsed.token,
          sourceObjType: parsed.kind,
          sourceUrl,
          syncedAt: new Date(),
          createdById: user?.id ?? null,
          updatedById: user?.id ?? null,
        },
      });
      result = { created: 1, updated: 0 };
    }

    return { ...result, failed: 0, total: 1, truncated: false, failures: [] as Array<{ title: string; error: string }> };
  }

  /** 重新同步一个已导入文档 */
  async syncDoc(id: string, user: AuthenticatedUser) {
    const doc = await this.prisma.knowledgeDoc.findFirst({ where: { id, deletedAt: null } });
    if (!doc) throw new NotFoundException('文档不存在');
    if (doc.source !== 'feishu' || !doc.sourceToken) {
      throw new BadRequestException('该文档不是飞书同步文档');
    }
    const config = await this.requireConfig();
    // 通过「链接导入」进来的普通云文档/表格没有知识库节点，直接按 token 拉内容
    if (!doc.sourceSpaceId && doc.sourceObjToken) {
      const objType = String(doc.sourceObjType ?? 'docx');
      const content = await this.buildContentByToken(config, objType, doc.sourceObjToken);
      const title =
        objType === 'sheet' || objType === 'bitable'
          ? await this.tableTitle(config, objType, doc.sourceObjToken)
          : doc.title;
      const updated = await this.prisma.knowledgeDoc.update({
        where: { id: doc.id },
        data: {
          title,
          content,
          ...derivedContent(title, content),
          syncedAt: new Date(),
          updatedById: user?.id ?? null,
        },
      });
      return { success: true, title: updated.title, updatedAt: updated.updatedAt };
    }
    const node = await this.getNode(config, doc.sourceToken);
    const content = await this.buildContent(config, node);
    // 飞书里改过目录层级：把平台内的 parentId 跟着挪到对应的父文档下
    const nextParentId = await this.resolveFeishuParentId(doc, node);
    const updated = await this.prisma.knowledgeDoc.update({
      where: { id: doc.id },
      data: {
        title: node.title || doc.title,
        content,
        ...derivedContent(node.title || doc.title, content),
        ...(nextParentId !== undefined ? { parentId: nextParentId } : {}),
        ...(node.space_id && node.space_id !== doc.sourceSpaceId
          ? { sourceSpaceId: node.space_id }
          : {}),
        sourceObjToken: node.obj_token,
        sourceObjType: node.obj_type,
        sourceUrl: this.docUrl(config, node),
        syncedAt: new Date(),
        updatedById: user?.id ?? null,
      },
    });
    return { success: true, title: updated.title, updatedAt: updated.updatedAt };
  }

  /**
   * 把飞书节点的父节点映射成平台内的父文档 id。
   *
   * 返回 undefined = 不改动当前层级（父节点没导入平台 / 会形成环 / 飞书上是根节点
   * 但平台内是手动挂载的，保持原位更安全）。
   */
  private async resolveFeishuParentId(
    doc: { id: string; parentId: string | null; sourceSpaceId: string | null },
    node: FeishuNode,
  ): Promise<string | null | undefined> {
    if (!node.parent_node_token) return undefined;
    const parent = await this.prisma.knowledgeDoc.findFirst({
      where: {
        deletedAt: null,
        source: 'feishu',
        sourceToken: node.parent_node_token,
        ...(doc.sourceSpaceId ? { sourceSpaceId: doc.sourceSpaceId } : {}),
      },
      select: { id: true },
    });
    if (!parent || parent.id === doc.id) return undefined;
    if (await this.wouldCreateCycle(doc.id, parent.id)) return undefined;
    return parent.id;
  }

  /** 防止飞书层级变化后把文档挂到自己的后代下，导致知识树成环 */
  private async wouldCreateCycle(id: string, parentId: string): Promise<boolean> {
    let cursor: string | null = parentId;
    for (let depth = 0; depth < 50 && cursor; depth += 1) {
      const current: string = cursor;
      if (current === id) return true;
      const row: { parentId: string | null } | null = await this.prisma.knowledgeDoc.findUnique({
        where: { id: current },
        select: { parentId: true },
      });
      cursor = row?.parentId ?? null;
    }
    return false;
  }

  /** 重新同步所有飞书文档（上限 100 篇，逐个进行） */
  async syncAll(user: AuthenticatedUser) {
    const docs = await this.prisma.knowledgeDoc.findMany({
      where: { deletedAt: null, source: 'feishu', sourceToken: { not: null } },
      select: { id: true, title: true },
      orderBy: { updatedAt: 'asc' },
      take: 100,
    });
    let synced = 0;
    const failures: Array<{ title: string; error: string }> = [];
    for (const doc of docs) {
      try {
        await this.syncDoc(doc.id, user);
        synced += 1;
      } catch (error) {
        failures.push({
          title: doc.title,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return { total: docs.length, synced, failures: failures.slice(0, 20) };
  }

  // ────────────────────────────── 内容转换 ──────────────────────────────

  private async buildContent(config: FeishuKnowledgeConfig, node: FeishuNode): Promise<string> {
    if (!node.obj_token) return '';
    if (node.obj_type === 'docx') {
      return this.docxToHtml(config, node.obj_token);
    }
    if (node.obj_type === 'doc') {
      return this.legacyDocToHtml(config, node.obj_token);
    }
    if (node.obj_type === 'sheet') {
      return this.sheetToHtml(config, node.obj_token);
    }
    if (node.obj_type === 'bitable') {
      return this.bitableToHtml(config, node.obj_token);
    }
    // 文件 / 思维笔记 / 幻灯片等：保留链接与提示
    const label = OBJ_TYPE_LABEL[node.obj_type] ?? '飞书文档';
    const url = this.docUrl(config, node);
    const link = url
      ? `<a href="${escapeHtml(url)}" target="_blank" rel="noreferrer">在飞书中打开</a>`
      : '请在飞书中打开查看';
    return `<blockquote><p>该节点是${label}，平台内暂不支持直接渲染。${link}</p></blockquote>`;
  }

  /** 按对象类型抓正文（供链接导入 / 重新同步复用） */
  private async buildContentByToken(
    config: FeishuKnowledgeConfig,
    objType: string,
    token: string,
  ): Promise<string> {
    switch (objType) {
      case 'doc':
        return this.legacyDocToHtml(config, token);
      case 'sheet':
        return this.sheetToHtml(config, token);
      case 'bitable':
        return this.bitableToHtml(config, token);
      default:
        return this.docxToHtml(config, token);
    }
  }

  /** 权限不足时给出可操作提示，其它错误原样抛出 */
  private scopeError(error: unknown, scope: string): Error {
    const message = error instanceof Error ? error.message : String(error);
    if (/99991672|99991663|permission|forbidden|权限|HTTP 403/i.test(message)) {
      return new BadRequestException(
        `飞书应用缺少${scope}权限，请在开放平台「权限管理」中添加并发布版本后再同步`,
      );
    }
    return error instanceof Error ? error : new Error(message);
  }

  /** 电子表格：逐个工作表读取单元格，渲染为 HTML 表格 */
  private async sheetToHtml(
    config: FeishuKnowledgeConfig,
    spreadsheetToken: string,
  ): Promise<string> {
    type SheetMeta = {
      sheet_id?: string;
      title?: string;
      hidden?: boolean;
      grid_properties?: { row_count?: number; column_count?: number };
      merges?: Array<Record<string, number>>;
    };
    let sheets: SheetMeta[] = [];
    try {
      const data = await this.apiGet<{ sheets?: SheetMeta[] }>(
        config,
        `/open-apis/sheets/v3/spreadsheets/${encodeURIComponent(spreadsheetToken)}/sheets/query`,
      );
      sheets = data.sheets ?? [];
    } catch (error) {
      throw this.scopeError(error, '电子表格（sheets:spreadsheet:readonly）');
    }
    if (!sheets.length) return '<p class="kb-table-note">该电子表格没有可读的工作表。</p>';

    const blocks: string[] = [];
    let truncated = false;
    try {
      for (const sheet of sheets) {
        if (sheet.hidden) continue;
        const sheetId = String(sheet.sheet_id ?? '');
        if (!sheetId) continue;
        const rowCount = Number(sheet.grid_properties?.row_count ?? 0) || 0;
        const colCount = Number(sheet.grid_properties?.column_count ?? 0) || 0;
        const rows = Math.min(rowCount || MAX_SHEET_ROWS, MAX_SHEET_ROWS);
        const cols = Math.min(colCount || MAX_SHEET_COLS, MAX_SHEET_COLS);
        if (!rows || !cols) continue;
        if (rowCount > MAX_SHEET_ROWS || colCount > MAX_SHEET_COLS) truncated = true;

        const range = `${sheetId}!A1:${columnName(cols)}${rows}`;
        const data = await this.apiGet<{ valueRange?: { values?: unknown[][] } }>(
          config,
          `/open-apis/sheets/v2/spreadsheets/${encodeURIComponent(spreadsheetToken)}/values/${encodeURIComponent(range).replace(/%21/g, '!')}`,
        );
        const html = renderGridTable({
          caption: String(sheet.title ?? ''),
          rows: data.valueRange?.values ?? [],
          merges: sheet.merges ?? [],
          headerRows: 1,
        });
        if (html) blocks.push(html);
      }
    } catch (error) {
      throw this.scopeError(error, '电子表格（sheets:spreadsheet:readonly）');
    }

    if (!blocks.length) return '<p class="kb-table-note">该电子表格没有数据。</p>';
    if (truncated) {
      blocks.push(
        `<p class="kb-table-note">表格较大，平台内仅同步了前 ${MAX_SHEET_ROWS} 行、${MAX_SHEET_COLS} 列，完整内容请在飞书中查看。</p>`,
      );
    }
    return blocks.join('');
  }

  /** 多维表格：逐张数据表读取字段与记录，渲染为 HTML 表格 */
  private async bitableToHtml(config: FeishuKnowledgeConfig, appToken: string): Promise<string> {
    try {
      const tableData = await this.apiGet<{
        items?: Array<{ table_id?: string; name?: string }>;
      }>(config, `/open-apis/bitable/v1/apps/${encodeURIComponent(appToken)}/tables`, {
        page_size: 100,
      });
      const tables = tableData.items ?? [];
      if (!tables.length) return '<p class="kb-table-note">该多维表格没有数据表。</p>';

      const blocks: string[] = [];
      let truncated = false;
      for (const table of tables) {
        const tableId = String(table.table_id ?? '');
        if (!tableId) continue;
        const base = `/open-apis/bitable/v1/apps/${encodeURIComponent(appToken)}/tables/${encodeURIComponent(tableId)}`;
        const fieldData = await this.apiGet<{
          items?: Array<{ field_name?: string; type?: number }>;
        }>(config, `${base}/fields`, { page_size: 100 });
        const fields = (fieldData.items ?? [])
          .map((field) => ({ name: String(field.field_name ?? ''), type: Number(field.type ?? 0) }))
          .filter((field) => field.name);

        const records: Array<Record<string, unknown>> = [];
        let pageToken = '';
        do {
          const page = await this.apiPost<{
            items?: Array<{ fields?: Record<string, unknown> }>;
            has_more?: boolean;
            page_token?: string;
          }>(config, `${base}/records/search`, {}, { page_size: BITABLE_PAGE_SIZE, page_token: pageToken });
          records.push(...(page.items ?? []).map((item) => item.fields ?? {}));
          pageToken = page.has_more ? String(page.page_token ?? '') : '';
        } while (pageToken && records.length < MAX_BITABLE_RECORDS);

        let limited = false;
        if (records.length > MAX_BITABLE_RECORDS) {
          records.length = MAX_BITABLE_RECORDS;
          limited = true;
        }
        truncated = truncated || limited;

        const html = renderBitableTable({
          caption: String(table.name ?? ''),
          fields,
          records,
          truncated: limited,
        });
        if (html) blocks.push(html);
      }

      if (!blocks.length) return '<p class="kb-table-note">该多维表格没有数据。</p>';
      if (truncated) {
        blocks.push(
          `<p class="kb-table-note">数据表较大，平台内每张表仅同步前 ${MAX_BITABLE_RECORDS} 条记录，完整内容请在飞书中查看。</p>`,
        );
      }
      return blocks.join('');
    } catch (error) {
      throw this.scopeError(error, '多维表格（bitable:app:readonly）');
    }
  }

  private async legacyDocToHtml(config: FeishuKnowledgeConfig, docToken: string): Promise<string> {
    const data = await this.apiGet<{ content?: string }>(
      config,
      `/open-apis/doc/v2/${encodeURIComponent(docToken)}/raw_content`,
    );
    return textToHtml(data.content ?? '');
  }

  private async docxToHtml(config: FeishuKnowledgeConfig, documentId: string): Promise<string> {
    const blocks: Array<Record<string, any>> = [];
    let pageToken = '';
    do {
      const data = await this.apiGet<{
        items?: Array<Record<string, any>>;
        has_more?: boolean;
        page_token?: string;
      }>(config, `/open-apis/docx/v1/documents/${encodeURIComponent(documentId)}/blocks`, {
        page_size: 500,
        document_revision_id: -1,
        page_token: pageToken,
      });
      blocks.push(...(data.items ?? []));
      pageToken = data.has_more ? String(data.page_token ?? '') : '';
    } while (pageToken && blocks.length < 3000);

    if (!blocks.length) {
      const raw = await this.apiGet<{ content?: string }>(
        config,
        `/open-apis/docx/v1/documents/${encodeURIComponent(documentId)}/raw_content`,
      ).catch(() => ({ content: '' }));
      return textToHtml(raw.content ?? '');
    }

    let images = 0;
    const renderer = new DocxRenderer(blocks, async (token) => {
      if (images >= MAX_IMAGES_PER_DOC) return null;
      const url = await this.saveImage(config, token);
      if (url) images += 1;
      return url;
    });
    return renderer.render();
  }

  /** 下载飞书图片并落盘，返回可直接用于 <img src> 的本地地址 */
  private async saveImage(config: FeishuKnowledgeConfig, fileToken: string): Promise<string | null> {
    if (!fileToken) return null;
    try {
      const token = await this.tenantToken(config);
      const res = await fetch(
        `${this.apiBase(config)}/open-apis/drive/v1/medias/${encodeURIComponent(fileToken)}/download`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      if (!res.ok) return null;
      const mime = (res.headers.get('content-type') ?? 'image/png').split(';')[0].trim();
      const ext = IMAGE_EXT[mime];
      if (!ext) return null;
      const buffer = Buffer.from(await res.arrayBuffer());
      if (!buffer.byteLength || buffer.byteLength > MAX_IMAGE_BYTES) return null;

      const dir = path.join(getUploadDir(), MEDIA_SUBDIR);
      await fs.mkdir(dir, { recursive: true });
      // URL 里刻意不带扩展名：nginx 有 `location ~* \.(png|jpg|...)$` 静态规则，
      // 会把 /api/knowledge/media/x.png 当成静态文件直接 404，绕过反向代理。
      const safe = String(fileToken).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 16) || randomUUID();
      const filename = `${safe}-${randomUUID().slice(0, 10)}`;
      await fs.writeFile(path.join(dir, filename), buffer);
      return `/api/knowledge/media/${filename}`;
    } catch {
      return null;
    }
  }

  /** 读取已落盘的飞书图片（公开路由使用） */
  async readMedia(name: string): Promise<{ absolutePath: string; mimeType: string }> {
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(name)) {
      throw new NotFoundException('图片不存在');
    }
    const absolutePath = path.join(getUploadDir(), MEDIA_SUBDIR, name);
    let head: Buffer;
    try {
      const handle = await fs.open(absolutePath, 'r');
      try {
        head = Buffer.alloc(32);
        await handle.read(head, 0, 32, 0);
      } finally {
        await handle.close();
      }
    } catch {
      throw new NotFoundException('图片不存在');
    }
    return { absolutePath, mimeType: sniffImageMime(head) };
  }

  /**
   * 保存平台内上传的知识库图片（原来编辑器把图片转成 base64 塞进正文，会把内容撑爆）。
   * 与飞书图片共用同一目录与 URL 规则：文件名不带扩展名 + 按文件头识别 mime，
   * 避免被 nginx 的 `location ~* \.(png|jpg)$` 静态规则截走。
   */
  async saveLocalImage(buffer: Buffer, mimeHint?: string): Promise<{ name: string; url: string }> {
    if (!buffer?.byteLength) {
      throw new BadRequestException('图片内容为空');
    }
    if (buffer.byteLength > MAX_LOCAL_IMAGE_BYTES) {
      throw new BadRequestException('图片不能超过 5MB，请压缩后再上传');
    }
    const mimeType = buffer.byteLength > 16 ? sniffImageMime(buffer) : '';
    const accepted = mimeType.startsWith('image/') && mimeType !== 'image/svg+xml';
    if (!accepted) {
      // 少数浏览器/图片格式文件头不规范，退回到声明类型
      const hint = (mimeHint ?? '').toLowerCase();
      if (!hint.startsWith('image/') || hint === 'image/svg+xml') {
        throw new BadRequestException('仅支持 PNG / JPG / WebP / GIF 图片');
      }
    }
    const dir = path.join(getUploadDir(), MEDIA_SUBDIR);
    await fs.mkdir(dir, { recursive: true });
    const name = randomUUID().replace(/-/g, '').slice(0, 24);
    await fs.writeFile(path.join(dir, name), buffer);
    return { name, url: `/api/knowledge/media/${name}` };
  }
}

/** 列序号 → Excel 列名（1 → A，27 → AA） */
function columnName(index: number): string {
  let name = '';
  let current = Math.max(1, Math.floor(index));
  while (current > 0) {
    const remainder = (current - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    current = Math.floor((current - 1) / 26);
  }
  return name || 'A';
}

/** 按文件头识别图片类型（文件名不带扩展名，避免被 nginx 静态规则截走） */
function sniffImageMime(head: Buffer): string {
  if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e) return 'image/png';
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg';
  if (head.subarray(0, 3).toString('latin1') === 'GIF') return 'image/gif';
  if (
    head.subarray(0, 4).toString('latin1') === 'RIFF' &&
    head.subarray(8, 12).toString('latin1') === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (head[0] === 0x42 && head[1] === 0x4d) return 'image/bmp';
  const text = head.toString('utf8').trimStart().toLowerCase();
  if (text.startsWith('<')) return 'image/svg+xml';
  return 'application/octet-stream';
}

