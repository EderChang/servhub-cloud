import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    const traceId = randomUUID().slice(0, 8);
    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = '服务器内部错误，请稍后重试';
    let code = 'INTERNAL_ERROR';
    let details: unknown = undefined;
    let internalMessage = '';

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const res = exception.getResponse();
      if (typeof res === 'string') {
        message = res;
      } else if (typeof res === 'object' && res !== null) {
        const r = res as Record<string, unknown>;
        message = (r.message as string | string[] | undefined)
          ? Array.isArray(r.message)
            ? r.message.join('; ')
            : (r.message as string)
          : message;
        code = (r.code as string) ?? code;
        // records.service 抛出字段校验错误时使用 errors 字段；这里统一合并到 details
        details = r.details ?? r.errors;
      }
    } else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      switch (exception.code) {
        case 'P2002':
          status = HttpStatus.CONFLICT;
          code = 'DUPLICATE';
          message = '数据已存在，请检查唯一字段是否重复';
          break;
        case 'P2025':
          status = HttpStatus.NOT_FOUND;
          code = 'NOT_FOUND';
          message = '记录不存在';
          break;
        case 'P2003':
          status = HttpStatus.BAD_REQUEST;
          code = 'FOREIGN_KEY_CONSTRAINT';
          message = '存在外键关联，无法删除';
          break;
        default:
          status = HttpStatus.BAD_REQUEST;
          code = 'DATABASE_ERROR';
          message = '数据操作失败，请稍后重试';
          internalMessage = `Prisma ${exception.code}: ${exception.message}`;
      }
    } else if (exception instanceof Error) {
      // 等保二级：不向客户端暴露内部异常细节（SQL/堆栈/实现信息），仅在服务端日志留痕
      internalMessage = exception.message;
      if (process.env.NODE_ENV === 'development') {
        this.logger.error(exception.stack);
      }
    }

    if (exception instanceof HttpException && code === 'INTERNAL_ERROR') {
      const statusCodes: Record<number, string> = {
        400: 'BAD_REQUEST',
        401: 'UNAUTHORIZED',
        403: 'FORBIDDEN',
        404: 'NOT_FOUND',
        409: 'CONFLICT',
        429: 'TOO_MANY_REQUESTS',
      };
      code = statusCodes[status] ?? (status >= 500 ? 'INTERNAL_ERROR' : 'HTTP_ERROR');
    }

    // Zod 验证错误
    if (exception && typeof exception === 'object' && 'issues' in exception) {
      status = HttpStatus.BAD_REQUEST;
      code = 'VALIDATION_ERROR';
      message = '数据验证失败';
      details = (exception as { issues: unknown[] }).issues;
    }

    const errorResponse = {
      success: false,
      error: {
        code,
        message,
        traceId,
        ...(details !== undefined ? { details } : {}),
      },
      timestamp: new Date().toISOString(),
      path: request.path || request.url?.split('?')[0],
    };

    if (status >= 500) {
      this.logger.error(
        `[${traceId}] ${request.method} ${request.path || request.url} ${status} - ${internalMessage || message}`,
        exception instanceof Error ? exception.stack : undefined,
      );
    } else if (status >= 400) {
      this.logger.warn(`[${traceId}] ${request.method} ${request.path || request.url} ${status} - ${message}`);
    }

    response.status(status).json(errorResponse);
  }
}
