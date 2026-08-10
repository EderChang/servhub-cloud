import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../../prisma/prisma.service';
import { fromJsonString, toJsonString } from '../../common/utils';

export interface WidgetPosition {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface WidgetConfig {
  metricField?: string;
  groupField?: string;
  chartStyle?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface LayoutWidget {
  id: string;
  title: string;
  widgetType: 'kpi' | 'line' | 'bar' | 'pie' | 'table' | 'number';
  position: WidgetPosition;
  config: WidgetConfig;
}

export interface LayoutConfig {
  columns?: number;
  gap?: number;
  [key: string]: unknown;
}

@Injectable()
export class BiLayoutService {
  constructor(private readonly prisma: PrismaService) {}

  async listLayouts(shopId: string, dashboardType: string, userId?: string) {
    const where: Prisma.BiDashboardLayoutWhereInput = {
      shopId,
      dashboardType,
      OR: [
        { userId: null },
        ...(userId ? [{ userId }] : []),
      ],
    };

    const layouts = await this.prisma.biDashboardLayout.findMany({
      where,
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    });

    return layouts.map((layout) => this.transformLayout(layout));
  }

  async getDefaultLayout(shopId: string, dashboardType: string, userId?: string) {
    if (userId) {
      const userDefault = await this.prisma.biDashboardLayout.findFirst({
        where: {
          shopId,
          dashboardType,
          userId,
          isDefault: true,
        },
      });

      if (userDefault) {
        return this.transformLayout(userDefault);
      }
    }

    const globalDefault = await this.prisma.biDashboardLayout.findFirst({
      where: {
        shopId,
        dashboardType,
        userId: null,
        isDefault: true,
      },
    });

    if (globalDefault) {
      return this.transformLayout(globalDefault);
    }

    const firstLayout = await this.prisma.biDashboardLayout.findFirst({
      where: {
        shopId,
        dashboardType,
        OR: [
          { userId: null },
          ...(userId ? [{ userId }] : []),
        ],
      },
      orderBy: { createdAt: 'asc' },
    });

    if (firstLayout) {
      return this.transformLayout(firstLayout);
    }

    return null;
  }

  async getLayout(id: string) {
    const layout = await this.prisma.biDashboardLayout.findUnique({
      where: { id },
    });

    if (!layout) {
      throw new NotFoundException('布局不存在');
    }

    return this.transformLayout(layout);
  }

  async createLayout(dto: {
    shopId: string;
    dashboardType: string;
    name: string;
    layout?: LayoutConfig;
    widgets?: LayoutWidget[];
    isDefault?: boolean;
  }, userId?: string) {
    if (dto.dashboardType === 'overview') {
      throw new BadRequestException('保留看板标识 overview 不可保存布局');
    }
    if (dto.isDefault) {
      await this.clearDefault(dto.shopId, dto.dashboardType, userId);
    }

    const layout = await this.prisma.biDashboardLayout.create({
      data: {
        shopId: dto.shopId,
        dashboardType: dto.dashboardType,
        name: dto.name,
        userId: userId ?? null,
        isDefault: dto.isDefault ?? false,
        layout: dto.layout ? toJsonString(dto.layout) : null,
        widgets: dto.widgets ? toJsonString(dto.widgets) : null,
      },
    });

    return this.transformLayout(layout);
  }

  async updateLayout(id: string, dto: {
    name?: string;
    layout?: LayoutConfig;
    widgets?: LayoutWidget[];
    isDefault?: boolean;
  }) {
    const layout = await this.prisma.biDashboardLayout.findUnique({
      where: { id },
      select: { id: true, shopId: true, dashboardType: true, userId: true },
    });

    if (!layout) {
      throw new NotFoundException('布局不存在');
    }

    if (dto.isDefault !== undefined && dto.isDefault) {
      await this.clearDefault(layout.shopId, layout.dashboardType, layout.userId ?? undefined);
    }

    const updateData: Prisma.BiDashboardLayoutUpdateInput = {};

    if (dto.name !== undefined) {
      updateData.name = dto.name;
    }
    if (dto.layout !== undefined) {
      updateData.layout = dto.layout ? toJsonString(dto.layout) : null;
    }
    if (dto.widgets !== undefined) {
      updateData.widgets = dto.widgets ? toJsonString(dto.widgets) : null;
    }
    if (dto.isDefault !== undefined) {
      updateData.isDefault = dto.isDefault;
    }

    const updated = await this.prisma.biDashboardLayout.update({
      where: { id },
      data: updateData,
    });

    return this.transformLayout(updated);
  }

  async deleteLayout(id: string) {
    const layout = await this.prisma.biDashboardLayout.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!layout) {
      throw new NotFoundException('布局不存在');
    }

    await this.prisma.biDashboardLayout.delete({ where: { id } });

    return { id, deleted: true };
  }

  async setDefault(id: string, userId?: string) {
    const layout = await this.prisma.biDashboardLayout.findUnique({
      where: { id },
      select: { id: true, shopId: true, dashboardType: true, userId: true },
    });

    if (!layout) {
      throw new NotFoundException('布局不存在');
    }

    await this.clearDefault(layout.shopId, layout.dashboardType, layout.userId ?? userId);

    await this.prisma.biDashboardLayout.update({
      where: { id },
      data: { isDefault: true },
    });

    return { id, isDefault: true };
  }

  private async clearDefault(shopId: string, dashboardType: string, userId?: string) {
    await this.prisma.biDashboardLayout.updateMany({
      where: {
        shopId,
        dashboardType,
        userId: userId ?? null,
        isDefault: true,
      },
      data: { isDefault: false },
    });
  }

  private transformLayout(layout: {
    id: string;
    shopId: string;
    userId: string | null;
    dashboardType: string;
    name: string;
    isDefault: boolean;
    layout: string | null;
    widgets: string | null;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: layout.id,
      shopId: layout.shopId,
      userId: layout.userId,
      dashboardType: layout.dashboardType,
      name: layout.name,
      isDefault: layout.isDefault,
      layout: fromJsonString<LayoutConfig | null>(layout.layout, null),
      widgets: fromJsonString<LayoutWidget[]>(layout.widgets, []),
      createdAt: layout.createdAt,
      updatedAt: layout.updatedAt,
    };
  }
}
