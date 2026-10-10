import {
  ConflictException,
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../../prisma/prisma.service';
import { buildWhereClause, calculatePagination, fromJsonString, toJsonString } from '../../common/utils';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { CreateShopDto, UpdateShopDto } from './dto';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';

const ALLOWED_ORDER_FIELDS = new Set([
  'createdAt',
  'updatedAt',
  'name',
  'platform',
  'status',
]);

const SEARCH_FIELDS = ['name', 'shopKey', 'platform'];

@Injectable()
export class BiShopService {
  constructor(private readonly prisma: PrismaService) {}

  async projectOptions() {
    const projects = await this.prisma.hrmsProject.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } });
    return projects.map((project) => ({ value: project.id, label: project.name }));
  }

  async findAll(query: PaginationDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const orderByField = query.orderBy && ALLOWED_ORDER_FIELDS.has(query.orderBy)
      ? query.orderBy
      : 'createdAt';
    const orderDir = query.orderDir ?? 'desc';

    const where = {
      ...(buildWhereClause(query.filters, SEARCH_FIELDS, query.search) as Record<
        string,
        unknown
      >),
    } as Prisma.BiShopWhereInput;

    const [total, items] = await Promise.all([
      this.prisma.biShop.count({ where }),
      this.prisma.biShop.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { [orderByField]: orderDir },
      }),
    ]);

    return {
      items: items.map((shop) => this.transformShop(shop)),
      pagination: calculatePagination(total, page, pageSize),
    };
  }

  async findOne(id: string) {
    const shop = await this.prisma.biShop.findUnique({
      where: { id },
    });

    if (!shop) {
      throw new NotFoundException('店铺不存在');
    }

    return this.transformShop(shop);
  }

  async create(dto: CreateShopDto, user: AuthenticatedUser) {
    await this.validateProject(dto.config);
    const exists = await this.prisma.biShop.findUnique({
      where: { shopKey: dto.shopKey },
      select: { id: true },
    });

    if (exists) {
      throw new ConflictException('店铺标识已存在');
    }

    const shop = await this.prisma.biShop.create({
      data: {
        name: dto.name,
        shopKey: dto.shopKey,
        platform: dto.platform,
        status: dto.status !== undefined ? String(dto.status) : 'active',
        config: dto.config ? toJsonString(dto.config) : null,
        createdById: user.id,
      },
    });

    return this.transformShop(shop);
  }

  async update(id: string, dto: UpdateShopDto) {
    await this.validateProject(dto.config);
    const shop = await this.prisma.biShop.findUnique({
      where: { id },
      select: { id: true, name: true },
    });

    if (!shop) {
      throw new NotFoundException('店铺不存在');
    }

    const updateData: Prisma.BiShopUpdateInput = {};

    if (dto.name !== undefined) {
      updateData.name = dto.name;
    }
    if (dto.platform !== undefined) {
      updateData.platform = dto.platform;
    }
    if (dto.status !== undefined) {
      updateData.status = String(dto.status);
    }
    if (dto.config !== undefined) {
      updateData.config = dto.config ? toJsonString(dto.config) : null;
    }

    const updated = await this.prisma.biShop.update({
      where: { id },
      data: updateData,
    });

    return this.transformShop(updated);
  }

  async remove(id: string) {
    const shop = await this.prisma.biShop.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!shop) {
      throw new NotFoundException('店铺不存在');
    }

    await this.prisma.biShop.delete({ where: { id } });

    return { id, deleted: true };
  }

  private async validateProject(config?: Record<string, unknown> | null) {
    if (config?.projectId == null) return;
    if (typeof config.projectId !== 'string' || !await this.prisma.hrmsProject.findUnique({ where: { id: config.projectId }, select: { id: true } })) {
      throw new BadRequestException('所属项目不存在');
    }
  }

  private transformShop(shop: {
    id: string;
    name: string;
    shopKey: string;
    platform: string;
    status: string;
    config: string | null;
    createdById: string | null;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: shop.id,
      name: shop.name,
      shopKey: shop.shopKey,
      platform: shop.platform,
      status: shop.status,
      config: fromJsonString<Record<string, unknown> | null>(shop.config, null),
      createdById: shop.createdById,
      createdAt: shop.createdAt,
      updatedAt: shop.updatedAt,
    };
  }
}
