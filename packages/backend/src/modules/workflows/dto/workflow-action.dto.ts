import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, IsObject, IsInt, IsOptional, Min } from 'class-validator';

// 工作流动作 DTO
export class WorkflowActionDto {
  @ApiProperty({
    description: '动作类型',
    enum: [
      'updateField',
      'assignTo',
      'assignToTeam',
      'sendEmail',
      'createRecord',
      'createTask',
      'webhook',
      'apiCall',
      'changeStatus',
      'addComment',
      'notify',
    ],
  })
  @IsString()
  type!: string;

  @ApiProperty({ description: '动作配置 (JSON)' })
  @IsObject()
  config!: Record<string, unknown>;

  @ApiPropertyOptional({ description: '执行顺序', default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  order?: number = 0;
}
export interface WorkflowCondition {
  field: string;
  operator: string;
  // 比较值
  value: unknown;
  logic?: 'AND' | 'OR';
}
