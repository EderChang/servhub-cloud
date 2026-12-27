import {
  Controller,
  Get,
  Post,
  Delete,
  Body,
  Param,
  Query,
  Res,
  UseInterceptors,
  UploadedFile,
  UploadedFiles,
  BadRequestException,
  Patch,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiConsumes, ApiBody } from '@nestjs/swagger';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { AttachmentsService, multerUploadOptions } from './attachments.service';
import { QueryAttachmentDto, UpdateAttachmentConfigDto, UploadAttachmentDto } from './dto';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { Public } from '../../common/decorators/public.decorator';

@ApiTags('附件')
@ApiBearerAuth('access-token')
@Controller('attachments')
export class AttachmentsController {
  constructor(private readonly attachmentsService: AttachmentsService) {}

  @Get('config')
  @ApiOperation({ summary: '获取附件上传设置' })
  config() {
    return this.attachmentsService.getConfig();
  }

  @Patch('config')
  @ApiOperation({ summary: '更新附件上传设置' })
  @RequirePermissions({ entity: 'Setting', action: 'update' })
  updateConfig(@Body() dto: UpdateAttachmentConfigDto) {
    return this.attachmentsService.updateConfig(dto.maxSizeMb);
  }

  @Public()
  @Get('branding-background/:id')
  @ApiOperation({ summary: '公开读取登录页或激活页背景媒体' })
  async brandingBackground(@Param('id') id: string, @Res() res: Response) {
    const { absolutePath, attachment } =
      await this.attachmentsService.getBrandingBackgroundPath(id);
    res.setHeader('Content-Type', attachment.mimeType);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(absolutePath, (err) => {
      if (err && !res.headersSent) res.status(404).end();
    });
  }

  @Public()
  @Get('training-video/:id')
  @ApiOperation({ summary: '公开流式读取培训课时视频（sendFile 自带 Range 支持拖动进度）' })
  async trainingVideo(@Param('id') id: string, @Res() res: Response) {
    const { absolutePath, attachment } =
      await this.attachmentsService.getTrainingVideoPath(id);
    res.setHeader('Content-Type', attachment.mimeType);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.sendFile(absolutePath, (err) => {
      if (err && !res.headersSent) res.status(404).end();
    });
  }

  @Public()
  @Get('training-doc/:id')
  @ApiOperation({ summary: '公开读取培训课时 HTML 课件（iframe 嵌入播放，保留原始交互）' })
  async trainingDoc(@Param('id') id: string, @Res() res: Response) {
    const { absolutePath, attachment } =
      await this.attachmentsService.getTrainingDocPath(id);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // 等保二级：HTML 课件在沙箱中渲染，禁止执行任何脚本，防止同源存储型 XSS
    res.setHeader(
      'Content-Security-Policy',
      "sandbox allow-same-origin allow-popups; default-src 'self' data: blob: https: http:; script-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none';",
    );
    res.sendFile(absolutePath, (err) => {
      if (err && !res.headersSent) res.status(404).end();
    });
  }

  @Public()
  @Get('training-image/:id')
  @ApiOperation({ summary: '公开读取培训图片（课程卡背景 / 首页横幅，按附件真实 MIME 输出）' })
  async trainingImage(@Param('id') id: string, @Res() res: Response) {
    const { absolutePath, attachment } =
      await this.attachmentsService.getTrainingImagePath(id);
    res.setHeader('Content-Type', attachment.mimeType || 'image/png');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.sendFile(absolutePath, (err) => {
      if (err && !res.headersSent) res.status(404).end();
    });
  }

  @Post('upload')
  @ApiOperation({ summary: '上传单个文件' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
        relatedEntityType: { type: 'string' },
        relatedEntityId: { type: 'string' },
      },
      required: ['file', 'relatedEntityType', 'relatedEntityId'],
    },
  })
  @UseInterceptors(FileInterceptor('file', multerUploadOptions))
  async upload(
    @UploadedFile() file: Express.Multer.File,
    @Body() dto: UploadAttachmentDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    if (!file) {
      throw new BadRequestException('未提供文件');
    }
    // multer 的 originalname 是 latin1 编码, 需转回 utf8 以避免中文乱码
    const decodedFile: Express.Multer.File = {
      ...file,
      originalname: Buffer.from(file.originalname, 'latin1').toString('utf8'),
    };
    return this.attachmentsService.create(
      decodedFile,
      dto.relatedEntityType ?? '',
      dto.relatedEntityId ?? '',
      user,
    );
  }

  @Post('upload-multiple')
  @ApiOperation({ summary: '上传多个文件' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        files: {
          type: 'array',
          items: { type: 'string', format: 'binary' },
        },
        relatedEntityType: { type: 'string' },
        relatedEntityId: { type: 'string' },
      },
      required: ['files', 'relatedEntityType', 'relatedEntityId'],
    },
  })
  @UseInterceptors(FilesInterceptor('files', 10, multerUploadOptions))
  async uploadMultiple(
    @UploadedFiles() files: Express.Multer.File[],
    @Body() dto: UploadAttachmentDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    // multer 的 originalname 是 latin1 编码, 需转回 utf8 以避免中文乱码
    const decodedFiles: Express.Multer.File[] = (files ?? []).map((file) => ({
      ...file,
      originalname: Buffer.from(file.originalname, 'latin1').toString('utf8'),
    }));
    return this.attachmentsService.createMany(
      decodedFiles,
      dto.relatedEntityType ?? '',
      dto.relatedEntityId ?? '',
      user,
    );
  }

  @Get()
  @ApiOperation({ summary: '附件列表 (支持按关联实体过滤)' })
  findAll(
    @Query() query: QueryAttachmentDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.attachmentsService.findAll(query, user);
  }

  @Get(':id/download')
  @ApiOperation({ summary: '下载文件' })
  async download(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Res() res: Response,
  ) {
    const { absolutePath, attachment } =
      await this.attachmentsService.getFilePathForUser(id, user);
    // 使用数据库存储的原始文件名, 避免磁盘路径乱码影响下载文件名
    res.download(absolutePath, attachment.name, (err) => {
      if (err) {
        // 文件不存在或读取失败
        if (!res.headersSent) {
          res.status(404).json({ statusCode: 404, message: '文件不存在或已被删除' });
        }
      }
    });
  }

  @Get(':id/ringtone')
  @ApiOperation({ summary: '铃声（转成 96kbps 单声道 mp3，体积小、弱网也能及时响）' })
  async ringtone(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Res() res: Response,
  ) {
    const { absolutePath, mimeType } =
      await this.attachmentsService.getRingtonePathForUser(id, user);
    res.setHeader('Content-Type', mimeType);
    // 转码结果按附件 id 固定，可长期缓存
    res.setHeader('Cache-Control', 'private, max-age=2592000, immutable');
    res.sendFile(absolutePath, (err) => {
      if (err && !res.headersSent) res.status(404).end();
    });
  }

  @Get(':id/preview')
  @ApiOperation({ summary: '预览文件 (图片/PDF 直接返回, 其他触发下载)' })
  async preview(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Res() res: Response,
  ) {
    const { absolutePath, attachment } =
      await this.attachmentsService.getFilePathForUser(id, user);
    // 附件内容只增不改（替换会换 id），给足浏览器缓存，
    // 否则铃声这种每次通知都要重新下载，网速一慢就来不及响。
    res.setHeader('Cache-Control', 'private, max-age=2592000, immutable');
    const inlineTypes = ['image/', 'application/pdf'];
    const isInline = inlineTypes.some((t) => attachment.mimeType.startsWith(t));
    if (isInline) {
      // 直接返回内容 (浏览器内联预览)
      res.sendFile(absolutePath, (err) => {
        if (err && !res.headersSent) {
          res.status(404).json({ statusCode: 404, message: '文件不存在或已被删除' });
        }
      });
    } else {
      // 其他类型触发下载
      res.download(absolutePath, attachment.name, (err) => {
        if (err && !res.headersSent) {
          res.status(404).json({ statusCode: 404, message: '文件不存在或已被删除' });
        }
      });
    }
  }

  @Delete(':id')
  @ApiOperation({ summary: '删除附件 (同时删除物理文件)' })
  remove(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.attachmentsService.remove(id, user);
  }
}
