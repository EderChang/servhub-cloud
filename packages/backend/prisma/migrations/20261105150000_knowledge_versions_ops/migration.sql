-- 知识库 P0 底座：摘要字段 / 标签数组 / 版本快照 / 使用埋点 / 检索索引
-- 全部写成幂等语句，重启重复执行不会报错

-- ── 1. KnowledgeDoc 扩展 ────────────────────────────────────────────
ALTER TABLE "KnowledgeDoc"
    ADD COLUMN IF NOT EXISTS "excerpt" TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS "tagsText" TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS "searchText" TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS "version" INTEGER NOT NULL DEFAULT 1;

-- 历史 tags 是 JSON 字符串（'["售后","物流"]'），回填成 "|售后|物流|" 便于 LIKE 精确筛选
UPDATE "KnowledgeDoc"
SET "tagsText" = COALESCE(
        '|' || (
            SELECT string_agg(replace(value, '|', ''), '|')
            FROM jsonb_array_elements_text("tags"::jsonb) AS value
        ) || '|',
        ''
    )
WHERE "tags" IS NOT NULL
  AND "tags" LIKE '[%'
  AND "tagsText" = '';

-- 历史内容回填摘要（去标签 → 压缩空白 → 截 300 字）
UPDATE "KnowledgeDoc"
SET "excerpt" = left(
        btrim(
            regexp_replace(
                regexp_replace("content", '<[^>]*>', ' ', 'g'),
                '\s+', ' ', 'g'
            )
        ),
        300
    )
WHERE "excerpt" = ''
  AND "content" <> '';

-- 检索镜像回填：小写标题 + 去标签正文（截断 8000 字，避免索引过大）
UPDATE "KnowledgeDoc"
SET "searchText" = left(
        lower(
            coalesce("title", '') || ' ' ||
            regexp_replace(regexp_replace(coalesce("content", ''), '<[^>]*>', ' ', 'g'), '\s+', ' ', 'g') ||
            ' ' || coalesce("category", '')
        ),
        8000
    )
WHERE "searchText" = '';

-- ── 2. 版本快照 ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "KnowledgeDocVersion" (
    "id"         TEXT NOT NULL,
    "docId"      TEXT NOT NULL,
    "tenantId"   TEXT,
    "version"    INTEGER NOT NULL,
    "title"      TEXT NOT NULL,
    "content"    TEXT NOT NULL,
    "editorId"   TEXT,
    "editorName" TEXT,
    "createdAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "KnowledgeDocVersion_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "KnowledgeDocVersion_docId_version_key"
    ON "KnowledgeDocVersion"("docId", "version");
CREATE INDEX IF NOT EXISTS "KnowledgeDocVersion_docId_version_idx"
    ON "KnowledgeDocVersion"("docId", "version" DESC);
CREATE INDEX IF NOT EXISTS "KnowledgeDocVersion_tenantId_idx"
    ON "KnowledgeDocVersion"("tenantId");

-- ── 3. 使用埋点 ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "KnowledgeUsageLog" (
    "id"        TEXT NOT NULL,
    "tenantId"  TEXT,
    "event"     TEXT NOT NULL,
    "docId"     TEXT,
    "query"     TEXT,
    "scene"     TEXT,
    "ticketId"  TEXT,
    "userId"    TEXT,
    "helpful"   BOOLEAN,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "KnowledgeUsageLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "KnowledgeUsageLog_docId_createdAt_idx"
    ON "KnowledgeUsageLog"("docId", "createdAt");
CREATE INDEX IF NOT EXISTS "KnowledgeUsageLog_event_createdAt_idx"
    ON "KnowledgeUsageLog"("event", "createdAt");
CREATE INDEX IF NOT EXISTS "KnowledgeUsageLog_tenantId_createdAt_idx"
    ON "KnowledgeUsageLog"("tenantId", "createdAt");

-- ── 4. 检索索引 ────────────────────────────────────────────────────
-- pg_trgm 让 ILIKE '%关键词%' 能走索引；低版本/无权限时降级为普通索引，不阻塞升级
DO $$
BEGIN
    CREATE EXTENSION IF NOT EXISTS pg_trgm;
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'pg_trgm 扩展不可用，标题搜索将退化为顺序扫描：%', SQLERRM;
END $$;

DO $$
BEGIN
    CREATE INDEX IF NOT EXISTS "KnowledgeDoc_title_trgm_idx"
        ON "KnowledgeDoc" USING gin ("title" gin_trgm_ops);
    CREATE INDEX IF NOT EXISTS "KnowledgeDoc_content_trgm_idx"
        ON "KnowledgeDoc" USING gin ("content" gin_trgm_ops);
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'trgm 索引创建失败，跳过：%', SQLERRM;
END $$;

DO $$
BEGIN
    CREATE INDEX IF NOT EXISTS "KnowledgeDoc_tagsText_trgm_idx"
        ON "KnowledgeDoc" USING gin ("tagsText" gin_trgm_ops);
EXCEPTION WHEN OTHERS THEN
    CREATE INDEX IF NOT EXISTS "KnowledgeDoc_tagsText_idx" ON "KnowledgeDoc"("tagsText");
END $$;
CREATE INDEX IF NOT EXISTS "KnowledgeDoc_deletedAt_updatedAt_idx"
    ON "KnowledgeDoc"("deletedAt", "updatedAt" DESC);
