-- 知识库 P0 检索索引（仅 PostgreSQL，执行一次即可）
-- `prisma db push` 只会同步 schema 里声明的列/表，不会建 pg_trgm 这类扩展索引，
-- 所以部署完新版本后手动跑一遍；重复执行安全。
--
-- 执行方式：
--   docker exec -i servhub_db psql -U servhub -d servhub_system < scripts/knowledge-p0-indexes.sql

-- 1) 模糊检索加速：searchText 是小写镜像，LIKE '%关键词%' 能命中 trgm 索引
DO $$
BEGIN
    CREATE EXTENSION IF NOT EXISTS pg_trgm;
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'pg_trgm 扩展不可用，搜索将退化为顺序扫描：%', SQLERRM;
END $$;

DO $$
BEGIN
    CREATE INDEX IF NOT EXISTS "KnowledgeDoc_searchText_trgm_idx"
        ON "KnowledgeDoc" USING gin ("searchText" gin_trgm_ops);
    CREATE INDEX IF NOT EXISTS "KnowledgeDoc_tagsText_trgm_idx"
        ON "KnowledgeDoc" USING gin ("tagsText" gin_trgm_ops);
    CREATE INDEX IF NOT EXISTS "KnowledgeDoc_title_trgm_idx"
        ON "KnowledgeDoc" USING gin ("title" gin_trgm_ops);
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'trgm 索引创建失败，跳过：%', SQLERRM;
END $$;

-- 2) 列表/回收站排序
CREATE INDEX IF NOT EXISTS "KnowledgeDoc_deletedAt_updatedAt_idx"
    ON "KnowledgeDoc"("deletedAt", "updatedAt" DESC);

-- 3) 版本快照按文档查
CREATE INDEX IF NOT EXISTS "KnowledgeDocVersion_docId_version_idx"
    ON "KnowledgeDocVersion"("docId", "version" DESC);

-- 4) 埋点按事件看趋势
CREATE INDEX IF NOT EXISTS "KnowledgeUsageLog_event_createdAt_idx"
    ON "KnowledgeUsageLog"("event", "createdAt");

-- 验证（可选）：确认索引已生效
-- SELECT indexname FROM pg_indexes WHERE tablename = 'KnowledgeDoc';
