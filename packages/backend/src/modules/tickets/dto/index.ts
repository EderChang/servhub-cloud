import { IsArray, IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class ExtractTextDto {
  @ApiProperty({
    description: '待识别的原始文本（聊天记录、邮件、系统页面复制的大段文本）',
    example:
      '客户：张三\n手机号：13800138000\n邮箱：zhangsan@example.com\n合同编号：HT-2026-001\n金额：¥12,800.00\n截止日期：2026-12-31\n问题：……',
  })
  @IsString()
  @MaxLength(100000)
  text!: string;
}

export class OcrResultDto {
  @ApiPropertyOptional({ description: '识别到的姓名 / 联系人' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ description: '识别到的手机号 / 电话' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  phone?: string;

  @ApiPropertyOptional({ description: '识别到的邮箱地址' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  email?: string;

  @ApiPropertyOptional({ description: '识别到的公司 / 单位名称' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  company?: string;

  @ApiPropertyOptional({ description: '识别到的地址' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  address?: string;

  @ApiPropertyOptional({ description: '识别到的身份证号' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  idCard?: string;

  @ApiPropertyOptional({ description: '识别到的日期（YYYY-MM-DD）' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  date?: string;

  @ApiPropertyOptional({ description: '识别到的金额（纯数字）' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  amount?: string;

  @ApiPropertyOptional({ description: '识别到的业务编号 / 单号（合同编号、项目编号、工单编号等）' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  number?: string;

  @ApiPropertyOptional({ description: '识别到的网址链接' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  url?: string;

  @ApiPropertyOptional({ description: '识别到的名称 / 事项（项目、服务、商品、物料等）' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  productName?: string;

  @ApiPropertyOptional({ description: '识别到的订单号（业务单据）' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  orderNumber?: string;

  @ApiPropertyOptional({ description: '识别到的运单号（业务单据）' })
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

  @ApiPropertyOptional({ description: '识别到的 SKU / 商品编号 / 款号 / 条码（业务单据）' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  sku?: string;

  @ApiPropertyOptional({ description: '识别到的来源平台（jd/douyin/pdd/tb/tmall/wechat/meituan/eleme/kuaishou/other）' })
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
    description: '候选识别结果（旧版接口兼容，按字段返回候选数组）',
    type: 'object',
    additionalProperties: { type: 'array', items: { type: 'string' } },
  })
  @IsOptional()
  candidates?: Record<string, string[]>;

  @ApiPropertyOptional({ description: '通用 OCR 完整识别文本（不限于任何特定字段）' })
  @IsOptional()
  @IsString()
  text?: string;

  @ApiPropertyOptional({ description: '按当前启用的 OCR 规则提取出的字段列表（预置或自定义正则）' })
  @IsOptional()
  fields?: Array<{
    ruleId: string;
    name: string;
    mode: string;
    preset?: string;
    fieldKey?: string;
    value: string;
    candidates: string[];
  }>;
}
