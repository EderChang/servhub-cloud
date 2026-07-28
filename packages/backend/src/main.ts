import { NestFactory } from '@nestjs/core';
import { ValidationPipe, Logger } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { json, urlencoded } from 'express';
import { AppModule } from './app.module';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { RequestLoggerInterceptor } from './common/interceptors/request-logger.interceptor';
import { TransformInterceptor } from './common/interceptors/transform.interceptor';

async function bootstrap() {
  const logger = new Logger('Bootstrap');
  const app = await NestFactory.create(AppModule, { bodyParser: false });

  // 全局前缀
  app.setGlobalPrefix('api');

  // CORS
  app.enableCors({
    origin: process.env.CORS_ORIGIN?.split(',') ?? true,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
  });

  // 全局验证管道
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

  // 全局异常过滤器
  app.useGlobalFilters(new HttpExceptionFilter());

  // 全局拦截器
  app.useGlobalInterceptors(new RequestLoggerInterceptor(), new TransformInterceptor());

  // 请求体大小限制 (生产环境降低以节省内存)
  const maxBodySize = process.env.NODE_ENV === 'production' ? '10mb' : '50mb';
  app.use(json({ limit: maxBodySize }));
  app.use(urlencoded({ extended: true, limit: maxBodySize }));

  // Swagger 文档 (仅在非生产环境启用，节省内存和启动时间)
  if (process.env.NODE_ENV !== 'production') {
    const config = new DocumentBuilder()
      .setTitle('EasyGanGan API')
      .setDescription('EasyGanGan 客服管理工作台系统 - 集成工单、知识库、数据分析的一站式客服平台')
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

  logger.log(`🚀 EasyGanGan 后端已启动: http://${host}:${port}`);
  logger.log(`📚 API 文档地址: http://${host}:${port}/api/docs`);
}

bootstrap().catch((err) => {
  console.error('启动失败:', err);
  process.exit(1);
});
