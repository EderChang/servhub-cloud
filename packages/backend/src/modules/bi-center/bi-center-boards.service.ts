import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { BiBoard } from '@prisma/client';
import { nanoid } from 'nanoid';
import { PrismaService } from '../../prisma/prisma.service';
import { parseJson, toJson, uniqueName } from './bi-center.util';
import {
  AGGREGATIONS,
  Aggregation,
  BOARD_THEMES,
  BoardContent,
  BoardWidget,
  CHART_TYPES,
  QueryInput,
} from './bi-center.types';

const MAX_WIDGETS = 80;

@Injectable()
export class BiCenterBoardsService {
  constructor(private readonly prisma: PrismaService) {}

  private assertKind(kind: any): 'dashboard' | 'screen' {
    if (kind !== 'dashboard' && kind !== 'screen') throw new BadRequestException('看板类型不合法');
    return kind;
  }

  private assertSize(width: any, height: any) {
    const w = Number(width);
    const h = Number(height);
    if (!Number.isFinite(w) || !Number.isFinite(h)) throw new BadRequestException('画布尺寸不合法');
    if (w < 320 || w > 7680 || h < 240 || h > 4320) {
      throw new BadRequestException('画布尺寸需在 320×240 ~ 7680×4320 之间');
    }
    return { width: Math.round(w), height: Math.round(h) };
  }

  private assertTheme(theme: any, fallback = 'classic') {
    if (theme === undefined || theme === null || theme === '') return fallback;
    if (!BOARD_THEMES.includes(String(theme))) throw new BadRequestException('不支持的主题');
    return String(theme);
  }

  private sanitizeQuery(raw: any, maxLimit = 10000): QueryInput {
    const q = raw && typeof raw === 'object' ? raw : {};
    const detail = Boolean(q.detail);
    const query: QueryInput = {
      tableId: String(q.tableId ?? ''),
      dimensions: Array.isArray(q.dimensions)
        ? q.dimensions.slice(0, 8).map((dim: any) => ({
          field: String(dim?.field ?? ''),
          ...(dim?.granularity && dim.granularity !== 'none' ? { granularity: dim.granularity } : {}),
        }))
        : [],
      measures: Array.isArray(q.measures)
        ? q.measures.slice(0, 8).map((measure: any) => {
          const formula = typeof measure?.formula === 'string' ? measure.formula.trim() : '';
          if (formula) {
            const label = String(measure?.label ?? '').trim().slice(0, 60);
            const format = ['percent', 'currency', 'integer', 'decimal1', 'decimal2'].includes(measure?.format)
              ? measure.format
              : null;
            const key = typeof measure?.key === 'string' && /^[A-Za-z0-9_-]{1,48}$/.test(measure.key)
              ? measure.key
              : undefined;
            return {
              field: '',
              agg: 'sum' as Aggregation,
              formula,
              ...(label ? { label } : {}),
              format,
              ...(key ? { key } : {}),
            };
          }
          return {
            field: String(measure?.field ?? ''),
            agg: AGGREGATIONS.includes(measure?.agg) ? measure.agg : 'sum',
          };
        })
        : [],
    };
    if (detail) query.detail = true;
    if (q.filters && typeof q.filters === 'object') query.filters = q.filters;
    if (Array.isArray(q.sort)) {
      query.sort = q.sort.slice(0, 4).map((item: any) => ({
        field: String(item?.field ?? ''),
        order: item?.order === 'asc' ? 'asc' : 'desc',
      }));
    }
    if (q.limit !== undefined && q.limit !== null && q.limit !== '') {
      const limit = Number(q.limit);
      if (Number.isFinite(limit) && limit > 0) query.limit = Math.min(Math.floor(limit), maxLimit);
    }
    return query;
  }

  private sanitizeContent(raw: any, width: number, height: number): BoardContent {
    const source = raw && typeof raw === 'object' ? raw : { widgets: [] };
    if (!Array.isArray(source.widgets)) throw new BadRequestException('看板内容格式不正确（widgets 需为数组）');
    if (source.widgets.length > MAX_WIDGETS) throw new BadRequestException(`单个看板最多放置 ${MAX_WIDGETS} 个组件`);
    const usedIds = new Set<string>();
    const buildWidget = (item: any, index: number, boundsW: number, boundsH: number, depth: number, idPrefix = ''): BoardWidget => {
      let id = String(item?.id ?? '').trim() || `w_${nanoid(8)}`;
      if (usedIds.has(id)) id = `w_${nanoid(8)}`;
      usedIds.add(id);
      const chartType = CHART_TYPES.includes(item?.chartType) ? item.chartType : 'bar';
      const w = Math.max(60, Math.round(Number(item?.w) || 400));
      const h = Math.max(40, Math.round(Number(item?.h) || 260));
      const clampedW = Math.min(w, boundsW);
      const clampedH = Math.min(h, boundsH);
      const x = Math.min(Math.max(0, Math.round(Number(item?.x) || 0)), Math.max(0, boundsW - clampedW));
      const y = Math.min(Math.max(0, Math.round(Number(item?.y) || 0)), Math.max(0, boundsH - clampedH));
      const rawStyle = item?.style && typeof item.style === 'object' && !Array.isArray(item.style) ? item.style : {};
      const style: Record<string, any> = { ...rawStyle };
      if (chartType === 'composite') {
        if (depth < 2 && Array.isArray(rawStyle.children)) {
          style.children = rawStyle.children
            .slice(0, 40)
            .map((child: any, childIndex: number) => buildWidget(child, childIndex, clampedW, clampedH, depth + 1, `${idPrefix}${index}_`));
        } else {
          style.children = [];
        }
      } else {
        delete style.children;
      }
      const widget: BoardWidget = {
        id: `${idPrefix}${id}`.slice(0, 80),
        chartId: item?.chartId ? String(item.chartId) : undefined,
        name: String(item?.name ?? `组件 ${index + 1}`).slice(0, 80),
        chartType,
        query: this.sanitizeQuery(item?.query, chartType === 'table' || chartType === 'gallery' ? 20000 : 10000),
        style,
        showTitle: item?.showTitle !== false,
        x,
        y,
        w: clampedW,
        h: clampedH,
      };
      if (typeof item?.background === 'string' && item.background) widget.background = item.background.slice(0, 120);
      return widget;
    };
    const widgets: BoardWidget[] = source.widgets.map((item: any, index: number) =>
      buildWidget(item, index, width, height, 0),
    );
    return { widgets };
  }

  private toSummary(board: BiBoard & { _count?: { shares?: number } }, shareCount?: number) {
    const content = parseJson<BoardContent | null>(board.content, null);
    const published = parseJson<BoardContent | null>(board.publishedContent, null);
    const isPublished = Boolean(board.publishedAt && published);
    const hasDraftChanges = isPublished && (board.content ?? '') !== (board.publishedContent ?? '');
    return {
      id: board.id,
      name: board.name,
      description: board.description ?? '',
      kind: board.kind,
      width: board.width,
      height: board.height,
      theme: board.theme,
      background: board.background ?? '',
      version: board.version,
      publishedAt: board.publishedAt,
      isPublished,
      hasDraftChanges,
      widgetCount: content?.widgets?.length ?? 0,
      shareCount: shareCount ?? board._count?.shares ?? 0,
      createdAt: board.createdAt,
      updatedAt: board.updatedAt,
    };
  }

  async list(options: { kind?: string; search?: string }) {
    const keyword = String(options.search ?? '').trim();
    const kind = options.kind && ['dashboard', 'screen'].includes(options.kind) ? options.kind : undefined;
    const boards = await this.prisma.biBoard.findMany({
      where: {
        ...(kind ? { kind } : {}),
        ...(keyword ? { name: { contains: keyword } } : {}),
      },
      orderBy: { updatedAt: 'desc' },
      include: { _count: { select: { shares: true } } },
    });
    return boards.map((board) => this.toSummary(board as any));
  }

  async get(id: string) {
    const board = await this.prisma.biBoard.findUnique({
      where: { id },
      include: { shares: { orderBy: { createdAt: 'desc' } } },
    });
    if (!board) throw new NotFoundException('看板不存在或已被删除');
    const content = parseJson<BoardContent>(board.content, { widgets: [] });
    const publishedContent = parseJson<BoardContent | null>(board.publishedContent, null);
    return {
      ...this.toSummary(board as any, board.shares.length),
      content: { widgets: Array.isArray(content.widgets) ? content.widgets : [] },
      publishedContent: publishedContent && Array.isArray(publishedContent.widgets)
        ? publishedContent
        : null,
      shares: board.shares.map((share) => ({
        id: share.id,
        token: share.token,
        enabled: share.enabled,
        hasPassword: Boolean(share.password),
        expireAt: share.expireAt,
        visitCount: share.visitCount,
        createdAt: share.createdAt,
      })),
    };
  }

  async create(
    dto: { name?: string; description?: string; kind?: string; width?: number; height?: number; theme?: string; background?: string },
    userId?: string,
  ) {
    const name = String(dto.name ?? '').trim();
    if (!name) throw new BadRequestException('请填写看板名称');
    if (name.length > 80) throw new BadRequestException('看板名称不能超过 80 个字符');
    const kind = this.assertKind(dto.kind ?? 'dashboard');
    const defaults = kind === 'screen'
      ? { width: 1920, height: 1080, theme: 'tech' }
      : { width: 1440, height: 900, theme: 'classic' };
    const { width, height } = this.assertSize(dto.width ?? defaults.width, dto.height ?? defaults.height);
    const theme = this.assertTheme(dto.theme, defaults.theme);
    const board = await this.prisma.biBoard.create({
      data: {
        name,
        description: String(dto.description ?? '').trim() || null,
        kind,
        width,
        height,
        theme,
        background: String(dto.background ?? '').trim() || null,
        content: toJson({ widgets: [] }),
        createdById: userId ?? null,
      },
    });
    return this.get(board.id);
  }

  async update(
    id: string,
    dto: {
      name?: string;
      description?: string;
      width?: number;
      height?: number;
      theme?: string;
      background?: string;
      content?: any;
    },
  ) {
    const existing = await this.prisma.biBoard.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('看板不存在或已被删除');
    const data: Record<string, any> = {};
    if (dto.name !== undefined) {
      const nextName = String(dto.name).trim();
      if (!nextName) throw new BadRequestException('请填写看板名称');
      if (nextName.length > 80) throw new BadRequestException('看板名称不能超过 80 个字符');
      data.name = nextName;
    }
    if (dto.description !== undefined) data.description = String(dto.description).trim() || null;
    let width = existing.width;
    let height = existing.height;
    if (dto.width !== undefined || dto.height !== undefined) {
      const size = this.assertSize(dto.width ?? existing.width, dto.height ?? existing.height);
      width = size.width;
      height = size.height;
      data.width = width;
      data.height = height;
    }
    if (dto.theme !== undefined) data.theme = this.assertTheme(dto.theme, existing.theme);
    if (dto.background !== undefined) data.background = String(dto.background ?? '').trim() || null;
    if (dto.content !== undefined) {
      const content = this.sanitizeContent(dto.content, width, height);
      data.content = toJson(content);
    }
    await this.prisma.biBoard.update({ where: { id }, data });
    return this.get(id);
  }

  async publish(id: string) {
    const existing = await this.prisma.biBoard.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('看板不存在或已被删除');
    const content = parseJson<BoardContent>(existing.content, { widgets: [] });
    const publishedContent = toJson({ widgets: Array.isArray(content.widgets) ? content.widgets : [] });
    await this.prisma.biBoard.update({
      where: { id },
      data: {
        publishedContent,
        publishedAt: new Date(),
        version: { increment: 1 },
      },
    });
    return this.get(id);
  }

  async restorePublished(id: string) {
    const existing = await this.prisma.biBoard.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('看板不存在或已被删除');
    if (!existing.publishedContent) throw new BadRequestException('看板尚未发布，没有可恢复的已发布版本');
    await this.prisma.biBoard.update({
      where: { id },
      data: { content: existing.publishedContent },
    });
    return this.get(id);
  }

  async duplicate(id: string, userId?: string) {
    const existing = await this.prisma.biBoard.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('看板不存在或已被删除');
    const siblings = await this.prisma.biBoard.findMany({ where: { kind: existing.kind }, select: { name: true } });
    const name = uniqueName(`${existing.name} 副本`, siblings.map((item) => item.name));
    const content = parseJson<BoardContent>(existing.content, { widgets: [] });
    const created = await this.prisma.biBoard.create({
      data: {
        name,
        description: existing.description,
        kind: existing.kind,
        width: existing.width,
        height: existing.height,
        theme: existing.theme,
        background: existing.background,
        content: toJson({ widgets: Array.isArray(content.widgets) ? content.widgets : [] }),
        createdById: userId ?? null,
      },
    });
    return this.get(created.id);
  }

  async remove(id: string) {
    const existing = await this.prisma.biBoard.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('看板不存在或已被删除');
    await this.prisma.biBoard.delete({ where: { id } });
    return { success: true };
  }
}
