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

type KnowledgeType = 'folder' | 'document';

interface KnowledgeDoc {
  id: string;
  title: string;
  content: string;
  type: KnowledgeType;
  parentId: string | null;
  sortOrder: number;
  category?: string | null;
  tags?: string[] | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface KnowledgeTreeNode extends KnowledgeDoc {
  children: KnowledgeTreeNode[];
}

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
      // 软删除旧 Record
      await this.prisma.record.updateMany({
        where: { entityId: oldEntity.id },
        data: { deletedAt: new Date() },
      });
      this.logger.log('旧知识库数据迁移完成');
    }

    // 删除旧的 KnowledgeBase 实体（会级联删除已软删除的 Record）
    await this.prisma.entityDef.delete({
      where: { id: oldEntity.id },
    }).catch(() => {});
    this.logger.log('已清理旧 KnowledgeBase 实体');
  }

  private transform(doc: any): KnowledgeDoc {
    return {
      id: doc.id,
      title: doc.title,
      content: doc.content || '',
      type: (doc.type as KnowledgeType) || 'document',
      parentId: doc.parentId || null,
      sortOrder: doc.sortOrder ?? 0,
      category: doc.category || null,
      tags: doc.tags ? fromJsonString<string[]>(doc.tags, []) : [],
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    };
  }

  /** 获取完整树结构 */
  async getTree(_user: AuthenticatedUser): Promise<KnowledgeTreeNode[]> {
    await this.migrateFromRecordTable();

    const docs = await this.prisma.knowledgeDoc.findMany({
      where: { deletedAt: null },
      orderBy: [{ createdAt: 'asc' }],
    });

    const nodes: KnowledgeTreeNode[] = docs.map((d) => ({
      ...this.transform(d),
      children: [],
    }));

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
    const page = params.page ?? 1;
    const pageSize = Math.min(params.pageSize ?? 20, 200);

    const where: Record<string, unknown> = { deletedAt: null };

    if (params.search) {
      where.OR = [
        { title: { contains: params.search } },
        { content: { contains: params.search } },
      ];
    }

    if (params.category) {
      where.category = params.category;
    }

    if (params.parentId !== undefined) {
      if (params.parentId === null || params.parentId === 'null') {
        where.parentId = null;
      } else {
        where.parentId = params.parentId;
      }
    }

    const [total, docs] = await Promise.all([
      this.prisma.knowledgeDoc.count({ where }),
      this.prisma.knowledgeDoc.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    return {
      items: docs.map((d) => this.transform(d)),
      pagination: calculatePagination(total, page, pageSize),
    };
  }

  async findOne(id: string, _user: AuthenticatedUser) {
    const doc = await this.prisma.knowledgeDoc.findFirst({
      where: { id, deletedAt: null },
    });
    if (!doc) {
      throw new NotFoundException('知识条目不存在');
    }
    return this.transform(doc);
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
    if (!data.title?.trim()) {
      throw new BadRequestException('标题不能为空');
    }
    // 验证 parentId
    if (data.parentId) {
      const parent = await this.prisma.knowledgeDoc.findFirst({
        where: { id: data.parentId, deletedAt: null },
      });
      if (!parent) {
        throw new BadRequestException('父级文件夹不存在');
      }
      if (parent.type !== 'folder') {
        throw new BadRequestException('父级必须是文件夹');
      }
    }
    const doc = await this.prisma.knowledgeDoc.create({
      data: {
        title: data.title.trim(),
        content: data.content ?? '',
        category: data.category ?? null,
        tags: data.tags?.length ? toJsonString(data.tags) : null,
        parentId: data.parentId ?? null,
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
    if (data.parentId && data.parentId === id) {
      throw new BadRequestException('不能将节点移动到自身下');
    }
    const updateData: Record<string, unknown> = { updatedById: user.id };
    if (data.title !== undefined) updateData.title = data.title.trim();
    if (data.content !== undefined) updateData.content = data.content;
    if (data.category !== undefined) updateData.category = data.category;
    if (data.tags !== undefined) updateData.tags = data.tags?.length ? toJsonString(data.tags) : null;
    if (data.parentId !== undefined) updateData.parentId = data.parentId;
    if (data.type !== undefined) updateData.type = data.type;
    if (data.sortOrder !== undefined) updateData.sortOrder = data.sortOrder;

    const updated = await this.prisma.knowledgeDoc.update({
      where: { id },
      data: updateData,
    });
    return this.transform(updated);
  }

  async remove(id: string, _user: AuthenticatedUser) {
    const doc = await this.prisma.knowledgeDoc.findFirst({
      where: { id, deletedAt: null },
    });
    if (!doc) {
      throw new NotFoundException('知识条目不存在');
    }
    // 递归删除子节点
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
