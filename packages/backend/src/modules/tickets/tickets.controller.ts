import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  Put,
  Delete,
  UploadedFile,
  UseInterceptors,
  BadRequestException,
} from '@nestjs/common';
import {
  ApiTags,
  ApiBearerAuth,
  ApiOperation,
  ApiConsumes,
  ApiBody,
  ApiProduces,
  ApiQuery,
} from '@nestjs/swagger';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { TicketsService } from './tickets.service';
import { ExtractTextDto, OcrResultDto } from './dto';

const MEMORY_STORAGE = memoryStorage();

const MAX_IMAGE_SIZE = Math.min(
  20 * 1024 * 1024,
  Math.max(1024 * 1024, Number.parseInt(process.env.OCR_MAX_IMAGE_SIZE_BYTES || '10485760', 10) || 10 * 1024 * 1024),
);

const IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/bmp',
  'image/gif',
]);

@ApiTags('工单辅助识别')
@ApiBearerAuth('access-token')
@Controller('tickets')
export class TicketsController {
  constructor(private readonly ticketsService: TicketsService) {}

  @Get('ocr-rules')
  @RequirePermissions({ entity: 'Ticket', action: 'read' })
  @ApiOperation({ summary: '读取通用 OCR 识别规则配置' })
  getOcrRules() {
    return this.ticketsService.getOcrRules();
  }

  @Put('ocr-rules')
  @RequirePermissions({ entity: 'Setting', action: 'update' })
  @ApiOperation({ summary: '保存通用 OCR 识别规则配置（预置规则开关 + 自定义正则规则）' })
  saveOcrRules(@Body() body: unknown) {
    return this.ticketsService.saveOcrRules(body);
  }

  @Delete('ocr-rules')
  @RequirePermissions({ entity: 'Setting', action: 'update' })
  @ApiOperation({ summary: '恢复默认 OCR 识别规则' })
  resetOcrRules() {
    return this.ticketsService.resetOcrRules();
  }

  @Post('extract-text')
  @RequirePermissions({ entity: 'Ticket', action: 'read' })
  @ApiOperation({
    summary: '从文本中提取全部文字与规则字段（默认含姓名、手机号、邮箱、日期、金额、编号等通用字段）',
    description:
      '把成员从聊天/邮件/系统页面复制粘贴的大段文本提交过来，后端返回完整文本，并按当前启用的 OCR 规则提取字段与候选列表。',
  })
  @ApiProduces('application/json')
  extractText(@Body() dto: ExtractTextDto): Promise<OcrResultDto> {
    return this.ticketsService.extractFromText(dto) as any;
  }

  @Post('ocr')
  @RequirePermissions({ entity: 'Ticket', action: 'read' })
  @ApiOperation({
    summary: '通用 OCR：识别图片全部文字并按规则提取字段（图片不保存）',
    description:
      '成员粘贴/上传任意包含文字的截图（聊天截图、证件、单据、系统页面等）即可识别全文与字段。' +
      '图片仅在内存中处理，识别后立即丢弃。' +
      '若后端配置了 OCR_PROVIDER（如 baidu）+ 对应密钥，会调用外部 OCR 服务做真正的文字识别；' +
      '未配置时使用本地 Tesseract 识别；均不可用时从文件名提取候选并返回 OCR_PENDING 标记。',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        image: {
          type: 'string',
          format: 'binary',
          description: '图片文件（支持 PNG/JPG/WebP/BMP/GIF，默认最大 10MB，可通过环境变量调整，上限20MB）',
        },
      },
      required: ['image'],
    },
  })
  @UseInterceptors(
    FileInterceptor('image', {
      storage: MEMORY_STORAGE,
      limits: { fileSize: MAX_IMAGE_SIZE, files: 1 },
      fileFilter: (_req, file, cb) => {
        if (!IMAGE_MIMES.has(file.mimetype)) {
          cb(new BadRequestException(`不支持的图片格式: ${file.mimetype}`) as any, false);
        } else {
          cb(null, true);
        }
      },
    }),
  )
  async ocr(@UploadedFile() file: Express.Multer.File, @CurrentUser() _user: AuthenticatedUser): Promise<OcrResultDto> {
    if (!file) throw new BadRequestException('未提供图片');
    return this.ticketsService.recognizeFromImage(file) as any;
  }

}
