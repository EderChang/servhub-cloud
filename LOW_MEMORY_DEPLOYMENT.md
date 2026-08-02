# ServHub 小内存主机部署

适用于 1GB-2GB 内存、磁盘 I/O 性能一般的轻量服务器。该模式限制各容器内存、Node.js 堆、PostgreSQL 缓冲区和嵌入代理会话数量，并启用日志轮转。

## 启动命令

```bash
docker compose \
  -f docker-compose.yml \
  -f docker-compose.low-memory.yml \
  --env-file .env.production \
  up -d --build
```

更新代码后继续使用同一条命令即可。后端会比较 Prisma schema 校验值，只有数据库结构发生变化时才运行 `prisma db push`，避免每次重建容器都重复扫描数据库。

## 推荐配置

- 最低 1GB 内存，建议 2GB 内存。
- 1GB 主机建议额外配置 1GB-2GB swap，避免镜像构建或 OCR 首次初始化时被系统强制终止。
- 构建期间尽量不要同时执行数据库导入、全量报表导出或本地 Tesseract OCR。
- OCR 使用频率较高时，优先配置外部 OCR 服务；内置 Tesseract 在空闲 30 秒后会释放 worker 内存。

## 查看资源占用

```bash
docker stats --no-stream
docker system df
```

## 强制重新同步数据库结构

正常更新不需要执行。仅在数据库被单独重建、但 `/app/data` 持久化目录仍被保留时使用：

```bash
PRISMA_SCHEMA_SYNC=always docker compose \
  -f docker-compose.yml \
  -f docker-compose.low-memory.yml \
  --env-file .env.production \
  up -d --build --force-recreate backend
```

完成后恢复 `.env.production` 中的 `PRISMA_SCHEMA_SYNC=auto`。
