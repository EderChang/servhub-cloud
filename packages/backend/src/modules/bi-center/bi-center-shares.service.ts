import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { nanoid } from 'nanoid';
import { PrismaService } from '../../prisma/prisma.service';
import { BiCenterQueryService } from './bi-center-query.service';
import { BiCenterAiService, AiInsightResult } from './bi-center-ai.service';
import { hashSharePassword, parseJson, verifySharePassword } from './bi-center.util';
import { BoardContent, BoardWidget, QueryInput, QueryResult } from './bi-center.types';

@Injectable()
export class BiCenterSharesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queryService: BiCenterQueryService,
    private readonly aiService: BiCenterAiService,
  ) {}

  private parseExpire(value: any): Date | null {
    if (value === undefined || value === null || value === '') return null;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) throw new BadRequestException('有效期时间格式不正确');
    if (date.getTime() <= Date.now()) throw new BadRequestException('有效期必须晚于当前时间');
    return date;
  }

  private shareDto(share: any) {
    return {
      id: share.id,
      boardId: share.boardId,
      boardName: share.board?.name ?? '',
      boardKind: share.board?.kind ?? 'dashboard',
      token: share.token,
      enabled: share.enabled,
      hasPassword: Boolean(share.password),
      expireAt: share.expireAt,
      visitCount: share.visitCount,
      createdAt: share.createdAt,
      updatedAt: share.updatedAt,
      boardPublishedAt: share.board?.publishedAt ?? null,
    };
  }

  async list() {
    const shares = await this.prisma.biShare.findMany({
      orderBy: { createdAt: 'desc' },
      include: { board: { select: { name: true, kind: true, publishedAt: true } } },
    });
    return shares.map((share) => this.shareDto(share));
  }

  async create(dto: { boardId?: string; password?: string; expireAt?: string }, userId?: string) {
    const boardId = String(dto.boardId ?? '').trim();
    if (!boardId) throw new BadRequestException('请选择要分享的看板');
    const board = await this.prisma.biBoard.findUnique({ where: { id: boardId } });
    if (!board) throw new NotFoundException('看板不存在或已被删除');
    if (!board.publishedContent || !board.publishedAt) {
      throw new BadRequestException('请先发布看板，再创建分享链接（分享内容为发布时的快照）');
    }
    let passwordHash: string | null = null;
    if (dto.password !== undefined && dto.password !== null && String(dto.password).trim() !== '') {
      const password = String(dto.password);
      if (password.length < 8 || password.length > 32) throw new BadRequestException('访问密码长度需为 8-32 位');
      passwordHash = hashSharePassword(password);
    }
    const expireAt = dto.expireAt?.trim()
      ? this.parseExpire(dto.expireAt)
      : new Date(Date.now() + 30 * 86_400_000); // 等保二级：默认 30 天有效期，到期自动失效
    let token = nanoid(16);
    for (let i = 0; i < 5; i += 1) {
      const exists = await this.prisma.biShare.findUnique({ where: { token }, select: { id: true } });
      if (!exists) break;
      token = nanoid(16);
    }
    const created = await this.prisma.biShare.create({
      data: {
        boardId,
        token,
        password: passwordHash,
        expireAt,
        createdById: userId ?? null,
      },
      include: { board: { select: { name: true, kind: true, publishedAt: true } } },
    });
    return this.shareDto(created);
  }

  async update(
    id: string,
    dto: { enabled?: boolean; password?: string | null; expireAt?: string | null },
  ) {
    const existing = await this.prisma.biShare.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('分享链接不存在');
    const data: Record<string, any> = {};
    if (dto.enabled !== undefined) data.enabled = Boolean(dto.enabled);
    if (dto.password !== undefined) {
      if (dto.password === null || dto.password === '') {
        data.password = null;
      } else {
        const password = String(dto.password);
        if (password.length < 8 || password.length > 32) throw new BadRequestException('访问密码长度需为 8-32 位');
        data.password = hashSharePassword(password);
      }
    }
    if (dto.expireAt !== undefined) {
      data.expireAt = dto.expireAt === null || dto.expireAt === ''
        ? null
        : this.parseExpire(dto.expireAt);
    }
    const updated = await this.prisma.biShare.update({
      where: { id },
      data,
      include: { board: { select: { name: true, kind: true, publishedAt: true } } },
    });
    return this.shareDto(updated);
  }

  async remove(id: string) {
    const existing = await this.prisma.biShare.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('分享链接不存在');
    await this.prisma.biShare.delete({ where: { id } });
    return { success: true };
  }

  /** 校验分享 token 状态（存在、启用、未过期） */
  private async resolveShare(token: string) {
    const share = await this.prisma.biShare.findUnique({
      where: { token: String(token ?? '').trim() },
      include: { board: true },
    });
    if (!share) throw new NotFoundException('分享链接不存在或已失效');
    if (!share.enabled) throw new ForbiddenException('该分享已被停用');
    if (share.expireAt && share.expireAt.getTime() <= Date.now()) {
      throw new ForbiddenException('该分享链接已过期');
    }
    return share;
  }

  private publishedSnapshot(board: any): BoardContent {
    const content = parseJson<BoardContent | null>(board.publishedContent, null);
    return { widgets: content && Array.isArray(content.widgets) ? content.widgets : [] };
  }

  async publicAccess(token: string, password?: string) {
    const share = await this.resolveShare(token);
    const requirePassword = Boolean(share.password);
    if (requirePassword && !verifySharePassword(password, share.password)) {
      return {
        shared: false,
        requirePassword: true,
        passwordError: Boolean(password),
        boardName: '',
      };
    }
    const board = share.board;
    if (!board || !board.publishedContent || !board.publishedAt) {
      throw new NotFoundException('看板尚未发布，暂时无法访问');
    }
    await this.prisma.biShare.update({
      where: { id: share.id },
      data: { visitCount: { increment: 1 } },
    }).catch(() => undefined);
    return {
      shared: true,
      requirePassword: false,
      name: board.name,
      kind: board.kind,
      width: board.width,
      height: board.height,
      theme: board.theme,
      background: board.background ?? '',
      publishedAt: board.publishedAt,
      version: board.version,
      content: this.publishedSnapshot(board),
    };
  }

  /** 分享范围内允许访问的数据集：来自组件查询、切片器/智能体配置以及组合布局的子组件 */
  private collectTableIds(widgets: BoardWidget[], target: Set<string>, depth = 0) {
    if (!Array.isArray(widgets) || depth > 2) return;
    for (const widget of widgets) {
      const queryTable = widget?.query?.tableId;
      if (queryTable) target.add(queryTable);
      const styleTable = widget?.style?.tableId;
      if (typeof styleTable === 'string' && styleTable) target.add(styleTable);
      if (widget?.chartType === 'composite' && Array.isArray(widget?.style?.children)) {
        this.collectTableIds(widget.style.children as BoardWidget[], target, depth + 1);
      }
    }
  }

  async publicQuery(token: string, password: string | undefined, query: QueryInput): Promise<QueryResult> {
    const share = await this.resolveShare(token);
    if (share.password && !verifySharePassword(password, share.password)) {
      throw new ForbiddenException('访问密码错误');
    }
    const board = share.board;
    if (!board || !board.publishedContent || !board.publishedAt) {
      throw new NotFoundException('看板尚未发布，暂时无法访问');
    }
    const snapshot = this.publishedSnapshot(board);
    const tableIds = new Set<string>();
    this.collectTableIds(snapshot.widgets, tableIds);
    if (!query || typeof query !== 'object' || !query.tableId) {
      throw new BadRequestException('缺少查询参数');
    }
    if (!tableIds.has(query.tableId)) {
      throw new ForbiddenException('该数据集不在分享的看板范围内');
    }
    const sanitized: QueryInput = {
      tableId: query.tableId,
      detail: Boolean(query.detail),
      dimensions: Array.isArray(query.dimensions) ? query.dimensions.slice(0, 8) : [],
      measures: Array.isArray(query.measures) ? query.measures.slice(0, 8) : [],
      ...(query.filters && typeof query.filters === 'object' ? { filters: query.filters } : {}),
      ...(Array.isArray(query.sort) ? { sort: query.sort.slice(0, 4) } : {}),
      limit: Math.min(Math.max(Number(query.limit) || 500, 1), query.detail ? 20000 : 10000),
    };
    return this.queryService.runQuery(sanitized);
  }

  /** 公开分享中的智能体组件分析 */
  async publicAi(
    token: string,
    password: string | undefined,
    body: { tableId?: string; question?: string },
  ): Promise<AiInsightResult> {
    const share = await this.resolveShare(token);
    if (share.password && !verifySharePassword(password, share.password)) {
      throw new ForbiddenException('访问密码错误');
    }
    const board = share.board;
    if (!board || !board.publishedContent || !board.publishedAt) {
      throw new NotFoundException('看板尚未发布，暂时无法访问');
    }
    const snapshot = this.publishedSnapshot(board);
    const tableIds = new Set<string>();
    this.collectTableIds(snapshot.widgets, tableIds);
    const tableId = String(body?.tableId ?? '').trim();
    if (!tableId) throw new BadRequestException('缺少数据集参数');
    if (!tableIds.has(tableId)) {
      throw new ForbiddenException('该数据集不在分享的看板范围内');
    }
    return this.aiService.generate({ tableId, question: body?.question });
  }
}
