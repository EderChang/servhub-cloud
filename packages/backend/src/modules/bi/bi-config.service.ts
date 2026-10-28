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

  async listFieldMappings(shopId: string, dashboardType: string, datasetId?: string) {
    const mappings = await this.prisma.biFieldMapping.findMany({
      where: {
        shopId,
        dashboardType,
      },
      orderBy: { sortOrder: 'asc' },
    });

    const transformed = mappings.map((mapping) => this.transformFieldMapping(mapping));

    // 收集实际数据集中存在的字段
    let actualFields = new Set<string>();

    if (datasetId) {
      // 指定了数据集：只扫描该数据集
      const records = await this.prisma.biDataRecord.findMany({
        where: { datasetId },
        take: 100,
        select: { data: true },
      });
      for (const r of records) {
        try {
          const data = JSON.parse(r.data || '{}');
          for (const key of Object.keys(data)) {
            actualFields.add(key);
          }
        } catch {
          // ignore parse errors
        }
      }
    } else {
      const datasets = await this.prisma.biDataset.findMany({
        where: { shopId, dashboardType, status: 'completed' },
        select: { id: true },
      });

      for (const ds of datasets) {
        const records = await this.prisma.biDataRecord.findMany({
          where: { datasetId: ds.id },
          take: 50,
          select: { data: true },
        });
        for (const r of records) {
          try {
            const data = JSON.parse(r.data || '{}');
            for (const key of Object.keys(data)) {
              actualFields.add(key);
            }
          } catch {
            // ignore parse errors
          }
        }
      }
    }

    // 只返回在实际数据中存在的字段映射
    if (actualFields.size > 0) {
      return transformed.filter(
        (fm) => actualFields.has(fm.sourceField) || actualFields.has(fm.targetField),
      );
    }

    return transformed;
  }

  async listDatasetFields(shopId: string, dashboardType: string, datasetId: string) {
    // 先获取该看板的标准字段映射
    const standardMappings = await this.prisma.biFieldMapping.findMany({
      where: { shopId, dashboardType },
    });
    const typeByField = new Map<string, string>();
    for (const m of standardMappings) {
      typeByField.set(m.sourceField.toLowerCase(), m.fieldType);
      typeByField.set(m.targetField.toLowerCase(), m.fieldType);
    }

    // 扫描数据集中的真实记录，收集实际字段
    const records = await this.prisma.biDataRecord.findMany({
      where: { datasetId },
      take: 500,
      select: { data: true },
    });

    const fieldSampleValues = new Map<string, any[]>();
    for (const r of records) {
      try {
        const data = JSON.parse(r.data || '{}');
        for (const [key, value] of Object.entries(data)) {
          if (!fieldSampleValues.has(key)) fieldSampleValues.set(key, []);
          if (value != null && value !== '') {
            const arr = fieldSampleValues.get(key)!;
            if (arr.length < 20) arr.push(value);
          }
        }
      } catch {
        // ignore
      }
    }

    // 推断字段类型
    function inferType(samples: any[]): string {
      if (samples.length === 0) return 'string';
      let numericCount = 0;
      let dateCount = 0;
      for (const v of samples) {
        const num = Number(v);
        if (typeof v === 'number' || (typeof v === 'string' && v !== '' && Number.isFinite(num))) {
          numericCount++;
        }
        if (typeof v === 'string' && /\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(v)) {
          dateCount++;
        }
      }
      if (dateCount > samples.length * 0.6) return 'date';
      if (numericCount > samples.length * 0.8) return 'number';
      return 'string';
    }

    const result = [];
    for (const [field, samples] of fieldSampleValues.entries()) {
      const lower = field.toLowerCase();
      const fieldType = typeByField.get(lower) || inferType(samples);
      result.push({
        sourceField: field,
        targetField: field,
        fieldType,
        sampleCount: samples.length,
      });
    }

    return { items: result, total: result.length };
  }

  /** 维度字段映射：店铺名称 / 客服名称 / 客服工号 各自对应表格里的哪一列 */
  async listDimensionMappings(dashboardType: string, projectId?: string) {
    if (!dashboardType) {
      throw new BadRequestException('缺少 dashboardType 参数');
    }
    const [rows, fields] = await Promise.all([
      this.prisma.biDimensionMapping.findMany({
        where: { dashboardType, projectId: projectId ?? '' },
      }),
      this.listDimensionFieldOptions(dashboardType, projectId),
    ]);
    const mapping: Record<string, string> = {};
    for (const row of rows) mapping[row.dimension] = row.sourceField;
    return { dashboardType, projectId: projectId ?? '', mapping, fields };
  }

  async saveDimensionMappings(dto: {
    dashboardType: string;
    projectId?: string;
    mapping?: Record<string, string | null | undefined>;
  }) {
    if (!dto.dashboardType) {
      throw new BadRequestException('缺少 dashboardType 参数');
    }
    const projectId = dto.projectId ?? '';
    const allowed = ['shopName', 'agentName', 'agentId'];
    for (const [dimension, sourceField] of Object.entries(dto.mapping ?? {})) {
      if (!allowed.includes(dimension)) continue;
      if (sourceField) {
        await this.prisma.biDimensionMapping.upsert({
          where: {
            dashboardType_projectId_dimension: {
              dashboardType: dto.dashboardType,
              projectId,
              dimension,
            },
          },
          create: {
            dashboardType: dto.dashboardType,
            projectId,
            dimension,
            sourceField: String(sourceField),
          },
          update: { sourceField: String(sourceField) },
        });
      } else {
        await this.prisma.biDimensionMapping.deleteMany({
          where: { dashboardType: dto.dashboardType, projectId, dimension },
        });
      }
    }
    return this.listDimensionMappings(dto.dashboardType, dto.projectId);
  }

  /** 维度映射可选字段：数据集记录列名 ∪ 在线数据源同步字段 ∪ 字段映射（数据源未必是上传表格） */
  async listDimensionFieldOptions(dashboardType: string, projectId?: string): Promise<string[]> {
    const counter = new Map<string, number>();
    const addField = (field?: string | null) => {
      const key = field?.trim();
      if (key) counter.set(key, (counter.get(key) ?? 0) + 1);
    };

    // 1) 已入库数据集的记录列名；历史同步数据可能未带项目归属，按看板一并纳入
    const datasets = await this.prisma.biDataset.findMany({
      where: {
        ...(projectId ? { OR: [{ projectId }, { projectId: null }] } : {}),
        dashboardType,
        status: 'completed',
      },
      select: { id: true, shopId: true },
      orderBy: { updatedAt: 'desc' },
      take: 20,
    });
    for (const dataset of datasets) {
      const records = await this.prisma.biDataRecord.findMany({
        where: { datasetId: dataset.id },
        take: 50,
        select: { data: true },
      });
      for (const record of records) {
        const data = fromJsonString<Record<string, unknown>>(record.data, {});
        for (const key of Object.keys(data)) addField(key);
      }
    }

    // 2) 在线数据源（飞书多维表格 / HTTP API）配置的同步字段，数据集为空时也能选
    const shopIds = [...new Set(datasets.map((item) => item.shopId))];
    const apiSources = await this.prisma.biApiSource.findMany({
      where: {
        dashboardType,
        ...(shopIds.length
          ? { shopId: { in: shopIds } }
          : projectId
            ? { shop: { projectId } }
            : {}),
      },
      select: { syncField: true },
    });
    for (const source of apiSources) {
      const mappings = fromJsonString<Array<{ sourceField?: string; targetField?: string }>>(source.syncField, []);
      for (const mapping of mappings) {
        addField(mapping?.sourceField);
        addField(mapping?.targetField);
      }
    }

    // 3) 字段映射里手工配置过的源字段
    const fieldMappings = await this.prisma.biFieldMapping.findMany({
      where: {
        dashboardType,
        ...(shopIds.length
          ? { shopId: { in: shopIds } }
          : projectId
            ? { shop: { projectId } }
            : {}),
      },
      select: { sourceField: true, targetField: true },
      take: 200,
    });
    for (const mapping of fieldMappings) {
      addField(mapping.sourceField);
      addField(mapping.targetField);
    }

    return [...counter.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([field]) => field);
  }

  async createFieldMapping(dto: FieldMappingDto) {
    if (dto.dashboardType === 'overview') {
      throw new BadRequestException('保留看板标识 overview 不可配置字段映射');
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
      throw new BadRequestException('保留看板标识 overview 不可配置字段映射');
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
      throw new BadRequestException('保留看板标识 overview 不可配置异常规则');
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
