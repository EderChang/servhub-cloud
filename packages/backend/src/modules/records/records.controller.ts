import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
  BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { Response } from 'express';
import { RecordsService } from './records.service';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { DynamicEntityPermission } from '../../common/decorators/permissions.decorator';
import {
  CreateRecordDto,
  UpdateRecordDto,
  QueryRecordsDto,
  BatchCreateRecordsDto,
  BatchDeleteRecordsDto,
  AssignRecordDto,
} from './dto';

@ApiTags('动态记录')
@ApiBearerAuth('access-token')
@Controller('records')
export class RecordsController {
  constructor(private readonly recordsService: RecordsService) {}
@Get(':entityName')
  @ApiOperation({ summary: '分页查询记录 (支持 filters/search/orderBy)' })
  @DynamicEntityPermission('read')
  findRecords(
    @Param('entityName') entityName: string,
    @Query() query: QueryRecordsDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.recordsService.findRecords(entityName, query, user);
  }

  @Post(':entityName')
  @ApiOperation({ summary: '创建记录 (校验字段定义)' })
  @DynamicEntityPermission('create')
  createRecord(
    @Param('entityName') entityName: string,
    @Body() dto: CreateRecordDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.recordsService.createRecord(entityName, dto, user);
  }
  @Post(':entityName/batch')
  @ApiOperation({ summary: '批量创建记录' })
  @DynamicEntityPermission('create')
  batchCreateRecords(
    @Param('entityName') entityName: string,
    @Body() dto: BatchCreateRecordsDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.recordsService.batchCreateRecords(entityName, dto, user);
  }

  @Delete(':entityName/batch')
  @ApiOperation({ summary: '批量删除记录 (传入 ids)' })
  @DynamicEntityPermission('delete')
  batchDeleteRecords(
    @Param('entityName') entityName: string,
    @Body() dto: BatchDeleteRecordsDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.recordsService.batchDeleteRecords(entityName, dto, user);
  }

  @Patch(':entityName/batch-update')
  @ApiOperation({ summary: '批量更新记录字段' })
  @ApiQuery({ name: 'entityName', required: true })
  @DynamicEntityPermission('update')
  async batchUpdateRecords(
    @Param('entityName') entityName: string,
    @Body() dto: { ids: string[]; fieldUpdates: Record<string, unknown> },
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.recordsService.batchUpdateRecords(entityName, dto.ids, dto.fieldUpdates, user);
  }

  @Get(':entityName/export')
  @ApiOperation({ summary: '导出实体记录 Excel（支持自定义字段）' })
  @ApiQuery({ name: 'ids', required: false, description: '指定记录ID列表（逗号分隔），不指定则全部导出' })
  @DynamicEntityPermission('export')
  async exportRecords(
    @Param('entityName') entityName: string,
    @Query() query: QueryRecordsDto,
    @Query('fields') fields: string | undefined,
    @Query('ids') ids: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
    @Res() res: Response,
  ) {
    const fieldList = fields ? fields.split(',').map((f) => f.trim()).filter(Boolean) : undefined;
    const idList = ids ? ids.split(',').filter(Boolean) : undefined;
    const result = await this.recordsService.exportRecords(entityName, query, user, fieldList, idList);
    res.setHeader('Content-Type', result.mimeType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${encodeURIComponent(result.filename)}"`,
    );
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    res.send(result.content);
  }

  @Post(':entityName/import/preview')
  @ApiOperation({ summary: '预览实体记录导入' })
  @DynamicEntityPermission('read')
  @UseInterceptors(FileInterceptor('file'))
  previewImport(
    @Param('entityName') entityName: string,
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    if (!file) throw new BadRequestException('请选择 Excel 文件');
    return this.recordsService.previewImport(entityName, file, user);
  }

  @Post(':entityName/import')
  @ApiOperation({ summary: '导入实体记录 Excel' })
  @DynamicEntityPermission('create')
  @UseInterceptors(FileInterceptor('file'))
  importRecords(
    @Param('entityName') entityName: string,
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    if (!file) throw new BadRequestException('请选择 Excel 文件');
    return this.recordsService.importRecords(entityName, file, user);
  }

  @Get(':entityName/assignment-options')
  @ApiOperation({ summary: '获取当前用户可分配的团队和人员' })
  @DynamicEntityPermission('assign')
  getAssignmentOptions(
    @Param('entityName') entityName: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.recordsService.getAssignmentOptions(entityName, user);
  }

@Get(':entityName/:id')
  @ApiOperation({ summary: '记录详情' })
  @DynamicEntityPermission('read')
  findRecord(
    @Param('entityName') entityName: string,
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.recordsService.findRecord(entityName, id, user);
  }

  @Patch(':entityName/:id')
  @ApiOperation({ summary: '更新记录 (校验字段)' })
  @DynamicEntityPermission('update')
  updateRecord(
    @Param('entityName') entityName: string,
    @Param('id') id: string,
    @Body() dto: UpdateRecordDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.recordsService.updateRecord(entityName, id, dto, user);
  }

  @Delete(':entityName/:id')
  @ApiOperation({ summary: '软删除记录' })
  @DynamicEntityPermission('delete')
  deleteRecord(
    @Param('entityName') entityName: string,
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.recordsService.deleteRecord(entityName, id, user);
  }
@Patch(':entityName/:id/assign')
  @ApiOperation({ summary: '分配记录给用户' })
  @DynamicEntityPermission('assign')
  assignRecord(
    @Param('entityName') entityName: string,
    @Param('id') id: string,
    @Body() dto: AssignRecordDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.recordsService.assignRecord(entityName, id, dto, user);
  }

  @Post(':entityName/:id/claim')
  @ApiOperation({ summary: '认领池内记录（指派团队后的成员自行认领）' })
  @DynamicEntityPermission('update')
  claimRecord(
    @Param('entityName') entityName: string,
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.recordsService.claimRecord(entityName, id, user);
  }

  @Post(':entityName/:id/transfer')
  @ApiOperation({ summary: '转派记录（当前处理人或具备分配权限的用户）' })
  @DynamicEntityPermission('update')
  transferRecord(
    @Param('entityName') entityName: string,
    @Param('id') id: string,
    @Body() dto: AssignRecordDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.recordsService.transferRecord(entityName, id, dto, user);
  }

  @Post(':entityName/:id/route')
  @ApiOperation({ summary: '手动重新执行工单路由' })
  @DynamicEntityPermission('assign')
  rerouteRecord(
    @Param('entityName') entityName: string,
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.recordsService.rerouteRecord(entityName, id, user);
  }

  @Get(':entityName/:id/activities')
  @ApiOperation({ summary: '获取记录活动历史' })
  @DynamicEntityPermission('read')
  getRecordActivities(
    @Param('entityName') entityName: string,
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.recordsService.getRecordActivities(entityName, id, user);
  }

  @Post(':entityName/:id/duplicate')
  @ApiOperation({ summary: '复制记录' })
  @DynamicEntityPermission('create')
  duplicateRecord(
    @Param('entityName') entityName: string,
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.recordsService.duplicateRecord(entityName, id, user);
  }

  @Post(':entityName/:id/remind')
  @ApiOperation({ summary: '催办记录（工单）' })
  @DynamicEntityPermission('read')
  async remindRecord(
    @Param('entityName') entityName: string,
    @Param('id') id: string,
    @Body() dto: { reason?: string },
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.recordsService.remindRecord(entityName, id, dto.reason, user);
  }

  @Get(':entityName/:id/synced-records')
  @ApiOperation({ summary: '查询当前记录已同步创建的记录列表' })
  @DynamicEntityPermission('read')
  getSyncedRecords(
    @Param('entityName') entityName: string,
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.recordsService.getSyncedRecords(entityName, id, user);
  }
}
