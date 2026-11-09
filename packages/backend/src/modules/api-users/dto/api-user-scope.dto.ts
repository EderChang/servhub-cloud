import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsArray, IsIn, ArrayMinSize } from 'class-validator';

// API 用户权限范围 DTO
export class ApiUserScopeDto {
  @ApiProperty({
    description: '实体名, "*" 表示全部（含后续新增的实体）',
    example: 'Ticket',
  })
  @IsString()
  entity!: string;

  @ApiProperty({
    description: '允许的操作 (如 read / create / update / delete)，"*" 表示全部操作。全平台接入时为 { entity: "*", actions: ["*"], scope: "all" }',
    type: [String],
    example: ['read', 'create'],
  })
  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  actions!: string[];

  @ApiProperty({ description: '数据范围', enum: ['self', 'team', 'all'] })
  @IsIn(['self', 'team', 'all'])
  scope!: string;
}
