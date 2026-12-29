import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import {
  LivechatService,
  type PublicMessageInput,
  type StartSessionInput,
} from './livechat.service';
import { Public } from '../../common/decorators/public.decorator';
import { buildMulterStorage, decodeFilename } from '../attachments/attachments.service';

const visitorUploadOptions = {
  storage: buildMulterStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
};

function clientIp(req: Request): string {
  const forwarded = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim();
  return forwarded || req.ip || '';
}

/**
 * 客户咨询窗口（访客端）接口：免登录，凭会话级访客令牌访问自己的会话。
 * 通过 @Public 跳过登录校验；所有写操作都校验访客令牌，避免越权读写他人会话。
 */
@ApiTags('在线咨询-访客端')
@Controller('chat/public')
@Public()
export class LivechatPublicController {
  constructor(private readonly livechatService: LivechatService) {}

  @Get('config')
  @ApiOperation({ summary: '咨询窗口配置与在线状态' })
  config() {
    return this.livechatService.publicConfig();
  }

  @Post('sessions')
  @ApiOperation({ summary: '发起咨询（复用进行中的会话）' })
  start(@Body() body: StartSessionInput, @Req() req: Request) {
    return this.livechatService.startSession(body, {
      ip: clientIp(req),
      userAgent: String(req.headers['user-agent'] ?? ''),
    });
  }

  @Get('sessions/:id')
  @ApiOperation({ summary: '会话快照（消息、排队位次、接待客服）' })
  snapshot(
    @Param('id') id: string,
    @Headers('x-chat-token') headerToken: string | undefined,
    @Query('token') queryToken: string | undefined,
  ) {
    const token = headerToken || queryToken || '';
    return this.livechatService.publicSession(id, token);
  }

  @Get('sessions/:id/messages')
  @ApiOperation({ summary: '增量拉取新消息' })
  messages(
    @Param('id') id: string,
    @Headers('x-chat-token') headerToken: string | undefined,
    @Query() query: { token?: string; after?: string },
  ) {
    return this.livechatService.publicMessages(id, headerToken || query.token || '', query.after);
  }

  @Post('sessions/:id/messages')
  @ApiOperation({ summary: '访客发送消息' })
  send(
    @Param('id') id: string,
    @Headers('x-chat-token') headerToken: string | undefined,
    @Body() body: PublicMessageInput & { token?: string },
    @Req() req: Request,
  ) {
    return this.livechatService.publicSend(
      id,
      headerToken || body.token || '',
      body,
      clientIp(req),
    );
  }

  @Post('sessions/:id/close')
  @ApiOperation({ summary: '访客结束会话' })
  close(
    @Param('id') id: string,
    @Headers('x-chat-token') headerToken: string | undefined,
    @Body() body: { token?: string },
  ) {
    return this.livechatService.publicClose(id, headerToken || body?.token || '');
  }

  @Post('sessions/:id/rating')
  @ApiOperation({ summary: '访客满意度评价' })
  rate(
    @Param('id') id: string,
    @Headers('x-chat-token') headerToken: string | undefined,
    @Body() body: { token?: string; score?: number; comment?: string; tags?: string[] },
  ) {
    return this.livechatService.publicRate(id, headerToken || body?.token || '', body);
  }

  @Post('files')
  @ApiOperation({ summary: '访客上传图片' })
  @UseInterceptors(FileInterceptor('file', visitorUploadOptions))
  upload(
    @UploadedFile() file: Express.Multer.File,
    @Body() body: { sessionId?: string; token?: string },
    @Headers('x-chat-token') headerToken: string | undefined,
  ) {
    if (!file) {
      throw new BadRequestException('未提供文件');
    }
    return this.livechatService.uploadVisitorFile(
      { ...file, originalname: decodeFilename(file.originalname) },
      String(body.sessionId ?? ''),
      headerToken || body.token || '',
    );
  }
}

/** 文件读取单独一个控制器：图片要能直接在 <img> 中引用，不能要求自定义请求头 */
@ApiTags('在线咨询-文件')
@Controller('chat')
export class LivechatFileController {
  constructor(private readonly livechatService: LivechatService) {}

  @Public()
  @Get('files/:id')
  @ApiOperation({ summary: '读取咨询附件（图片/文档）' })
  async read(@Param('id') id: string, @Res() res: Response) {
    const { file, absolute } = await this.livechatService.getFile(id);
    const encodedName = encodeURIComponent(file.name);
    res.setHeader('Content-Type', file.mimeType || 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      `${file.mimeType.startsWith('image/') ? 'inline' : 'attachment'}; filename*=UTF-8''${encodedName}`,
    );
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(absolute, (err) => {
      if (err && !res.headersSent) res.status(404).end();
    });
  }
}
