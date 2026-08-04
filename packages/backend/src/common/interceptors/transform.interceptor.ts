import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
@Injectable()
export class TransformInterceptor<T> implements NestInterceptor<T, unknown> {
  intercept(context: ExecutionContext, next: CallHandler<T>): Observable<unknown> {
    return next.handle().pipe(
      map((data) => {
        // 控制器返回值中的 success 可能是业务字段（例如邮件连接测试结果），
        // 不能据此判断它已经是响应信封；成功响应统一放入 data。
        return {
          success: true,
          data,
        };
      }),
    );
  }
}
