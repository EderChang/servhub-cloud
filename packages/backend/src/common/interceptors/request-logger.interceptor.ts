import {
  CallHandler,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import { Request, Response } from 'express';

// 请求日志拦截器: 生产环境仅记录慢查询(>500ms)和错误, 开发环境记录全部请求
@Injectable()
export class RequestLoggerInterceptor implements NestInterceptor {
  private readonly logger = new Logger('HTTP');
  private readonly isProduction = process.env.NODE_ENV === 'production';
  private readonly SLOW_THRESHOLD_MS = 500;

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<Request>();
    const { method, url, ip } = request;
    const userAgent = request.get('user-agent') ?? '';
    const startTime = Date.now();

    return next.handle().pipe(
      tap({
        next: () => {
          const duration = Date.now() - startTime;
          // 生产环境只记录慢查询, 开发环境记录全部
          if (!this.isProduction || duration > this.SLOW_THRESHOLD_MS) {
            const response = context.switchToHttp().getResponse<Response>();
            const { statusCode } = response;
            this.logger.warn(
              `${method} ${url} ${statusCode} ${duration}ms - ${ip} ${userAgent}`,
            );
          }
        },
        error: (error) => {
          const duration = Date.now() - startTime;
          this.logger.error(
            `${method} ${url} ERROR ${duration}ms - ${error?.message ?? 'unknown'}`,
          );
        },
      }),
    );
  }
}
