import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  IsBoolean,
  IsInt,
  IsArray,
  IsIn,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { WorkflowActionDto } from './workflow-action.dto';

// 工作流触发类型
export const WORKFLOW_TRIGGER_TYPES = [
  'recordCreated',
  'recordUpdated',
  'recordDeleted',
  'fieldChanged',
  'statusChanged',
  'scheduled',
  'manual',
] as const;

export type WorkflowTriggerType = (typeof WORKFLOW_TRIGGER_TYPES)[number];

export class CreateWorkflowDto {
  @ApiProperty({ description: '工作流名称' })
  @IsString()
  name!: string;

  @ApiPropertyOptional({ description: '描述' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({ description: '实体 ID' })
  @IsString()
  entityId!: string;

  @ApiProperty({ description: '触发类型', enum: WORKFLOW_TRIGGER_TYPES })
  @IsIn(WORKFLOW_TRIGGER_TYPES as unknown as string[])
  triggerType!: string;

  @ApiPropertyOptional({
    description: '触发条件 (WorkflowCondition 数组)',
    type: 'array',
  })
  @IsOptional()
  @IsArray()
  triggerConditions?: unknown[];

  @ApiPropertyOptional({
    description: '执行条件 (WorkflowCondition 数组)',
    type: 'array',
  })
  @IsOptional()
  @IsArray()
  conditions?: unknown[];

  @ApiPropertyOptional({ description: '是否启用', default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean = true;

  @ApiPropertyOptional({ description: '执行顺序 (越小越先执行)', default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  executionOrder?: number = 0;

  @ApiPropertyOptional({ description: '动作列表', type: [WorkflowActionDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => WorkflowActionDto)
  actions?: WorkflowActionDto[];
}
