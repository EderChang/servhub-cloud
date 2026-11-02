-- 知识库升级：多项目维度 + 飞书同步来源
ALTER TABLE "KnowledgeDoc"
    ADD COLUMN IF NOT EXISTS "projectId" TEXT,
    ADD COLUMN IF NOT EXISTS "icon" TEXT,
    ADD COLUMN IF NOT EXISTS "isPinned" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS "source" TEXT NOT NULL DEFAULT 'local',
    ADD COLUMN IF NOT EXISTS "sourceSpaceId" TEXT,
    ADD COLUMN IF NOT EXISTS "sourceToken" TEXT,
    ADD COLUMN IF NOT EXISTS "sourceObjToken" TEXT,
    ADD COLUMN IF NOT EXISTS "sourceObjType" TEXT,
    ADD COLUMN IF NOT EXISTS "sourceUrl" TEXT,
    ADD COLUMN IF NOT EXISTS "syncedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "KnowledgeDoc_projectId_deletedAt_idx"
    ON "KnowledgeDoc"("projectId", "deletedAt");
CREATE INDEX IF NOT EXISTS "KnowledgeDoc_source_sourceToken_idx"
    ON "KnowledgeDoc"("source", "sourceToken");

-- 外部知识库集成配置（飞书）
CREATE TABLE IF NOT EXISTS "KnowledgeIntegration" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "config" TEXT NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'inactive',
    "lastError" TEXT,
    "lastTestAt" TIMESTAMP(3),
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "KnowledgeIntegration_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "KnowledgeIntegration_type_key"
    ON "KnowledgeIntegration"("type");
