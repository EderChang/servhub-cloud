-- Add a team-level owner while retaining the optional individual assignee.
ALTER TABLE "Record" ADD COLUMN "assignedTeamId" TEXT
  REFERENCES "Team"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "Record_assignedTeamId_idx" ON "Record"("assignedTeamId");

-- Upgrade the untouched seeded Ticket list layout to expose team ownership.
UPDATE "LayoutDef"
SET "panels" = '{"columns":[{"field":"ticketNumber","label":"工单号","width":120,"isLink":true},{"field":"subject","label":"主题","isLink":true},{"field":"status","label":"状态","width":100},{"field":"priority","label":"优先级","width":100},{"field":"assignedTeam","label":"负责团队","width":140},{"field":"assignedTo","label":"指派人员","width":140},{"field":"createdAt","label":"创建时间","width":160,"isSortable":true}]}'
WHERE "type" = 'list'
  AND "name" = '默认列表'
  AND "entityId" = (SELECT "id" FROM "EntityDef" WHERE "name" = 'Ticket');
