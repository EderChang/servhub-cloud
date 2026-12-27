import { NestFactory } from '@nestjs/core';
import { ValidationPipe, Logger } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { json, urlencoded } from 'express';
import type { NextFunction, Request, Response } from 'express';
import { config as loadDotenv } from 'dotenv';
import { AppModule } from './app.module';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { RequestLoggerInterceptor } from './common/interceptors/request-logger.interceptor';
import { TransformInterceptor } from './common/interceptors/transform.interceptor';
import { createEmbedProxyMiddleware } from './modules/embed/embed-proxy.runtime';
import { getDeployMode, runAsPlatform, runForEachTenant } from './common/tenant';
import { setDeployModeFromDb, DEPLOY_MODE_SETTING_KEY } from './common/tenant/tenant.types';

/**
 * 启动期读取平台配置里的部署模式。
 *
 * 必须在 NestFactory.create 之前完成：PrismaService 构造时就按模式决定
 * 是否注入租户过滤，晚于它读取会让第一个连接用错模式。
 * 读不到（表不存在 / 配置为空 / 数据库暂时不可用）时保持环境变量语义。
 */
async function resolveDeployModeFromDb(): Promise<void> {
  const { PrismaClient } = await import('@prisma/client');
  const client = new PrismaClient({ log: [] });
  try {
    const row = await client.platformSetting.findFirst({
      where: { key: DEPLOY_MODE_SETTING_KEY },
      select: { value: true },
    });
    setDeployModeFromDb(row?.value);
  } catch {
    // 未执行迁移的老库：表不存在属于预期情况，按环境变量运行
  } finally {
    await client.$disconnect().catch(() => undefined);
  }
}

/** 等保二级：启动期校验关键安全配置，缺失/过短直接拒绝启动，避免弱默认值上线 */
function assertSecurityEnv(): void {
  const isProduction = process.env.NODE_ENV === 'production';
  const required: Array<{ key: string; min: number }> = [
    { key: 'JWT_ACCESS_SECRET', min: 32 },
    { key: 'TWO_FACTOR_SECRET', min: 32 },
  ];
  for (const item of required) {
    const value = String(process.env[item.key] ?? '').trim();
    if (value.length < item.min) {
      throw new Error(
        `${item.key} 未配置或长度不足 ${item.min} 位，请配置高强度随机密钥后重启服务`,
      );
    }
    if (isProduction && /default_secret|servhub-local|change-?me/i.test(value)) {
      throw new Error(`${item.key} 不能使用弱默认值，请配置高强度随机密钥`);
    }
  }
  const configSecret = String(
    process.env.CONFIG_ENCRYPTION_SECRET || process.env.MAIL_CONFIG_SECRET || '',
  ).trim();
  if (configSecret.length < 16) {
    throw new Error('缺少 CONFIG_ENCRYPTION_SECRET / MAIL_CONFIG_SECRET，无法加密敏感凭据');
  }
  if (isProduction) {
    const cors = String(process.env.CORS_ORIGIN ?? '').trim();
    if (!cors) {
      throw new Error('生产环境必须配置 CORS_ORIGIN 来源白名单');
    }
  }
}

async function bootstrap() {
  const logger = new Logger('Bootstrap');
  // 启动期安全自检前先加载 .env（与 ConfigModule 的查找顺序保持一致）
  loadDotenv({ path: ['.env', '../../.env'] });
  assertSecurityEnv();
  await resolveDeployModeFromDb();
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  // 等保二级：隐藏后端技术栈指纹并统一下发基础安全响应头
  app.getHttpAdapter().getInstance().disable('x-powered-by');
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
    const forwardedProto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim();
    if (req.secure || forwardedProto === 'https') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  // /embed/:token 兼容嵌入反代挂载点：
  // 1. 与主服务共用同一端口/进程，部署无需额外容器；未配置
  //    EMBED_PROXY_PUBLIC_URL 时也能通过同域相对路径访问。
  // 2. 必须在 setGlobalPrefix('api') 之前挂载，才能保持 /embed/*
  //    不在 /api/* 前缀下，与前端 createSession 返回的路径一致。
  // 3. 必须在全局 JwtAuthGuard 生效前挂载（JwtAuthGuard 为 APP_GUARD
  //    走 AppModule，而 app.use() 在 bootstrap 阶段直接挂到根 Express）。
  app.use('/embed', createEmbedProxyMiddleware());

  app.setGlobalPrefix('api');
  const corsOrigins = (process.env.CORS_ORIGIN ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  const isProduction = process.env.NODE_ENV === 'production';
  if (corsOrigins.length > 0) {
    app.enableCors({
      origin: corsOrigins,
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-Tenant-Id'],
    });
  } else if (!isProduction) {
    // 仅本地开发允许 localhost / 127.0.0.1 任意端口；不使用反射任意来源
    app.enableCors({
      origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
        if (!origin || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-Tenant-Id'],
    });
  }
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: false,
      transformOptions: {
        enableImplicitConversion: true,
      },
    }),
  );
  app.useGlobalFilters(new HttpExceptionFilter());
  app.useGlobalInterceptors(new RequestLoggerInterceptor(), new TransformInterceptor());
  const maxBodySize = process.env.NODE_ENV === 'production' ? '10mb' : '50mb';
  app.use(json({ limit: maxBodySize }));
  app.use(urlencoded({ extended: true, limit: maxBodySize }));
  if (process.env.NODE_ENV !== 'production') {
    const config = new DocumentBuilder()
      .setTitle('客策 ServHub 项目管理平台 API')
      .setDescription('内部工单与数据管理平台接口文档')
      .setVersion('0.1.0')
      .addBearerAuth(
        { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        'access-token',
      )
      .addApiKey({ type: 'apiKey', name: 'X-API-Token', in: 'header' }, 'api-token')
      .build();
    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api/docs', app, document, {
      swaggerOptions: { persistAuthorization: true },
    });
  }

  const port = parseInt(process.env.BACKEND_PORT ?? '4000', 10);
  const host = process.env.BACKEND_HOST ?? '0.0.0.0';

  await app.listen(port, host);

  logger.log(`Backend started at http://${host}:${port}`);
  logger.log(`Deploy mode: ${getDeployMode()}${getDeployMode() === 'multi' ? ' (multi-tenant, tenant isolation ON)' : ' (single instance)'}`);
  logger.log(`API docs: http://${host}:${port}/api/docs`);

  // 定时清理任务：每6小时执行一次
  const { CleanupService } = await import('./modules/cleanup/cleanup.service');
  const { PrismaService } = await import('./prisma/prisma.service');
  const cleanupService = app.get(CleanupService);
  const prisma = app.get(PrismaService);
  const loadTenantIds = () =>
    runAsPlatform(() =>
      prisma.tenant.findMany({ where: { status: 'active' }, select: { id: true } }),
    ).then((rows) => rows.map((row) => row.id));
  const runCleanup = async () => {
    try {
      // multi 模式下按租户逐个清理：定时器不在请求上下文，否则只清 _default。
      const results = await runForEachTenant(loadTenantIds, async () => {
        const result = await cleanupService.runAutoCleanup();
        logger.log(`定时清理完成: 活动${result.activities.deleted}条, 通知${result.notifications.deleted}条, 工单归档${result.tickets.archived}条, 图片${result.images.deleted}个`);
      });
      for (const item of results) {
        if (!item.ok) {
          const message = item.error instanceof Error ? item.error.message : String(item.error);
          logger.error(`定时清理任务失败 tenant=${item.tenantId}: ${message}`);
        }
      }
    } catch (err: any) {
      logger.error(`定时清理任务失败: ${err?.message ?? err}`);
    }
  };
  setTimeout(runCleanup, 5 * 60 * 1000);
  setInterval(runCleanup, 6 * 60 * 60 * 1000);
  logger.log('定时清理任务已注册（每6小时执行）');
}

bootstrap().catch((err) => {
  console.error('启动失败:', err);
  process.exit(1);
});
