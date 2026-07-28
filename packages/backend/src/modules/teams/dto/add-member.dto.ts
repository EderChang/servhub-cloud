import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export type TeamMemberRole = 'member' | 'leader';

export class AddMemberDto {
  @ApiProperty({ description: '用户 ID', example: 'user_id_1' })
  @IsString()
  @MinLength(1, { message: '用户 ID 不能为空' })
  @MaxLength(100)
  userId!: string;

  @ApiPropertyOptional({
    description: '成员角色',
    enum: ['member', 'leader'],
    default: 'member',
  })
  @IsOptional()
  @IsEnum(['member', 'leader'], { message: '成员角色值无效' })
  role?: TeamMemberRole;
}

export class UpdateMemberRoleDto {
  @ApiProperty({
    description: '成员角色',
    enum: ['member', 'leader'],
    example: 'leader',
  })
  @IsEnum(['member', 'leader'], { message: '成员角色值无效' })
  role!: TeamMemberRole;
}

// 批量添加成员 (可选, 方便批量初始化)
export class AddMembersDto {
  @ApiProperty({
    description: '成员列表',
    type: 'array',
    example: [
      { userId: 'user_id_1', role: 'leader' },
      { userId: 'user_id_2', role: 'member' },
    ],
  })
  members!: Array<{
    userId: string;
    role?: TeamMemberRole;
  }>;
}
