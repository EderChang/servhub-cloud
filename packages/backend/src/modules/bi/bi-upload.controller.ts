import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Query,
  Body,
  UploadedFiles,
  UseInterceptors,
  BadRequestException,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiConsumes, ApiBody } from '@nestjs/swagger';
import { BiUploadService } from './bi-upload.service';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { UpdateDataRecordDto } from './dto';

@ApiTags('BI 数据上传')
@ApiBearerAuth('access-token')
@Controller('bi/upload')
export class BiUploadController {
  constructor(private readonly biUploadService: BiUploadService) {}

  @Post('preview')
  @ApiOperation({ summary: '预览 Excel 解析结果（前20行+字段列表）' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        files: {
          type: 'array',
          items: { type: 'string', format: 'binary' },
        },
        shopId: { type: 'string' },
        dashboardType: { type: 'string', enum: ['operation', 'service'] },
      },
      required: ['files', 'shopId', 'dashboardType'],
    },
  })
  @RequirePermissions({ entity: 'BiDataset', action: 'create' })
  @UseInterceptors(FilesInterceptor('files', 10))
  previewExcel(
    @UploadedFiles() files: Express.Multer.File[],
    @Body() body: { shopId?: string; dashboardType?: string; projectId?: string },
  ) {
    if (!files || files.length === 0) {
      throw new BadRequestException('请上传 Excel 文件');
    }
    if (!body.shopId && !body.projectId) {
      throw new BadRequestException('缺少 shopId 或 projectId 参数');
    }
    if (!body.dashboardType) {
      throw new BadRequestException('缺少 dashboardType 参数');
    }
    const decodedFiles = files.map((f) => ({
      ...f,
      originalname: Buffer.from(f.originalname, 'latin1').toString('utf8'),
    }));
    return this.biUploadService.previewExcel(
      decodedFiles,
      body.shopId ? String(body.shopId) : '',
      body.dashboardType as any,
      body.projectId ? String(body.projectId) : undefined,
    );
  }

  @Post('confirm')
  @ApiOperation({ summary: '确认上传 Excel 并持久化数据' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        files: {
          type: 'array',
          items: { type: 'string', format: 'binary' },
        },
        shopId: { type: 'string' },
        dashboardType: { type: 'string', enum: ['operation', 'service'] },
        datasetName: { type: 'string' },
        fieldMappings: { type: 'string', description: 'JSON 字符串格式的字段映射配置' },
      },
      required: ['files', 'shopId', 'dashboardType', 'datasetName'],
    },
  })
  @RequirePermissions({ entity: 'BiDataset', action: 'create' })
  @UseInterceptors(FilesInterceptor('files', 10))
  confirmUpload(
    @UploadedFiles() files: Express.Multer.File[],
    @Body() body: { shopId?: string; dashboardType?: string; datasetName?: string; fieldMappings?: string; projectId?: string },
    @CurrentUser() user: AuthenticatedUser,
  ) {
    if (!files || files.length === 0) {
      throw new BadRequestException('请上传 Excel 文件');
    }
    if (!body.shopId && !body.projectId) {
      throw new BadRequestException('缺少 shopId 或 projectId 参数');
    }
    if (!body.dashboardType) {
      throw new BadRequestException('缺少 dashboardType 参数');
    }
    if (!body.datasetName) {
      throw new BadRequestException('缺少 datasetName 参数');
    }
    // 修复中文文件名乱码
    const decodedFiles = files.map((f) => ({
      ...f,
      originalname: Buffer.from(f.originalname, 'latin1').toString('utf8'),
    }));
    // fieldMappings 可能是 JSON 字符串，尝试解析
    let parsedMappings: any;
    if (body.fieldMappings) {
      try {
        parsedMappings = typeof body.fieldMappings === 'string'
          ? JSON.parse(body.fieldMappings)
          : body.fieldMappings;
      } catch {
        parsedMappings = undefined;
      }
    }
    return this.biUploadService.confirmUpload(
      decodedFiles,
      body.shopId ? String(body.shopId) : '',
      body.dashboardType as any,
      body.datasetName,
      parsedMappings,
      user,
      body.projectId ? String(body.projectId) : undefined,
    );
  }

  @Get('datasets')
  @ApiOperation({ summary: '数据集列表' })
  @RequirePermissions({ entity: 'BiDataset', action: 'read' })
  listDatasets(
    @Query('shopId') shopId: string,
    @Query('dashboardType') dashboardType: string,
    @Query() query: PaginationDto,
  ) {
    if (!shopId) {
      throw new BadRequestException('缺少 shopId 参数');
    }
    if (!dashboardType) {
      throw new BadRequestException('缺少 dashboardType 参数');
    }
    return this.biUploadService.listDatasets(shopId, dashboardType, query);
  }

  @Get('datasets/:id')
  @ApiOperation({ summary: '数据集详情' })
  @RequirePermissions({ entity: 'BiDataset', action: 'read' })
  getDataset(@Param('id') id: string) {
    return this.biUploadService.getDataset(id);
  }

  @Delete('datasets/:id')
  @ApiOperation({ summary: '删除数据集（连带删除所有数据记录）' })
  @RequirePermissions({ entity: 'BiDataset', action: 'delete' })
  deleteDataset(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.biUploadService.deleteDataset(id, user);
  }

  @Get('datasets/:id/records')
  @ApiOperation({ summary: '数据记录列表' })
  @RequirePermissions({ entity: 'BiDataRecord', action: 'read' })
  getDataRecords(
    @Param('id') id: string,
    @Query() query: PaginationDto,
  ) {
    return this.biUploadService.getDataRecords(id, query);
  }

  @Patch('records/:id')
  @ApiOperation({ summary: '编辑数据记录' })
  @RequirePermissions({ entity: 'BiDataRecord', action: 'update' })
  updateDataRecord(
    @Param('id') id: string,
    @Body() dto: UpdateDataRecordDto,
  ) {
    return this.biUploadService.updateDataRecord(id, dto as any);
  }

  @Delete('records/:id')
  @ApiOperation({ summary: '删除数据记录' })
  @RequirePermissions({ entity: 'BiDataRecord', action: 'delete' })
  deleteDataRecord(@Param('id') id: string) {
    return this.biUploadService.deleteDataRecord(id);
  }
}
