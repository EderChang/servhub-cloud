import { ApiProperty } from '@nestjs/swagger';
import { IsString, MinLength, MaxLength } from 'class-validator';

export class ChangePasswordDto {
  @ApiProperty({ description: '当前密码' })
  @IsString()
  @MinLength(1)
  currentPassword!: string;

  @ApiProperty({ description: '新密码 (至少8位)' })
  @IsString()
  @MinLength(8, { message: '新密码至少8位' })
  @MaxLength(128)
  newPassword!: string;
}
