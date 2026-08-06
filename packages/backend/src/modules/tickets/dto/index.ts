import { IsArray, IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class ExtractTextDto {
  @ApiProperty({
    description: '待识别的原始文本（从聊天记录/系统界面复制的大段文本）',
    example:
      '客户：张三\n订单号：JD2025080123456789\n运单号：SF1234567890123\n快递公司：顺丰速运\n问题：……',
  })
  @IsString()
  @MaxLength(100000)
  text!: string;
}

export class OcrResultDto {
  @ApiPropertyOptional({ description: '识别到的订单号' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  orderNumber?: string;

  @ApiPropertyOptional({ description: '识别到的运单号' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  trackingNumber?: string;

  @ApiPropertyOptional({
    description: '识别到的快递公司（枚举 value，如 sf/yt/zt/yd/st/ems/jd/db/jt/other）',
  })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  expressCompany?: string;

  @ApiPropertyOptional({ description: '识别到的商品 SKU / 款号 / 货号 / 商品条码' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  sku?: string;

  @ApiPropertyOptional({ description: '识别到的订单来源平台（jd/douyin/pdd/tb/tmall/wechat/meituan/eleme/kuaishou/other）' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  platform?: string;
  @ApiPropertyOptional({ description: '原始识别文本（供前端二次确认）' })
  @IsOptional()
  @IsString()
  rawText?: string;

  @ApiPropertyOptional({ description: '是否需要人工复核后再应用' })
  @IsOptional()
  @IsBoolean()
  needsReview?: boolean;

  @ApiPropertyOptional({ description: '识别风险提示', type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  warnings?: string[];

  @ApiPropertyOptional({
    description: '候选识别结果（多个可能的运单/订单号，前端可让用户选择）',
    type: 'object',
    additionalProperties: { type: 'array', items: { type: 'string' } },
  })
  @IsOptional()
  candidates?: Record<string, string[]>;
}
