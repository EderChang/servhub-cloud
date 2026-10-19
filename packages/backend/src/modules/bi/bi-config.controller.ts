import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { BiConfigService } from './bi-config.service';

@ApiTags('BI 配置管理')
@ApiBearerAuth('access-token')
@Controller('bi/config')
export class BiConfigController {
  constructor(private readonly biConfigService: BiConfigService) {}

  @Get('field-mappings')
  @ApiOperation({ summary: '字段映射列表' })
  @RequirePermissions({ entity: 'BiConfig', action: 'read' })
  listFieldMappings(
    @Query('shopId') shopId: string,
    @Query('dashboardType') dashboardType: string,
    @Query('datasetId') datasetId?: string,
  ) {
    return this.biConfigService.listFieldMappings(shopId, dashboardType, datasetId);
  }

  @Get('field-mappings/by-dataset')
  @ApiOperation({ summary: '获取指定数据集实际包含的字段（从真实数据推断）' })
  @RequirePermissions({ entity: 'BiConfig', action: 'read' })
  listDatasetFields(
    @Query('shopId') shopId: string,
    @Query('dashboardType') dashboardType: string,
    @Query('datasetId') datasetId: string,
  ) {
    return this.biConfigService.listDatasetFields(shopId, dashboardType, datasetId);
  }

  @Post('field-mappings')
  @ApiOperation({ summary: '创建字段映射' })
  @RequirePermissions({ entity: 'BiConfig', action: 'create' })
  createFieldMapping(@Body() dto: {
    shopId: string;
    dashboardType: string;
    sourceField: string;
    targetField: string;
    fieldType: string;
    formatHint?: string;
    isRequired?: boolean;
    sortOrder?: number;
  }) {
    return this.biConfigService.createFieldMapping(dto);
  }

  @Patch('field-mappings/:id')
  @ApiOperation({ summary: '更新字段映射' })
  @RequirePermissions({ entity: 'BiConfig', action: 'update' })
  updateFieldMapping(
    @Param('id') id: string,
    @Body() dto: {
      sourceField?: string;
      targetField?: string;
      fieldType?: string;
      formatHint?: string;
      isRequired?: boolean;
      sortOrder?: number;
    },
  ) {
    return this.biConfigService.updateFieldMapping(id, dto);
  }

  @Delete('field-mappings/:id')
  @ApiOperation({ summary: '删除字段映射' })
  @RequirePermissions({ entity: 'BiConfig', action: 'delete' })
  deleteFieldMapping(@Param('id') id: string) {
    return this.biConfigService.deleteFieldMapping(id);
  }

  @Post('field-mappings/batch')
  @ApiOperation({ summary: '批量更新字段映射' })
  @RequirePermissions({ entity: 'BiConfig', action: 'update' })
  batchUpsertFieldMappings(
    @Body() dto: {
      shopId: string;
      dashboardType: string;
      mappings: Array<{
        sourceField: string;
        targetField: string;
        fieldType: string;
        formatHint?: string;
        isRequired?: boolean;
        sortOrder?: number;
      }>;
    },
  ) {
    return this.biConfigService.batchUpsertFieldMappings(
      dto.shopId,
      dto.dashboardType,
      dto.mappings,
    );
  }

  @Get('dimension-mappings')
  @ApiOperation({ summary: '维度字段映射（店铺名称 / 客服名称 / 客服工号）' })
  @RequirePermissions({ entity: 'BiConfig', action: 'read' })
  listDimensionMappings(
    @Query('dashboardType') dashboardType: string,
    @Query('projectId') projectId?: string,
  ) {
    return this.biConfigService.listDimensionMappings(dashboardType, projectId);
  }

  @Put('dimension-mappings')
  @ApiOperation({ summary: '保存维度字段映射' })
  @RequirePermissions({ entity: 'BiConfig', action: 'update' })
  saveDimensionMappings(@Body() dto: {
    dashboardType: string;
    projectId?: string;
    mapping?: Record<string, string | null>;
  }) {
    return this.biConfigService.saveDimensionMappings(dto);
  }

  @Get('anomaly-rules')
  @ApiOperation({ summary: '异常规则列表' })
  @RequirePermissions({ entity: 'BiConfig', action: 'read' })
  listAnomalyRules(
    @Query('shopId') shopId: string,
    @Query('dashboardType') dashboardType: string,
  ) {
    return this.biConfigService.listAnomalyRules(shopId, dashboardType);
  }

  @Post('anomaly-rules')
  @ApiOperation({ summary: '创建异常规则' })
  @RequirePermissions({ entity: 'BiConfig', action: 'create' })
  createAnomalyRule(@Body() dto: {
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
  }) {
    return this.biConfigService.createAnomalyRule(dto);
  }

  @Patch('anomaly-rules/:id')
  @ApiOperation({ summary: '更新异常规则' })
  @RequirePermissions({ entity: 'BiConfig', action: 'update' })
  updateAnomalyRule(
    @Param('id') id: string,
    @Body() dto: {
      fieldKey?: string;
      ruleName?: string;
      conditionType?: string;
      threshold?: number;
      direction?: string;
      minValue?: number;
      isEnabled?: boolean;
      sortOrder?: number;
    },
  ) {
    return this.biConfigService.updateAnomalyRule(id, dto);
  }

  @Delete('anomaly-rules/:id')
  @ApiOperation({ summary: '删除异常规则' })
  @RequirePermissions({ entity: 'BiConfig', action: 'delete' })
  deleteAnomalyRule(@Param('id') id: string) {
    return this.biConfigService.deleteAnomalyRule(id);
  }
}
