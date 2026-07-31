import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import {
  toJsonString,
  fromJsonString,
  calculatePagination,
} from '../../common/utils';

const KNOWLEDGE_ENTITY_NAME = 'KnowledgeBase';

type KnowledgeType = 'folder' | 'document';

interface KnowledgeData {
  title: string;
  content: string;
  category?: string;
  tags?: string[];
  parentId?: string | null;
  type?: KnowledgeType;
  sortOrder?: number;
}

interface KnowledgeRecord {
  id: string;
  name: string;
  data: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface KnowledgeTreeNode {
  id: string;
  title: string;
  type: KnowledgeType;
  parentId: string | null;
  sortOrder: number;
  category?: string;
  content?: string;
  createdAt: Date;
  updatedAt: Date;
  children: KnowledgeTreeNode[];
}

@Injectable()
export class KnowledgeService {
  private readonly logger = new Logger(KnowledgeService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** 自动创建 KnowledgeBase 实体（如果不存在） */
  private async getEntity() {
    const entity = await this.prisma.entityDef.findUnique({
      where: { name: KNOWLEDGE_ENTITY_NAME },
    });
    if (entity) return entity;
    const created = await this.prisma.entityDef.create({
      data: {
        name: KNOWLEDGE_ENTITY_NAME,
        label: '知识库',
        labelSingular: '知识',
        labelPlural: '知识库',
        description: '知识库文档管理',
      },
    });
    this.logger.log('自动创建 KnowledgeBase 实体');
    return created;
  }

  private transform(record: KnowledgeRecord) {
    const data = fromJsonString<KnowledgeData>(record.data, {} as KnowledgeData);
    return {
      id: record.id,
      title: data.title || record.name,
      content: data.content || '',
      category: data.category || '',
      tags: Array.isArray(data.tags) ? data.tags : [],
      parentId: data.parentId ?? null,
      type: (data.type ?? 'document') as KnowledgeType,
      sortOrder: data.sortOrder ?? 0,
      name: record.name,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }

  /** 获取完整树结构 */
  async getTree(_user: AuthenticatedUser): Promise<KnowledgeTreeNode[]> {
    const entity = await this.getEntity();
    const records = (await this.prisma.record.findMany({
      where: { entityId: entity.id, deletedAt: null },
      orderBy: [{ createdAt: 'asc' }],
    })) as KnowledgeRecord[];

    const nodes: KnowledgeTreeNode[] = records.map((r) => {
      const data = fromJsonString<KnowledgeData>(r.data, {} as KnowledgeData);
      return {
        id: r.id,
        title: data.title || r.name,
        type: (data.type ?? 'document') as KnowledgeType,
        parentId: data.parentId ?? null,
        sortOrder: data.sortOrder ?? 0,
        category: data.category || '',
        content: data.content || '',
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        children: [],
      };
    });

    // 构建树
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
    // 排序：文件夹在前，然后按 sortOrder，再按 createdAt
    const sortNodes = (arr: KnowledgeTreeNode[]) => {
      arr.sort((a, b) => {
        if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
        if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
        return a.createdAt.getTime() - b.createdAt.getTime();
      });
      arr.forEach((n) => sortNodes(n.children));
    };
    sortNodes(roots);
    return roots;
  }

  async findAll(
    params: { page?: number; pageSize?: number; search?: string; category?: string; parentId?: string | null },
    _user: AuthenticatedUser,
  ) {
    const entity = await this.getEntity();
    const page = params.page ?? 1;
    const pageSize = Math.min(params.pageSize ?? 20, 200);

    const conditions: Record<string, unknown>[] = [
      { entityId: entity.id },
      { deletedAt: null },
    ];

    if (params.search) {
      conditions.push({
        OR: [
          { name: { contains: params.search } },
          { data: { contains: params.search } },
        ],
      });
    }

    if (params.category) {
      conditions.push({
        data: { contains: `"category":${JSON.stringify(params.category)}` },
      });
    }

    // 按 parentId 筛选（null = 根级）
    if (params.parentId !== undefined) {
      if (params.parentId === null || params.parentId === 'null') {
        conditions.push({
          OR: [
            { data: { contains: '"parentId":null' } },
            { data: { contains: '"parentId":""' } },
            { data: null },
          ],
        });
      } else {
        conditions.push({
          data: { contains: `"parentId":${JSON.stringify(params.parentId)}` },
        });
      }
    }

    const where = { AND: conditions };

    const [total, records] = await Promise.all([
      this.prisma.record.count({ where }),
      this.prisma.record.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    return {
      items: records.map((r) => this.transform(r)),
      pagination: calculatePagination(total, page, pageSize),
    };
  }

  async findOne(id: string, _user: AuthenticatedUser) {
    const entity = await this.getEntity();
    const record = await this.prisma.record.findFirst({
      where: { id, entityId: entity.id, deletedAt: null },
    });
    if (!record) {
      throw new NotFoundException('知识条目不存在');
    }
    return this.transform(record);
  }

  async create(
    data: {
      title: string;
      content?: string;
      category?: string;
      tags?: string[];
      parentId?: string | null;
      type?: KnowledgeType;
    },
    user: AuthenticatedUser,
  ) {
    const entity = await this.getEntity();
    if (!data.title?.trim()) {
      throw new BadRequestException('标题不能为空');
    }
    // 验证 parentId
    if (data.parentId) {
      const parent = await this.prisma.record.findFirst({
        where: { id: data.parentId, entityId: entity.id, deletedAt: null },
      });
      if (!parent) {
        throw new BadRequestException('父级文件夹不存在');
      }
      const parentData = fromJsonString<KnowledgeData>(parent.data, {} as KnowledgeData);
      if (parentData.type !== 'folder') {
        throw new BadRequestException('父级必须是文件夹');
      }
    }
    const knowledgeData: KnowledgeData = {
      title: data.title.trim(),
      content: data.content ?? '',
      category: data.category ?? '',
      tags: Array.isArray(data.tags) ? data.tags : [],
      parentId: data.parentId ?? null,
      type: data.type ?? 'document',
      sortOrder: 0,
    };
    const record = await this.prisma.record.create({
      data: {
        entityId: entity.id,
        name: knowledgeData.title,
        data: toJsonString(knowledgeData),
        createdById: user.id,
        updatedById: user.id,
      },
    });
    return this.transform(record);
  }

  async update(
    id: string,
    data: Partial<{
      title: string;
      content: string;
      category: string;
      tags: string[];
      parentId: string | null;
      type: KnowledgeType;
      sortOrder: number;
    }>,
    user: AuthenticatedUser,
  ) {
    const entity = await this.getEntity();
    const record = await this.prisma.record.findFirst({
      where: { id, entityId: entity.id, deletedAt: null },
    });
    if (!record) {
      throw new NotFoundException('知识条目不存在');
    }
    const existing = fromJsonString<KnowledgeData>(record.data, {} as KnowledgeData);
    const merged: KnowledgeData = {
      title: data.title !== undefined ? data.title.trim() : existing.title,
      content: data.content !== undefined ? data.content : existing.content,
      category: data.category !== undefined ? data.category : existing.category,
      tags: data.tags !== undefined ? data.tags : existing.tags,
      parentId: data.parentId !== undefined ? data.parentId : existing.parentId,
      type: data.type !== undefined ? data.type : (existing.type ?? 'document'),
      sortOrder: data.sortOrder !== undefined ? data.sortOrder : (existing.sortOrder ?? 0),
    };
    if (!merged.title?.trim()) {
      throw new BadRequestException('标题不能为空');
    }
    // 防止将节点移动到自身或其后代下
    if (data.parentId && data.parentId === id) {
      throw new BadRequestException('不能将节点移动到自身下');
    }
    const updated = await this.prisma.record.update({
      where: { id },
      data: {
        name: merged.title,
        data: toJsonString(merged),
        updatedById: user.id,
      },
    });
    return this.transform(updated);
  }

  async remove(id: string, _user: AuthenticatedUser) {
    const entity = await this.getEntity();
    const record = await this.prisma.record.findFirst({
      where: { id, entityId: entity.id, deletedAt: null },
    });
    if (!record) {
      throw new NotFoundException('知识条目不存在');
    }
    // 递归删除子节点
    await this.deleteChildren(id, entity.id);
    await this.prisma.record.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
    return { success: true, message: '知识条目已删除' };
  }

  private async deleteChildren(parentId: string, entityId: string) {
    const children = await this.prisma.record.findMany({
      where: { entityId, deletedAt: null },
    });
    for (const child of children) {
      const data = fromJsonString<KnowledgeData>(child.data, {} as KnowledgeData);
      if (data.parentId === parentId) {
        await this.deleteChildren(child.id, entityId);
        await this.prisma.record.update({
          where: { id: child.id },
          data: { deletedAt: new Date() },
        });
      }
    }
  }

  async importText(text: string, user: AuthenticatedUser) {
    const entity = await this.getEntity();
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

    const created: ReturnType<KnowledgeService['transform']>[] = [];
    await this.prisma.$transaction(async (tx: any) => {
      for (const line of lines) {
        const parts = line.split('|').map((p) => p.trim());
        const title = parts[0] || '';
        const category = parts[1] || '';
        const content = parts[2] || '';
        if (!title) continue;
        const knowledgeData: KnowledgeData = {
          title,
          content,
          category,
          tags: [],
          parentId: null,
          type: 'document',
          sortOrder: 0,
        };
        const record = await tx.record.create({
          data: {
            entityId: entity.id,
            name: title,
            data: toJsonString(knowledgeData),
            createdById: user.id,
            updatedById: user.id,
          },
        });
        created.push(this.transform(record));
      }
    });
    return { success: true, count: created.length, items: created };
  }

  async getCategories(_user: AuthenticatedUser) {
    const entity = await this.getEntity();
    const records = await this.prisma.record.findMany({
      where: { entityId: entity.id, deletedAt: null },
      select: { data: true },
    });
    const categories = new Set<string>();
    for (const r of records) {
      const data = fromJsonString<KnowledgeData>(r.data, {} as KnowledgeData);
      if (data.category) categories.add(data.category);
    }
    return Array.from(categories).sort();
  }
}
