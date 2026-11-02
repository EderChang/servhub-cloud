import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { toJsonString, fromJsonString, calculatePagination } from '../../common/utils';

type KnowledgeType = 'folder' | 'document';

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
   * 一次性数据迁移：如果旧的 KnowledgeBase 实体存在且有 Record 数据，
   * 迁移到新的 KnowledgeDoc 表，然后删除旧实体。
   */
  private async migrateFromRecordTable(): Promise<void> {
    const oldEntity = await this.prisma.entityDef.findUnique({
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
              content: data.content || '',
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

    const where: Record<string, unknown> = { deletedAt: null };

    if (params.search) {
      const keyword = params.search.trim();
      if (keyword) {
        where.OR = [
          { title: { contains: keyword } },
          { content: { contains: keyword } },
          { category: { contains: keyword } },
        ];
      }
    }

    if (params.category) where.category = params.category;
    if (params.source) where.source = params.source;

    if (params.projectId && params.projectId !== 'all') {
      if (params.projectId === 'shared') {
        where.AND = [{ OR: [{ projectId: null }, { projectId: '' }] }];
      } else {
        // 项目文档 + 公共文档：项目维度下也应该能看到通用知识
        where.AND = [{ OR: [{ projectId: params.projectId }, { projectId: null }, { projectId: '' }] }];
      }
    }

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

    const [total, docs] = await Promise.all([
      this.prisma.knowledgeDoc.count({ where }),
      this.prisma.knowledgeDoc.findMany({
        where,
        select: { ...TREE_SELECT, content: true },
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    return {
      items: docs.map((d) => ({
        ...this.transform(d),
        excerpt: buildExcerpt(d.content, params.search),
      })),
      pagination: calculatePagination(total, page, pageSize),
    };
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
    const doc = await this.prisma.knowledgeDoc.create({
      data: {
        title: data.title.trim(),
        content: data.content ?? '',
        category: data.category ?? null,
        tags: data.tags?.length ? toJsonString(data.tags) : null,
        parentId: data.parentId ?? null,
        projectId: data.projectId || null,
        icon: data.icon || null,
        type: data.type ?? 'document',
        sortOrder: 0,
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
  ) {
    const existing = await this.prisma.knowledgeDoc.findFirst({
      where: { id, deletedAt: null },
    });
    if (!existing) {
      throw new NotFoundException('知识条目不存在');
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
    if (data.title !== undefined) updateData.title = data.title.trim();
    if (data.content !== undefined) updateData.content = data.content;
    if (data.category !== undefined) updateData.category = data.category;
    if (data.tags !== undefined) updateData.tags = data.tags?.length ? toJsonString(data.tags) : null;
    if (data.parentId !== undefined) updateData.parentId = data.parentId;
    if (data.projectId !== undefined) updateData.projectId = data.projectId || null;
    if (data.icon !== undefined) updateData.icon = data.icon || null;
    if (data.isPinned !== undefined) updateData.isPinned = data.isPinned;
    if (data.type !== undefined) updateData.type = data.type;
    if (data.sortOrder !== undefined) updateData.sortOrder = data.sortOrder;

    const updated = await this.prisma.knowledgeDoc.update({
      where: { id },
      data: updateData,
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
        type: doc.type,
        parentId: doc.parentId,
        projectId: doc.projectId,
        category: doc.category,
        tags: doc.tags,
        icon: doc.icon,
        sortOrder: doc.sortOrder + 1,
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
          category: category || null,
          type: 'document',
          parentId: null,
          sortOrder: 0,
          createdById: user.id,
          updatedById: user.id,
        },
      });
      created.push(this.transform(doc));
    }
    return { success: true, count: created.length, items: created };
  }

  async getCategories(_user: AuthenticatedUser) {
    const docs = await this.prisma.knowledgeDoc.findMany({
      where: { deletedAt: null, NOT: { category: null } },
      select: { category: true },
      distinct: ['category'],
    });
    return docs.map((d) => d.category).filter(Boolean).sort() as string[];
  }
}

/** 从 HTML 里抽取纯文本摘要，命中关键词时围绕关键词截取 */
function buildExcerpt(content: string, keyword?: string): string {
  const text = String(content ?? '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return '';
  const query = keyword?.trim();
  if (query) {
    const index = text.toLowerCase().indexOf(query.toLowerCase());
    if (index >= 0) {
      const start = Math.max(0, index - 40);
      return `${start > 0 ? '…' : ''}${text.slice(start, start + 140)}${
        start + 140 < text.length ? '…' : ''
      }`;
    }
  }
  return text.slice(0, 140) + (text.length > 140 ? '…' : '');
}
