import {
  CallHandler,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import { Request, Response } from 'express';
import { getClientIp } from '../security/client-ip';

/** 日志脱敏：隐藏查询串参数值，避免 token/签名/搜索词等敏感内容落日志 */
function redactUrl(url: string): string {
  const [pathname, query] = String(url || '').split('?');
  if (!query) return pathname;
  const keys = query
    .split('&')
    .filter(Boolean)
    .map((pair) => `${pair.split('=')[0]}=***`);
  return `${pathname}?${keys.join('&')}`;
}

@Injectable()
export class RequestLoggerInterceptor implements NestInterceptor {
  private readonly logger = new Logger('HTTP');
  private readonly isProduction = process.env.NODE_ENV === 'production';
  private readonly SLOW_THRESHOLD_MS = 500;

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<Request>();
    const { method, url } = request;
    const ip = getClientIp(request).slice(0, 64);
    const userAgent = String(request.get('user-agent') ?? '').slice(0, 200);
    const safeUrl = redactUrl(url);
    const startTime = Date.now();

    return next.handle().pipe(
      tap({
        next: () => {
          const duration = Date.now() - startTime;
          // 生产环境只记录慢查询, 开发环境记录全部
          if (!this.isProduction || duration > this.SLOW_THRESHOLD_MS) {
            const response = context.switchToHttp().getResponse<Response>();
            const { statusCode } = response;
            this.logger.log(`${method} ${safeUrl} ${statusCode} ${duration}ms - ${ip} ${userAgent}`);
          }
        },
        error: (error) => {
          const duration = Date.now() - startTime;
          this.logger.error(
            `${method} ${safeUrl} ERROR ${duration}ms - ${error?.name || 'Error'}`,
          );
        },
      }),
    );
  }
}
