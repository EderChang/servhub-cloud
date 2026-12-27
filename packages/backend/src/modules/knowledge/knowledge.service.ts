import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { toJsonString, fromJsonString, calculatePagination } from '../../common/utils';
import { sanitizeRichHtml } from '../../common/security/rich-html';

type KnowledgeType = 'folder' | 'document';

/** 每次保存最多保留的历史版本数 */
const MAX_VERSIONS_PER_DOC = 50;
/** 同一文档两次快照的最小间隔（毫秒），避免自动保存刷出上百条版本 */
const VERSION_SNAPSHOT_INTERVAL_MS = 10 * 60 * 1000;
/** 摘要落库长度 */
const EXCERPT_STORE_LENGTH = 300;

interface KnowledgeDoc {
  id: string;
  title: string;
  type: KnowledgeType;
  parentId: string | null;
  sortOrder: number;
  projectId: string | null;
  icon: string | null;
  isPinned: boolean;
  category?: string | null;
  tags?: string[] | null;
  excerpt?: string;
  version?: number;
  source: string;
  sourceUrl: string | null;
  sourceObjType: string | null;
  syncedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface KnowledgeDocDetail extends KnowledgeDoc {
  content: string;
}

export interface KnowledgeTreeNode extends KnowledgeDoc {
  children: KnowledgeTreeNode[];
}

/** 树里不下发正文，避免整库内容一次性传输；正文按需拉取 */
const TREE_SELECT = {
  id: true,
  title: true,
  type: true,
  parentId: true,
  sortOrder: true,
  projectId: true,
  icon: true,
  isPinned: true,
  category: true,
  tags: true,
  excerpt: true,
  version: true,
  source: true,
  sourceUrl: true,
  sourceObjType: true,
  syncedAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

@Injectable()
export class KnowledgeService {
  private readonly logger = new Logger(KnowledgeService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * API 用户的数据范围。
   *
   * ApiUserScope.scope 有 self / team / all 三种（见 API 用户页签）。
   * 知识库没有「团队」归属字段，因此只区分：
   *   all        → 全部可见
   *   self       → 只看自己（该 API 用户）创建的文档
   *   team       → 知识库无团队维度，按 self 保守处理，并在日志里提示
   * 内部登录用户不受影响（沿用原有行为，避免把 UI 上的文档突然藏掉）。
   */
  private apiScopeOf(user: AuthenticatedUser): 'all' | 'self' {
    if (user?.type !== 'api_user') return 'all';
    const grants = (user.permissions ?? []).filter(
      (item) => item.entity === 'KnowledgeBase' || item.entity === '*',
    );
    if (grants.length === 0) return 'all';
    const scopes = grants.map((item) => item.scope);
    // 未显式配范围（null）按 all 处理，与其它模块的历史行为一致
    if (scopes.some((value) => !value || value === 'all')) {
      return 'all';
    }
    if (scopes.includes('team')) {
      this.logger.warn(
        `API 用户 ${user.username} 的知识库权限配了 team 范围，知识库没有团队维度，已按 self 处理`,
      );
    }
    return 'self';
  }

  /** API 用户可见性条件（内部用户返回空对象） */
  private apiScopeWhere(user: AuthenticatedUser): Record<string, unknown> {
    return this.apiScopeOf(user) === 'self' ? { createdById: user.id } : {};
  }

  /**
   * 一次性数据迁移：如果旧的 KnowledgeBase 实体存在且有 Record 数据，
   * 迁移到新的 KnowledgeDoc 表，然后删除旧实体。
   */
  private async migrateFromRecordTable(): Promise<void> {
    const oldEntity = await this.prisma.entityDef.findFirst({
      where: { name: 'KnowledgeBase' },
    });
    if (!oldEntity) return;

    const oldRecords = await this.prisma.record.findMany({
      where: { entityId: oldEntity.id, deletedAt: null },
    });

    if (oldRecords.length > 0) {
      this.logger.log(`发现 ${oldRecords.length} 条旧知识库数据，开始迁移...`);
      for (const record of oldRecords) {
        const data = fromJsonString<{
          title?: string;
          content?: string;
          type?: string;
          parentId?: string | null;
          sortOrder?: number;
          category?: string;
          tags?: string[];
        }>(record.data, {});
        const exists = await this.prisma.knowledgeDoc.findUnique({
          where: { id: record.id },
        });
        if (!exists) {
          await this.prisma.knowledgeDoc.create({
            data: {
              id: record.id,
              title: data.title || record.name,
              content: sanitizeRichHtml(data.content || ''),
              type: (data.type as KnowledgeType) || 'document',
              parentId: data.parentId || null,
              sortOrder: data.sortOrder ?? 0,
              category: data.category || null,
              tags: data.tags ? toJsonString(data.tags) : null,
              createdById: record.createdById,
              updatedById: record.updatedById,
              createdAt: record.createdAt,
              updatedAt: record.updatedAt,
            },
          });
        }
      }
      await this.prisma.record.updateMany({
        where: { entityId: oldEntity.id },
        data: { deletedAt: new Date() },
      });
      this.logger.log('旧知识库数据迁移完成');
    }

    await this.prisma.entityDef
      .delete({
        where: { id: oldEntity.id },
      })
      .catch(() => {});
    this.logger.log('已清理旧 KnowledgeBase 实体');
  }

  private transform(doc: any): KnowledgeDoc {
    return {
      id: doc.id,
      title: doc.title,
      type: (doc.type as KnowledgeType) || 'document',
      parentId: doc.parentId || null,
      sortOrder: doc.sortOrder ?? 0,
      projectId: doc.projectId || null,
      icon: doc.icon || null,
      isPinned: Boolean(doc.isPinned),
      category: doc.category || null,
      tags: doc.tags ? fromJsonString<string[]>(doc.tags, []) : [],
      excerpt: doc.excerpt || '',
      version: doc.version ?? 1,
      source: doc.source || 'local',
      sourceUrl: doc.sourceUrl || null,
      sourceObjType: doc.sourceObjType || null,
      syncedAt: doc.syncedAt || null,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    };
  }

  /**
   * 获取树结构。
   * - projectId 不传 / 'all'：返回全部节点（前端按项目分组展示）
   * - projectId = 'shared'：仅公共知识（projectId 为空）
   * - projectId = <项目 ID>：该项目 + 公共知识
   */
  async getTree(
    _user: AuthenticatedUser,
    options: { projectId?: string | null; includeShared?: boolean } = {},
  ): Promise<KnowledgeTreeNode[]> {
    await this.migrateFromRecordTable();

    const where: Record<string, unknown> = { deletedAt: null };
    const projectId = options.projectId;
    if (projectId === 'shared') {
      where.OR = [{ projectId: null }, { projectId: '' }];
    } else if (projectId && projectId !== 'all') {
      where.OR = options.includeShared === false
        ? [{ projectId }]
        : [{ projectId }, { projectId: null }, { projectId: '' }];
    }

    const docs = await this.prisma.knowledgeDoc.findMany({
      where,
      select: TREE_SELECT,
      orderBy: [{ createdAt: 'asc' }],
    });

    const nodes: KnowledgeTreeNode[] = docs.map((d) => ({
      ...this.transform(d),
      children: [],
    }));

    const nodeMap = new Map<string, KnowledgeTreeNode>();
    nodes.forEach((n) => nodeMap.set(n.id, n));
    const roots: KnowledgeTreeNode[] = [];
    nodes.forEach((n) => {
      if (n.parentId && nodeMap.has(n.parentId)) {
        nodeMap.get(n.parentId)!.children.push(n);
      } else {
        roots.push(n);
      }
    });

    const sortNodes = (arr: KnowledgeTreeNode[]) => {
      arr.sort((a, b) => {
        if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
        if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
        if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
        return a.createdAt.getTime() - b.createdAt.getTime();
      });
      arr.forEach((n) => sortNodes(n.children));
    };
    sortNodes(roots);
    return roots;
  }

  /** 项目维度统计（多项目视图用） */
  async getProjectOverview(_user: AuthenticatedUser) {
    const [projects, grouped, sharedCount, feishuCount] = await Promise.all([
      this.prisma.hrmsProject.findMany({
        select: { id: true, name: true, color: true, status: true, shortName: true },
        orderBy: [{ status: 'asc' }, { name: 'asc' }],
      }),
      this.prisma.knowledgeDoc.groupBy({
        by: ['projectId'],
        where: { deletedAt: null, type: 'document' },
        _count: { _all: true },
        _max: { updatedAt: true },
      }),
      this.prisma.knowledgeDoc.count({
        where: { deletedAt: null, type: 'document', OR: [{ projectId: null }, { projectId: '' }] },
      }),
      this.prisma.knowledgeDoc.count({
        where: { deletedAt: null, type: 'document', source: 'feishu' },
      }),
    ]);

    const countMap = new Map<string, { count: number; updatedAt: Date | null }>();
    for (const row of grouped) {
      const key = row.projectId ?? '';
      countMap.set(key, {
        count: row._count._all,
        updatedAt: row._max.updatedAt ?? null,
      });
    }

    return {
      shared: { id: 'shared', name: '公共知识', count: sharedCount },
      feishuCount,
      projects: projects.map((project) => {
        const stat = countMap.get(project.id);
        return {
          id: project.id,
          name: project.name,
          shortName: project.shortName,
          color: project.color,
          status: project.status,
          count: stat?.count ?? 0,
          updatedAt: stat?.updatedAt ?? null,
        };
      }),
    };
  }

  async findAll(
    params: {
      page?: number;
      pageSize?: number;
      search?: string;
      category?: string;
      tags?: string[];
      parentId?: string | null;
      projectId?: string | null;
      source?: string;
      orderBy?: 'updatedAt' | 'createdAt' | 'title';
      orderDir?: 'asc' | 'desc';
    },
    _user: AuthenticatedUser,
  ) {
    const page = params.page ?? 1;
    const pageSize = Math.min(params.pageSize ?? 20, 200);

    const where: Record<string, unknown> = {
      deletedAt: null,
      ...this.apiScopeWhere(_user),
    };

    const keyword = params.search?.trim();
    if (keyword) {
      // 命中 searchText（标题+正文+分类+标签的小写镜像），跨 sqlite/postgres 大小写一致
      where.searchText = { contains: keyword.toLowerCase() };
    }

    if (params.category) where.category = params.category;
    // 标签精确筛选：tagsText 形如 "|售后|物流|"，多标签之间是 AND
    const tagFilters = (params.tags ?? [])
      .map((tag) => tag.trim())
      .filter(Boolean)
      .map((tag) => ({ tagsText: { contains: `|${tag.replace(/\|/g, '')}|` } }));
    if (params.source) where.source = params.source;

    const and: Record<string, unknown>[] = [...tagFilters];
    if (params.projectId && params.projectId !== 'all') {
      if (params.projectId === 'shared') {
        and.push({ OR: [{ projectId: null }, { projectId: '' }] });
      } else {
        // 项目文档 + 公共文档：项目维度下也应该能看到通用知识
        and.push({ OR: [{ projectId: params.projectId }, { projectId: null }, { projectId: '' }] });
      }
    }
    if (and.length > 0) where.AND = and;

    if (params.parentId !== undefined) {
      if (params.parentId === null || params.parentId === 'null') {
        where.parentId = null;
      } else {
        where.parentId = params.parentId;
      }
    }

    const orderBy: Record<string, 'asc' | 'desc'>[] = [
      { isPinned: 'desc' },
      { [(params.orderBy ?? 'updatedAt')]: params.orderDir ?? 'desc' },
    ];

    // 只有搜关键词时才把正文取回来算命中片段；普通列表读 excerpt，避免整篇正文返回
    const select = keyword
      ? { ...TREE_SELECT, content: true }
      : { ...TREE_SELECT };

    const [total, docs] = await Promise.all([
      this.prisma.knowledgeDoc.count({ where }),
      this.prisma.knowledgeDoc.findMany({
        where,
        select,
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    return {
      items: docs.map((d) => ({
        ...this.transform(d),
        excerpt: keyword
          ? buildExcerpt((d as { content?: string }).content ?? '', keyword)
          : (d as { excerpt?: string }).excerpt || '',
      })),
      pagination: calculatePagination(total, page, pageSize),
    };
  }

  /** 对外开放面：目录树（受 API 用户数据范围约束） */
  async getTreeForApi(
    user: AuthenticatedUser,
    projectId?: string,
  ): Promise<KnowledgeTreeNode[]> {
    const tree = await this.getTree(user, { projectId: projectId ?? 'all' });
    if (this.apiScopeOf(user) === 'all') return tree;

    // self 范围：先取自己创建的文档 id，再按「保留自己创建的节点及其祖先链」裁剪
    const owned = await this.prisma.knowledgeDoc.findMany({
      where: { deletedAt: null, createdById: user.id },
      select: { id: true },
    });
    const ownedIds = new Set(owned.map((doc) => doc.id));
    const prune = (nodes: KnowledgeTreeNode[]): KnowledgeTreeNode[] =>
      nodes
        .map((node) => ({ ...node, children: prune(node.children ?? []) }))
        .filter((node) => ownedIds.has(node.id) || node.children.length > 0);
    return prune(tree);
  }

  /** 对外开放面：文档详情（受 API 用户数据范围约束） */
  async findOneForApi(id: string, user: AuthenticatedUser): Promise<KnowledgeDocDetail> {
    if (this.apiScopeOf(user) === 'self') {
      const owned = await this.prisma.knowledgeDoc.count({
        where: { id, createdById: user.id, deletedAt: null },
      });
      // 统一返回「不存在」，不暴露其它租户/他人的文档是否存在
      if (owned === 0) throw new NotFoundException('文档不存在');
    }
    return this.findOne(id, user);
  }

  async findOne(id: string, _user: AuthenticatedUser): Promise<KnowledgeDocDetail> {
    const doc = await this.prisma.knowledgeDoc.findFirst({
      where: { id, deletedAt: null },
    });
    if (!doc) {
      throw new NotFoundException('知识条目不存在');
    }
    return { ...this.transform(doc), content: doc.content || '' };
  }

  async create(
    data: {
      title: string;
      content?: string;
      category?: string;
      tags?: string[];
      parentId?: string | null;
      projectId?: string | null;
      icon?: string;
      type?: KnowledgeType;
    },
    user: AuthenticatedUser,
  ) {
    if (!data.title?.trim()) {
      throw new BadRequestException('标题不能为空');
    }
    if (data.parentId) {
      const parent = await this.prisma.knowledgeDoc.findFirst({
        where: { id: data.parentId, deletedAt: null },
      });
      if (!parent) {
        throw new BadRequestException('父级不存在');
      }
    }
    if (data.projectId) {
      const project = await this.prisma.hrmsProject.findUnique({
        where: { id: data.projectId },
        select: { id: true },
      });
      if (!project) {
        throw new BadRequestException('项目不存在');
      }
    }
    const content = data.content ?? '';
    const doc = await this.prisma.knowledgeDoc.create({
      data: {
        title: data.title.trim(),
        content,
        excerpt: buildExcerpt(content, undefined, EXCERPT_STORE_LENGTH),
        category: data.category ?? null,
        tags: data.tags?.length ? toJsonString(data.tags) : null,
        tagsText: buildTagsText(data.tags),
        searchText: buildSearchText({
          title: data.title.trim(),
          content,
          category: data.category,
          tags: data.tags,
        }),
        parentId: data.parentId ?? null,
        projectId: data.projectId || null,
        icon: data.icon || null,
        type: data.type ?? 'document',
        sortOrder: 0,
        version: 1,
        createdById: user.id,
        updatedById: user.id,
      },
    });
    return this.transform(doc);
  }

  async update(
    id: string,
    data: Partial<{
      title: string;
      content: string;
      category: string;
      tags: string[];
      parentId: string | null;
      projectId: string | null;
      icon: string | null;
      isPinned: boolean;
      type: KnowledgeType;
      sortOrder: number;
    }>,
    user: AuthenticatedUser,
    options: { expectedVersion?: number } = {},
  ) {
    const existing = await this.prisma.knowledgeDoc.findFirst({
      where: { id, deletedAt: null },
    });
    if (!existing) {
      throw new NotFoundException('知识条目不存在');
    }
    // 乐观锁：前端带上打开时的 version，不一致说明别人已经改过，拒绝覆盖
    if (
      options.expectedVersion !== undefined &&
      options.expectedVersion !== (existing.version ?? 1)
    ) {
      throw new ConflictException(
        `该文档已被他人修改（当前版本 v${existing.version ?? 1}），请刷新后再编辑`,
      );
    }
    if (data.parentId !== undefined && data.parentId !== null) {
      if (data.parentId === id) {
        throw new BadRequestException('不能将节点移动到自身下');
      }
      const parent = await this.prisma.knowledgeDoc.findFirst({
        where: { id: data.parentId, deletedAt: null },
        select: { id: true },
      });
      if (!parent) throw new BadRequestException('父级不存在');
      if (await this.isDescendant(data.parentId, id)) {
        throw new BadRequestException('不能移动到自己的子节点下');
      }
    }
    if (data.projectId) {
      const project = await this.prisma.hrmsProject.findUnique({
        where: { id: data.projectId },
        select: { id: true },
      });
      if (!project) throw new BadRequestException('项目不存在');
    }

    const updateData: Record<string, unknown> = { updatedById: user.id };
    const contentChanged = data.content !== undefined && data.content !== existing.content;
    if (data.title !== undefined) updateData.title = data.title.trim();
    if (data.content !== undefined) {
      const sanitizedContent = sanitizeRichHtml(data.content);
      updateData.content = sanitizedContent;
      updateData.excerpt = buildExcerpt(sanitizedContent, undefined, EXCERPT_STORE_LENGTH);
      if (contentChanged) updateData.version = { increment: 1 };
    }
    if (data.category !== undefined) updateData.category = data.category;
    if (data.tags !== undefined) {
      updateData.tags = data.tags?.length ? toJsonString(data.tags) : null;
      updateData.tagsText = buildTagsText(data.tags);
    }
    if (data.parentId !== undefined) updateData.parentId = data.parentId;
    if (data.projectId !== undefined) updateData.projectId = data.projectId || null;
    if (data.icon !== undefined) updateData.icon = data.icon || null;
    if (data.isPinned !== undefined) updateData.isPinned = data.isPinned;
    if (data.type !== undefined) updateData.type = data.type;
    if (data.sortOrder !== undefined) updateData.sortOrder = data.sortOrder;
    // 标题/正文/分类/标签任一变化都要重建检索镜像
    if (
      data.title !== undefined ||
      data.content !== undefined ||
      data.category !== undefined ||
      data.tags !== undefined
    ) {
      updateData.searchText = buildSearchText({
        title: (data.title ?? existing.title ?? '').trim(),
        content: data.content !== undefined ? sanitizeRichHtml(data.content) : (existing.content ?? ''),
        category: data.category ?? existing.category,
        tags: data.tags ?? (existing.tags ? fromJsonString<string[]>(existing.tags, []) : []),
      });
    }

    const updated = await this.prisma.knowledgeDoc.update({
      where: { id },
      data: updateData,
    });
    // 内容变更时把「旧内容」留成快照，key 用旧版本号，便于精确回滚到某一版
    if (contentChanged) {
      await this.snapshotVersion(existing, user);
    }
    return this.transform(updated);
  }

  /** 保存旧内容快照；带节流与保留上限，失败不影响主流程 */
  private async snapshotVersion(
    doc: { id: string; title: string; content: string | null; version: number | null },
    user?: AuthenticatedUser,
  ): Promise<void> {
    try {
      const last = await this.prisma.knowledgeDocVersion.findFirst({
        where: { docId: doc.id },
        orderBy: { version: 'desc' },
      });
      const previousContent = doc.content ?? '';
      if (last && last.content === previousContent) return;
      if (last && Date.now() - last.createdAt.getTime() < VERSION_SNAPSHOT_INTERVAL_MS) return;

      await this.prisma.knowledgeDocVersion.create({
        data: {
          docId: doc.id,
          version: doc.version ?? 1,
          title: doc.title,
          content: previousContent,
          editorId: user?.id ?? null,
          editorName: user?.username ?? null,
        },
      });
      await this.pruneVersions(doc.id);
    } catch (error) {
      // P2002：同一版本已有快照，忽略
      if ((error as { code?: string }).code !== 'P2002') {
        this.logger.warn(
          `保存知识库版本快照失败 ${doc.id}：${error instanceof Error ? error.message : error}`,
        );
      }
    }
  }

  /** 每篇文档只保留最近 MAX_VERSIONS_PER_DOC 个版本 */
  private async pruneVersions(docId: string): Promise<void> {
    const stale = await this.prisma.knowledgeDocVersion.findMany({
      where: { docId },
      orderBy: { version: 'desc' },
      skip: MAX_VERSIONS_PER_DOC,
      select: { id: true },
    });
    if (stale.length > 0) {
      await this.prisma.knowledgeDocVersion.deleteMany({
        where: { id: { in: stale.map((item) => item.id) } },
      });
    }
  }

  async listVersions(id: string) {
    const versions = await this.prisma.knowledgeDocVersion.findMany({
      where: { docId: id },
      orderBy: { version: 'desc' },
      select: {
        id: true,
        version: true,
        title: true,
        editorId: true,
        editorName: true,
        createdAt: true,
      },
      take: MAX_VERSIONS_PER_DOC,
    });
    return versions;
  }

  async getVersion(docId: string, versionId: string) {
    const version = await this.prisma.knowledgeDocVersion.findFirst({
      where: { id: versionId, docId },
    });
    if (!version) throw new NotFoundException('历史版本不存在');
    return {
      ...version,
      content: version.content ?? '',
      excerpt: buildExcerpt(version.content ?? '', undefined, EXCERPT_STORE_LENGTH),
    };
  }

  /** 回滚到指定历史版本：先把当前内容存快照，再写回旧内容 */
  async rollback(docId: string, versionId: string, user: AuthenticatedUser) {
    const doc = await this.prisma.knowledgeDoc.findFirst({
      where: { id: docId, deletedAt: null },
    });
    if (!doc) throw new NotFoundException('知识条目不存在');
    const version = await this.prisma.knowledgeDocVersion.findFirst({
      where: { id: versionId, docId },
    });
    if (!version) throw new NotFoundException('历史版本不存在');

    await this.snapshotVersion(doc, user);
    const updated = await this.prisma.knowledgeDoc.update({
      where: { id: docId },
      data: {
        title: version.title,
        content: version.content,
        excerpt: buildExcerpt(version.content, undefined, EXCERPT_STORE_LENGTH),
        searchText: buildSearchText({
          title: version.title,
          content: version.content,
          category: doc.category,
          tags: fromJsonString<string[]>(doc.tags, []),
        }),
        version: { increment: 1 },
        updatedById: user.id,
      },
    });
    return this.transform(updated);
  }

  /** targetId 是否为 ancestorId 的后代 */
  private async isDescendant(targetId: string, ancestorId: string): Promise<boolean> {
    let current: string | null = targetId;
    const visited = new Set<string>();
    while (current && !visited.has(current)) {
      visited.add(current);
      const node: { parentId: string | null } | null = await this.prisma.knowledgeDoc.findUnique({
        where: { id: current },
        select: { parentId: true },
      });
      if (!node?.parentId) return false;
      if (node.parentId === ancestorId) return true;
      current = node.parentId;
    }
    return false;
  }

  async move(id: string, parentId: string | null, sortOrder?: number, user?: AuthenticatedUser) {
    return this.update(id, { parentId, ...(sortOrder === undefined ? {} : { sortOrder }) }, user as AuthenticatedUser);
  }

  async duplicate(id: string, user: AuthenticatedUser) {
    const doc = await this.prisma.knowledgeDoc.findFirst({ where: { id, deletedAt: null } });
    if (!doc) throw new NotFoundException('知识条目不存在');
    const copy = await this.prisma.knowledgeDoc.create({
      data: {
        title: `${doc.title} 副本`,
        content: doc.content,
        excerpt: doc.excerpt || buildExcerpt(doc.content, undefined, EXCERPT_STORE_LENGTH),
        type: doc.type,
        parentId: doc.parentId,
        projectId: doc.projectId,
        category: doc.category,
        tags: doc.tags,
        tagsText: doc.tagsText ?? '',
        searchText: doc.searchText ?? '',
        icon: doc.icon,
        sortOrder: doc.sortOrder + 1,
        version: 1,
        createdById: user.id,
        updatedById: user.id,
      },
    });
    return this.transform(copy);
  }

  async remove(id: string, _user: AuthenticatedUser) {
    const doc = await this.prisma.knowledgeDoc.findFirst({
      where: { id, deletedAt: null },
    });
    if (!doc) {
      throw new NotFoundException('知识条目不存在');
    }
    await this.deleteChildren(id);
    await this.prisma.knowledgeDoc.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
    return { success: true, message: '知识条目已删除' };
  }

  private async deleteChildren(parentId: string) {
    const children = await this.prisma.knowledgeDoc.findMany({
      where: { parentId, deletedAt: null },
      select: { id: true },
    });
    for (const child of children) {
      await this.deleteChildren(child.id);
      await this.prisma.knowledgeDoc.update({
        where: { id: child.id },
        data: { deletedAt: new Date() },
      });
    }
  }

  async importText(text: string, user: AuthenticatedUser) {
    if (!text?.trim()) {
      throw new BadRequestException('导入文本不能为空');
    }
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      throw new BadRequestException('未解析到有效条目');
    }

    const created: KnowledgeDoc[] = [];
    for (const line of lines) {
      const parts = line.split('|').map((p) => p.trim());
      const title = parts[0] || '';
      const category = parts[1] || '';
      const content = parts[2] || '';
      if (!title) continue;
      const doc = await this.prisma.knowledgeDoc.create({
        data: {
          title,
          content,
          excerpt: buildExcerpt(content, undefined, EXCERPT_STORE_LENGTH),
          searchText: buildSearchText({ title, content, category }),
          category: category || null,
          type: 'document',
          parentId: null,
          sortOrder: 0,
          version: 1,
          createdById: user.id,
          updatedById: user.id,
        },
      });
      created.push(this.transform(doc));
    }
    return { success: true, count: created.length, items: created };
  }

  // ────────────────────── 工单侧知识速查 ──────────────────────

  /**
   * 关键词召回（工单标题/客户问题/坐席输入）：
   * 先用整句 + 分词做 OR 召回，再按标题命中、标签命中、正文频次、置顶、新鲜度打分排序。
   * 只用 Prisma 查询，租户隔离由中间件自动注入，避免原生 SQL 跨租户风险。
   */
  async suggest(
    params: {
      q?: string;
      projectId?: string;
      limit?: number;
      ticketId?: string;
      scene?: string;
    },
    user: AuthenticatedUser,
  ) {
    const rawQuery = (params.q ?? '').trim().replace(/\s+/g, ' ').slice(0, 120);
    const limit = Math.min(Math.max(Number(params.limit) || 5, 1), 20);
    const tokens = buildTokens(rawQuery);
    if (!rawQuery) return [];

    const lowerRaw = rawQuery.toLowerCase();
    const or: Record<string, unknown>[] = [{ searchText: { contains: lowerRaw } }];
    if (tokens.length > 0) {
      for (const token of tokens.slice(0, 5)) {
        or.push({ searchText: { contains: token.toLowerCase() } });
        or.push({ tagsText: { contains: token } });
      }
    }

    const where: Record<string, unknown> = {
      deletedAt: null,
      type: 'document',
      OR: or,
      ...this.apiScopeWhere(user),
    };
    if (params.projectId && params.projectId !== 'all') {
      if (params.projectId === 'shared') {
        where.AND = [{ OR: [{ projectId: null }, { projectId: '' }] }];
      } else {
        where.AND = [
          { OR: [{ projectId: params.projectId }, { projectId: null }, { projectId: '' }] },
        ];
      }
    }

    const candidates = await this.prisma.knowledgeDoc.findMany({
      where,
      select: {
        id: true,
        title: true,
        content: true,
        category: true,
        tags: true,
        projectId: true,
        isPinned: true,
        updatedAt: true,
        version: true,
      },
      orderBy: [{ isPinned: 'desc' }, { updatedAt: 'desc' }],
      take: 40,
    });

    const now = Date.now();
    const lowerQuery = rawQuery.toLowerCase();
    const scored = candidates
      .map((doc) => {
        const title = (doc.title ?? '').toLowerCase();
        const category = (doc.category ?? '').toLowerCase();
        const content = (doc.content ?? '').toLowerCase();
        const tags = fromJsonString<string[]>(doc.tags, []).map((tag) => tag.toLowerCase());

        let score = 0;
        if (title.includes(lowerQuery)) score += 60;
        for (const token of tokens) {
          const lower = token.toLowerCase();
          if (title.includes(lower)) score += 18;
          if (category.includes(lower)) score += 12;
          if (tags.some((tag) => tag.includes(lower) || lower.includes(tag))) score += 14;
        }
        // 正文命中频次：整句最多计 5 次，分词再各计最多 2 次
        if (content) {
          let hits = 0;
          let index = content.indexOf(lowerQuery);
          while (index >= 0 && hits < 5) {
            hits += 1;
            index = content.indexOf(lowerQuery, index + lowerQuery.length);
          }
          score += hits * 8;
          for (const token of tokens) {
            const lower = token.toLowerCase();
            let cursor = content.indexOf(lower);
            let times = 0;
            while (cursor >= 0 && times < 2) {
              times += 1;
              cursor = content.indexOf(lower, cursor + lower.length);
            }
            score += times * 4;
          }
        }
        if (doc.isPinned) score += 8;
        const ageDays = (now - new Date(doc.updatedAt).getTime()) / 86400000;
        if (ageDays <= 30) score += 6;
        else if (ageDays <= 90) score += 3;

        return {
          id: doc.id,
          title: doc.title,
          snippet: buildExcerpt(doc.content ?? '', rawQuery || tokens[0], 180),
          category: doc.category,
          tags: fromJsonString<string[]>(doc.tags, []),
          projectId: doc.projectId,
          pinned: doc.isPinned,
          version: doc.version ?? 1,
          updatedAt: doc.updatedAt,
          score,
        };
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);

    // 零命中也要留痕：无结果词是「该写什么」的直接依据
    if (scored.length === 0) {
      await this.logUsageRows([
        {
          event: 'search_miss',
          query: rawQuery,
          scene: params.scene || 'ticket',
          ticketId: params.ticketId,
          userId: user?.id,
        },
      ]);
    }

    // 曝光埋点：内部已 try/catch，写失败只告警不影响检索结果
    if (scored.length > 0) {
      await this.logUsageRows(
        scored.map((item) => ({
          event: 'expose',
          docId: item.id,
          query: rawQuery,
          scene: params.scene || 'ticket',
          ticketId: params.ticketId,
          userId: user?.id,
        })),
      );
    }
    return scored;
  }

  async logUsage(
    body: {
      event?: string;
      docId?: string;
      query?: string;
      scene?: string;
      ticketId?: string;
      helpful?: boolean;
    },
    user: AuthenticatedUser,
  ) {
    const allowed = new Set(['expose', 'click', 'insert', 'feedback']);
    const event = body.event ?? 'click';
    if (!allowed.has(event)) throw new BadRequestException('不支持的事件类型');
    await this.logUsageRows([
      {
        event,
        docId: body.docId,
        query: body.query?.slice(0, 200),
        scene: body.scene || 'ticket',
        ticketId: body.ticketId,
        helpful: body.helpful,
        userId: user?.id,
      },
    ]);
    return { success: true };
  }

  private async logUsageRows(
    rows: Array<{
      event: string;
      docId?: string;
      query?: string;
      scene?: string;
      ticketId?: string;
      helpful?: boolean;
      userId?: string;
    }>,
  ): Promise<void> {
    if (rows.length === 0) return;
    try {
      await this.prisma.knowledgeUsageLog.createMany({
        data: rows.map((row) => ({
          event: row.event,
          docId: row.docId ?? null,
          query: row.query ?? null,
          scene: row.scene ?? null,
          ticketId: row.ticketId ?? null,
          helpful: row.helpful ?? null,
          userId: row.userId ?? null,
        })),
      });
    } catch (error) {
      this.logger.warn(
        `写入知识库使用埋点失败：${error instanceof Error ? error.message : error}`,
      );
    }
  }

  /**
   * 知识运营概览：覆盖率、命中率、无结果词、高频引用文档。
   * 数据来自 KnowledgeUsageLog，口径写在这里，避免各处各算一套。
   */
  async insights(params: { days?: number } = {}) {
    const days = Math.min(Math.max(Number(params.days) || 30, 1), 180);
    const since = new Date(Date.now() - days * 86400000);

    const [totalDocs, freshDocs, eventGroups, missRows, topInserted] = await Promise.all([
      this.prisma.knowledgeDoc.count({ where: { deletedAt: null, type: 'document' } }),
      this.prisma.knowledgeDoc.count({
        where: { deletedAt: null, type: 'document', updatedAt: { gte: since } },
      }),
      this.prisma.knowledgeUsageLog.groupBy({
        by: ['event'],
        where: { createdAt: { gte: since } },
        _count: { _all: true },
      }),
      this.prisma.knowledgeUsageLog.findMany({
        where: { event: 'search_miss', createdAt: { gte: since }, query: { not: null } },
        select: { query: true },
        orderBy: { createdAt: 'desc' },
        take: 300,
      }),
      this.prisma.knowledgeUsageLog.groupBy({
        by: ['docId'],
        where: { event: 'insert', createdAt: { gte: since }, docId: { not: null } },
        _count: { _all: true },
        orderBy: { _count: { docId: 'desc' } },
        take: 10,
      }),
    ]);

    const countOf = (event: string) =>
      eventGroups.find((group) => group.event === event)?._count._all ?? 0;
    const exposes = countOf('expose');
    const clicks = countOf('click');
    const inserts = countOf('insert');

    // 无结果词按出现次数聚合
    const missCounter = new Map<string, number>();
    for (const row of missRows) {
      const keyword = (row.query ?? '').trim();
      if (!keyword) continue;
      missCounter.set(keyword, (missCounter.get(keyword) ?? 0) + 1);
    }
    const topMisses = [...missCounter.entries()]
      .map(([query, count]) => ({ query, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    const docIds = topInserted.map((item) => item.docId).filter(Boolean) as string[];
    const docs = docIds.length
      ? await this.prisma.knowledgeDoc.findMany({
          where: { id: { in: docIds } },
          select: { id: true, title: true },
        })
      : [];
    const titleMap = new Map(docs.map((doc) => [doc.id, doc.title]));

    return {
      days,
      docs: {
        total: totalDocs,
        updatedInRange: freshDocs,
        // 新鲜度：周期内更新过的文档占比
        freshness: totalDocs === 0 ? 0 : Math.round((freshDocs / totalDocs) * 100),
      },
      usage: {
        exposes,
        clicks,
        inserts,
        clickRate: exposes === 0 ? 0 : Math.round((clicks / exposes) * 100),
        insertRate: exposes === 0 ? 0 : Math.round((inserts / exposes) * 100),
        misses: countOf('search_miss'),
      },
      topMisses,
      topInserted: topInserted.map((item) => ({
        docId: item.docId,
        title: titleMap.get(item.docId as string) ?? '（已删除）',
        count: item._count._all,
      })),
    };
  }

  /** 标签云：给列表页做筛选下拉（聚合在内存里做，避免 unnest 原生 SQL 绕过租户隔离） */
  async listTags(_user: AuthenticatedUser) {
    const docs = await this.prisma.knowledgeDoc.findMany({
      where: { deletedAt: null },
      select: { tags: true },
    });
    const counter = new Map<string, number>();
    for (const doc of docs) {
      for (const tag of fromJsonString<string[]>(doc.tags, [])) {
        const name = tag.trim();
        if (!name) continue;
        counter.set(name, (counter.get(name) ?? 0) + 1);
      }
    }
    return [...counter.entries()]
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
      .slice(0, 200);
  }

  // ────────────────────── 回收站 ──────────────────────

  async listDeleted(params: { page?: number; pageSize?: number } = {}) {
    const page = params.page ?? 1;
    const pageSize = Math.min(params.pageSize ?? 50, 200);
    const where = { deletedAt: { not: null } };
    const [total, docs] = await Promise.all([
      this.prisma.knowledgeDoc.count({ where }),
      this.prisma.knowledgeDoc.findMany({
        where,
        select: { ...TREE_SELECT, deletedAt: true },
        orderBy: { deletedAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    const ids = new Set(docs.map((doc) => doc.id));
    return {
      items: docs.map((doc) => ({
        ...this.transform(doc),
        deletedAt: (doc as { deletedAt?: Date | null }).deletedAt ?? null,
        // 父节点也被删了，说明它是随父级一起进回收站的
        withParent: Boolean(doc.parentId && ids.has(doc.parentId)),
      })),
      pagination: calculatePagination(total, page, pageSize),
    };
  }

  /** 恢复：先恢复祖先链，再恢复整棵子树 */
  async restore(ids: string[], user: AuthenticatedUser) {
    if (!ids?.length) throw new BadRequestException('请选择要恢复的条目');
    let restored = 0;
    for (const id of ids) {
      const doc = await this.prisma.knowledgeDoc.findUnique({
        where: { id },
        select: { id: true, parentId: true, deletedAt: true },
      });
      if (!doc) continue;
      const chain: string[] = [];
      let cursor: { id: string; parentId: string | null } | null = doc;
      const guard = new Set<string>();
      while (cursor && !guard.has(cursor.id)) {
        guard.add(cursor.id);
        chain.push(cursor.id);
        if (!cursor.parentId) break;
        cursor = await this.prisma.knowledgeDoc.findUnique({
          where: { id: cursor.parentId },
          select: { id: true, parentId: true },
        });
      }
      const descendants = await this.collectDescendants(id);
      const all = [...new Set([...chain, ...descendants])];
      const result = await this.prisma.knowledgeDoc.updateMany({
        where: { id: { in: all }, deletedAt: { not: null } },
        data: { deletedAt: null, updatedById: user.id },
      });
      restored += result.count;
    }
    return { success: true, restored };
  }

  /** 彻底删除：连同子节点与历史版本一起清掉 */
  async purge(id: string) {
    const doc = await this.prisma.knowledgeDoc.findUnique({
      where: { id },
      select: { id: true, deletedAt: true },
    });
    if (!doc) throw new NotFoundException('知识条目不存在');
    if (!doc.deletedAt) {
      throw new BadRequestException('只能彻底删除回收站中的条目');
    }
    const ids = [id, ...(await this.collectDescendants(id))];
    await this.prisma.knowledgeDocVersion.deleteMany({ where: { docId: { in: ids } } });
    const result = await this.prisma.knowledgeDoc.deleteMany({ where: { id: { in: ids } } });
    return { success: true, purged: result.count };
  }

  /** 收集所有后代 ID（含已删除），广度优先 */
  private async collectDescendants(id: string): Promise<string[]> {
    const collected: string[] = [];
    let level = [id];
    const guard = new Set<string>([id]);
    while (level.length > 0) {
      const children = await this.prisma.knowledgeDoc.findMany({
        where: { parentId: { in: level } },
        select: { id: true },
      });
      const next: string[] = [];
      for (const child of children) {
        if (guard.has(child.id)) continue;
        guard.add(child.id);
        collected.push(child.id);
        next.push(child.id);
      }
      level = next;
    }
    return collected;
  }

  async getCategories(_user: AuthenticatedUser) {
    const docs = await this.prisma.knowledgeDoc.findMany({
      where: { deletedAt: null, NOT: { category: null } },
      select: { category: true },
      distinct: ['category'],
    });
    return docs.map((d) => d.category).filter(Boolean).sort((a, b) => String(a).localeCompare(String(b))) as string[];
  }
}

/** HTML → 纯文本（去样式/脚本/标签，压空白，解常见实体） */
export function toPlainText(html: string): string {
  return String(html ?? '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 标签检索串："|售后|物流|"，标签内的竖线会被剔除，保证边界唯一 */
export function buildTagsText(tags?: string[] | null): string {
  const clean = (tags ?? [])
    .map((tag) => String(tag).replace(/\|/g, '').trim())
    .filter(Boolean);
  return clean.length > 0 ? `|${clean.join('|')}|` : '';
}

/** 检索镜像：标题 + 正文 + 分类 + 标签的小写文本，截断 8000 字控制索引体积 */
export function buildSearchText(input: {
  title?: string | null;
  content?: string | null;
  category?: string | null;
  tags?: string[] | null;
}): string {
  const parts = [
    input.title ?? '',
    toPlainText(input.content ?? ''),
    input.category ?? '',
    (input.tags ?? []).join(' '),
  ];
  return parts
    .join(' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 8000);
}

/** 从 HTML 里抽取纯文本摘要，命中关键词时围绕关键词截取 */
export function buildExcerpt(content: string, keyword?: string, max = 140): string {
  const text = toPlainText(content);
  if (!text) return '';
  const query = keyword?.trim();
  if (query) {
    const index = text.toLowerCase().indexOf(query.toLowerCase());
    if (index >= 0) {
      const start = Math.max(0, index - 40);
      return `${start > 0 ? '…' : ''}${text.slice(start, start + max)}${
        start + max < text.length ? '…' : ''
      }`;
    }
  }
  return text.slice(0, max) + (text.length > max ? '…' : '');
}

/**
 * 把工单标题/客户描述拆成检索词。
 * 中文按标点只能切出长句（"客户要退款"整句在库里并不存在），所以再补 2-gram：
 * "客户要退款" → 客户 / 户要 / 要退 / 退款，命中率才起得来。
 */
function buildTokens(query: string): string[] {
  if (!query) return [];
  const words = query
    .split(/[\s,，。.、;；:：!！?？()（）\[\]【】"'“”‘’/\\|<>《》~`@#$%^&*+=_-]+/)
    .map((token) => token.trim())
    .filter((token) => token.length >= 2 && token.length <= 20);
  const collected = new Set<string>();
  for (const word of words) {
    collected.add(word);
    if (/^[\u4e00-\u9fa5]+$/.test(word) && word.length > 2) {
      for (let i = 0; i < word.length - 1; i += 1) {
        collected.add(word.slice(i, i + 2));
      }
    }
  }
  // 2 字片段泛化能力更强，排前面保证能进 OR 条件；再去重截断，避免 SQL 条件爆炸
  return [...collected].sort((a, b) => a.length - b.length).slice(0, 8);
}
