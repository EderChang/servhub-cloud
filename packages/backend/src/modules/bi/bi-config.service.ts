import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../../prisma/prisma.service';
import { fromJsonString, toJsonString } from '../../common/utils';

export interface FieldMappingDto {
  shopId: string;
  dashboardType: string;
  sourceField: string;
  targetField: string;
  fieldType: string;
  formatHint?: string;
  isRequired?: boolean;
  sortOrder?: number;
}

export interface AnomalyRuleDto {
  shopId: string;
  dashboardType: string;
  fieldKey: string;
  ruleName: string;
  conditionType?: string;
  threshold?: number;
  direction?: string;
  minValue?: number;
  isEnabled?: boolean;
  sortOrder?: number;
}

@Injectable()
export class BiConfigService {
  constructor(private readonly prisma: PrismaService) {}

  async listFieldMappings(shopId: string, dashboardType: string) {
    const mappings = await this.prisma.biFieldMapping.findMany({
      where: {
        shopId,
        dashboardType,
      },
      orderBy: { sortOrder: 'asc' },
    });

    return mappings.map((mapping) => this.transformFieldMapping(mapping));
  }

  async createFieldMapping(dto: FieldMappingDto) {
    if (dto.dashboardType === 'overview') {
      throw new BadRequestException('数据纵览为只读看板，不能配置字段映射');
    }
    const exists = await this.prisma.biFieldMapping.findUnique({
      where: {
        shopId_dashboardType_sourceField: {
          shopId: dto.shopId,
          dashboardType: dto.dashboardType,
          sourceField: dto.sourceField,
        },
      },
      select: { id: true },
    });

    if (exists) {
      throw new ConflictException('源字段已存在');
    }

    const mapping = await this.prisma.biFieldMapping.create({
      data: {
        shopId: dto.shopId,
        dashboardType: dto.dashboardType,
        sourceField: dto.sourceField,
        targetField: dto.targetField,
        fieldType: dto.fieldType,
        formatHint: dto.formatHint ?? null,
        isRequired: dto.isRequired ?? false,
        sortOrder: dto.sortOrder ?? 0,
      },
    });

    return this.transformFieldMapping(mapping);
  }

  async updateFieldMapping(id: string, dto: Partial<FieldMappingDto>) {
    const mapping = await this.prisma.biFieldMapping.findUnique({
      where: { id },
      select: { id: true, shopId: true, dashboardType: true, sourceField: true },
    });

    if (!mapping) {
      throw new NotFoundException('字段映射不存在');
    }

    if (dto.sourceField !== undefined && dto.sourceField !== mapping.sourceField) {
      const exists = await this.prisma.biFieldMapping.findUnique({
        where: {
          shopId_dashboardType_sourceField: {
            shopId: mapping.shopId,
            dashboardType: mapping.dashboardType,
            sourceField: dto.sourceField,
          },
        },
        select: { id: true },
      });

      if (exists) {
        throw new ConflictException('源字段已存在');
      }
    }

    const updateData: Prisma.BiFieldMappingUpdateInput = {};

    if (dto.sourceField !== undefined) {
      updateData.sourceField = dto.sourceField;
    }
    if (dto.targetField !== undefined) {
      updateData.targetField = dto.targetField;
    }
    if (dto.fieldType !== undefined) {
      updateData.fieldType = dto.fieldType;
    }
    if (dto.formatHint !== undefined) {
      updateData.formatHint = dto.formatHint;
    }
    if (dto.isRequired !== undefined) {
      updateData.isRequired = dto.isRequired;
    }
    if (dto.sortOrder !== undefined) {
      updateData.sortOrder = dto.sortOrder;
    }

    const updated = await this.prisma.biFieldMapping.update({
      where: { id },
      data: updateData,
    });

    return this.transformFieldMapping(updated);
  }

  async deleteFieldMapping(id: string) {
    const mapping = await this.prisma.biFieldMapping.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!mapping) {
      throw new NotFoundException('字段映射不存在');
    }

    await this.prisma.biFieldMapping.delete({ where: { id } });

    return { id, deleted: true };
  }

  async batchUpsertFieldMappings(
    shopId: string,
    dashboardType: string,
    mappings: Array<{
      sourceField: string;
      targetField: string;
      fieldType: string;
      formatHint?: string;
      isRequired?: boolean;
      sortOrder?: number;
    }>,
  ) {
    if (dashboardType === 'overview') {
      throw new BadRequestException('数据纵览为只读看板，不能配置字段映射');
    }
    const results = [];

    for (const mapping of mappings) {
      const existing = await this.prisma.biFieldMapping.findUnique({
        where: {
          shopId_dashboardType_sourceField: {
            shopId,
            dashboardType,
            sourceField: mapping.sourceField,
          },
        },
      });

      if (existing) {
        const updated = await this.prisma.biFieldMapping.update({
          where: { id: existing.id },
          data: {
            targetField: mapping.targetField,
            fieldType: mapping.fieldType,
            formatHint: mapping.formatHint ?? null,
            isRequired: mapping.isRequired ?? false,
            sortOrder: mapping.sortOrder ?? 0,
          },
        });
        results.push(this.transformFieldMapping(updated));
      } else {
        const created = await this.prisma.biFieldMapping.create({
          data: {
            shopId,
            dashboardType,
            sourceField: mapping.sourceField,
            targetField: mapping.targetField,
            fieldType: mapping.fieldType,
            formatHint: mapping.formatHint ?? null,
            isRequired: mapping.isRequired ?? false,
            sortOrder: mapping.sortOrder ?? 0,
          },
        });
        results.push(this.transformFieldMapping(created));
      }
    }

    return { items: results, total: results.length };
  }

  async listAnomalyRules(shopId: string, dashboardType: string) {
    const rules = await this.prisma.biAnomalyRule.findMany({
      where: {
        shopId,
        dashboardType,
      },
      orderBy: { sortOrder: 'asc' },
    });

    return rules.map((rule) => this.transformAnomalyRule(rule));
  }

  async createAnomalyRule(dto: AnomalyRuleDto) {
    if (dto.dashboardType === 'overview') {
      throw new BadRequestException('数据纵览为只读看板，不能配置异常规则');
    }
    const rule = await this.prisma.biAnomalyRule.create({
      data: {
        shopId: dto.shopId,
        dashboardType: dto.dashboardType,
        fieldKey: dto.fieldKey,
        ruleName: dto.ruleName,
        conditionType: dto.conditionType ?? 'change_percent',
        threshold: dto.threshold ?? 25,
        direction: dto.direction ?? 'both',
        minValue: dto.minValue ?? 0,
        isEnabled: dto.isEnabled ?? true,
        sortOrder: dto.sortOrder ?? 0,
      },
    });

    return this.transformAnomalyRule(rule);
  }

  async updateAnomalyRule(id: string, dto: Partial<AnomalyRuleDto>) {
    const rule = await this.prisma.biAnomalyRule.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!rule) {
      throw new NotFoundException('异常规则不存在');
    }

    const updateData: Prisma.BiAnomalyRuleUpdateInput = {};

    if (dto.fieldKey !== undefined) {
      updateData.fieldKey = dto.fieldKey;
    }
    if (dto.ruleName !== undefined) {
      updateData.ruleName = dto.ruleName;
    }
    if (dto.conditionType !== undefined) {
      updateData.conditionType = dto.conditionType;
    }
    if (dto.threshold !== undefined) {
      updateData.threshold = dto.threshold;
    }
    if (dto.direction !== undefined) {
      updateData.direction = dto.direction;
    }
    if (dto.minValue !== undefined) {
      updateData.minValue = dto.minValue;
    }
    if (dto.isEnabled !== undefined) {
      updateData.isEnabled = dto.isEnabled;
    }
    if (dto.sortOrder !== undefined) {
      updateData.sortOrder = dto.sortOrder;
    }

    const updated = await this.prisma.biAnomalyRule.update({
      where: { id },
      data: updateData,
    });

    return this.transformAnomalyRule(updated);
  }

  async deleteAnomalyRule(id: string) {
    const rule = await this.prisma.biAnomalyRule.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!rule) {
      throw new NotFoundException('异常规则不存在');
    }

    await this.prisma.biAnomalyRule.delete({ where: { id } });

    return { id, deleted: true };
  }

  private transformFieldMapping(mapping: {
    id: string;
    shopId: string;
    dashboardType: string;
    sourceField: string;
    targetField: string;
    fieldType: string;
    formatHint: string | null;
    isRequired: boolean;
    sortOrder: number;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: mapping.id,
      shopId: mapping.shopId,
      dashboardType: mapping.dashboardType,
      sourceField: mapping.sourceField,
      targetField: mapping.targetField,
      fieldType: mapping.fieldType,
      formatHint: mapping.formatHint,
      isRequired: mapping.isRequired,
      sortOrder: mapping.sortOrder,
      createdAt: mapping.createdAt,
      updatedAt: mapping.updatedAt,
    };
  }

  private transformAnomalyRule(rule: {
    id: string;
    shopId: string;
    dashboardType: string;
    fieldKey: string;
    ruleName: string;
    conditionType: string;
    threshold: number;
    direction: string;
    minValue: number;
    isEnabled: boolean;
    sortOrder: number;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: rule.id,
      shopId: rule.shopId,
      dashboardType: rule.dashboardType,
      fieldKey: rule.fieldKey,
      ruleName: rule.ruleName,
      conditionType: rule.conditionType,
      threshold: rule.threshold,
      direction: rule.direction,
      minValue: rule.minValue,
      isEnabled: rule.isEnabled,
      sortOrder: rule.sortOrder,
      createdAt: rule.createdAt,
      updatedAt: rule.updatedAt,
    };
  }
}
