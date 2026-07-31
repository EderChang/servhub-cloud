import {
  Body,
  Controller,
  Get,
  Post,
  Query,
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
import { TicketsService } from './tickets.service';
import { ExtractTextDto, OcrResultDto } from './dto';

const MEMORY_STORAGE = memoryStorage();

const MAX_IMAGE_SIZE = 20 * 1024 * 1024; // 20MB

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

  @Post('extract-text')
  @ApiOperation({
    summary: '从文本中提取订单号/运单号/快递公司',
    description:
      '把客服从聊天/系统复制粘贴的大段文本提交过来，后端按正则+关键词智能提取三个关键字段和候选列表。',
  })
  @ApiProduces('application/json')
  extractText(@Body() dto: ExtractTextDto): Promise<OcrResultDto> {
    return this.ticketsService.extractFromText(dto) as any;
  }

  @Post('ocr')
  @ApiOperation({
    summary: '通过图片识别订单号/运单号/快递公司（图片不保存）',
    description:
      '客服粘贴/上传一张包含快递面单/订单信息的截图即可识别字段。' +
      '图片仅在内存中处理，识别后立即丢弃。' +
      '若后端配置了 OCR_PROVIDER（如 baidu）+ 对应密钥，会调用外部 OCR 服务做真正的文字识别；' +
      '未配置时自动降级，仅从文件名提取候选并返回 OCR_PENDING 标记。',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        image: {
          type: 'string',
          format: 'binary',
          description: '图片文件（支持 PNG/JPG/WebP/BMP/GIF，最大 20MB）',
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

  @Get('public-pool')
  @ApiOperation({
    summary: '获取公共任务池（未分配的工单）',
    description: '返回 assignedToId 和 assignedTeamId 均为 null 的 Ticket 记录列表。',
  })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'pageSize', required: false, type: Number })
  @ApiQuery({ name: 'search', required: false, type: String })
  getPublicPool(
    @Query('page') page?: number,
    @Query('pageSize') pageSize?: number,
    @Query('search') search?: string,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.ticketsService.getPublicPool(
      {
        page: page ? Number(page) : undefined,
        pageSize: pageSize ? Number(pageSize) : undefined,
        search,
      },
      user as AuthenticatedUser,
    );
  }
}
