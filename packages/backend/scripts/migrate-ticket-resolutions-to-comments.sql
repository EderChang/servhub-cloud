BEGIN;

WITH candidates AS (
  SELECT
    record."id",
    trim(record."data"::jsonb ->> 'resolution') AS resolution,
    COALESCE(record."updatedById", record."createdById") AS author_id,
    record."updatedAt" AS occurred_at,
    'resolution-migrated-' || md5(record."id") AS comment_id
  FROM "Record" AS record
  INNER JOIN "EntityDef" AS entity ON entity."id" = record."entityId"
  WHERE entity."name" = 'Ticket'
    AND jsonb_typeof(record."data"::jsonb) = 'object'
    AND NULLIF(trim(record."data"::jsonb ->> 'resolution'), '') IS NOT NULL
),
inserted AS (
  INSERT INTO "Comment" (
    "id",
    "entityType",
    "entityId",
    "body",
    "isInternal",
    "parentId",
    "createdById",
    "createdAt",
    "updatedAt"
  )
  SELECT
    candidate.comment_id,
    'Ticket',
    candidate."id",
    candidate.resolution,
    false,
    NULL,
    candidate.author_id,
    candidate.occurred_at,
    candidate.occurred_at
  FROM candidates AS candidate
  ON CONFLICT ("id") DO NOTHING
  RETURNING "id", "entityId"
),
cleared AS (
  UPDATE "Record" AS record
  SET "data" = (record."data"::jsonb - 'resolution')::text
  FROM candidates AS candidate
  WHERE record."id" = candidate."id"
    AND (
      candidate.comment_id IN (SELECT inserted."id" FROM inserted)
      OR EXISTS (
        SELECT 1
        FROM "Comment" AS comment
        WHERE comment."id" = candidate.comment_id
          AND comment."entityType" = 'Ticket'
          AND comment."entityId" = candidate."id"
      )
    )
  RETURNING record."id"
)
SELECT
  (SELECT count(*) FROM candidates) AS candidates,
  (SELECT count(*) FROM inserted) AS inserted,
  (SELECT count(*) FROM cleared) AS cleared;

WITH deleted_field AS (
  DELETE FROM "FieldDef" AS field
  USING "EntityDef" AS entity
  WHERE field."entityId" = entity."id"
    AND entity."name" = 'Ticket'
    AND field."name" = 'resolution'
  RETURNING field."id"
)
SELECT count(*) AS deleted_resolution_fields FROM deleted_field;

COMMIT;
