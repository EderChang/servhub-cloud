import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { WorkflowsService } from './workflows.service';
import { CreateWorkflowDto, UpdateWorkflowDto } from './dto';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';

@ApiTags('工作流')
@ApiBearerAuth('access-token')
@Controller('workflows')
export class WorkflowsController {
  constructor(private readonly workflowsService: WorkflowsService) {}

  @Get()
  @ApiOperation({ summary: '工作流列表 (可按 entityId 过滤, 分页)' })
  @ApiQuery({ name: 'entityId', required: false, description: '按实体 ID 过滤' })
  @RequirePermissions({ entity: 'Workflow', action: 'read' })
  async findAll(@Query('entityId') entityId: string | undefined, @Query() query: PaginationDto) {
    return this.workflowsService.findAll(entityId, query);
  }

  @Get(':id/logs')
  @ApiOperation({ summary: '工作流执行日志 (分页)' })
  @RequirePermissions({ entity: 'Workflow', action: 'read' })
  async getLogs(
    @Param('id') id: string,
    @Query() pagination: PaginationDto,
  ) {
    return this.workflowsService.getLogs(
      id,
      pagination.page ?? 1,
      pagination.pageSize ?? 20,
    );
  }

  @Get(':id')
  @ApiOperation({ summary: '工作流详情 (含 actions)' })
  @RequirePermissions({ entity: 'Workflow', action: 'read' })
  async findOne(@Param('id') id: string) {
    return this.workflowsService.findOne(id);
  }

  @Post()
  @ApiOperation({ summary: '创建工作流' })
  @RequirePermissions({ entity: 'Workflow', action: 'create' })
  async create(@Body() dto: CreateWorkflowDto) {
    return this.workflowsService.create(dto);
  }

  @Post(':id/execute/:recordId')
  @ApiOperation({ summary: '手动执行工作流' })
  @RequirePermissions({ entity: 'Workflow', action: 'update' })
  async execute(
    @Param('id') id: string,
    @Param('recordId') recordId: string,
  ) {
    return this.workflowsService.manualExecute(id, recordId);
  }

  @Patch(':id/toggle')
  @ApiOperation({ summary: '启用 / 禁用工作流' })
  @RequirePermissions({ entity: 'Workflow', action: 'update' })
  async toggle(@Param('id') id: string) {
    return this.workflowsService.toggle(id);
  }

  @Patch(':id')
  @ApiOperation({ summary: '更新工作流' })
  @RequirePermissions({ entity: 'Workflow', action: 'update' })
  async update(@Param('id') id: string, @Body() dto: UpdateWorkflowDto) {
    return this.workflowsService.update(id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: '删除工作流 (isSystem 不可删)' })
  @RequirePermissions({ entity: 'Workflow', action: 'delete' })
  async remove(@Param('id') id: string) {
    return this.workflowsService.remove(id);
  }
}
