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

// 工作流条件 (触发条件 / 执行条件共用)
export interface WorkflowCondition {
  // 字段名 (来自 record.data)
  field: string;
  // 操作符 (equals / notEqual / contains / greaterThan / lessThan / in / between 等)
  operator: string;
  // 比较值
  value: unknown;
  // 与上一条件的逻辑关系 (默认 AND)
  logic?: 'AND' | 'OR';
}
