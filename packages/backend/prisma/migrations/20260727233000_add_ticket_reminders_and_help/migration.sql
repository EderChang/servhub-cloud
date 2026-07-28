CREATE TABLE "TicketReminderRule" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "eventType" TEXT NOT NULL DEFAULT 'ticket_created',
  "recipientType" TEXT NOT NULL,
  "teamIds" TEXT NOT NULL DEFAULT '[]',
  "userIds" TEXT NOT NULL DEFAULT '[]',
  "conditionMode" TEXT NOT NULL DEFAULT 'all',
  "conditions" TEXT NOT NULL DEFAULT '[]',
  "soundAttachmentId" TEXT,
  "toastTitle" TEXT NOT NULL DEFAULT '新工单',
  "toastMessage" TEXT NOT NULL DEFAULT '{name}',
  "isEnabled" BOOLEAN NOT NULL DEFAULT true,
  "createdById" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL
);

CREATE INDEX "TicketReminderRule_eventType_isEnabled_idx"
ON "TicketReminderRule"("eventType", "isEnabled");

CREATE TABLE "UserPresence" (
  "userId" TEXT NOT NULL PRIMARY KEY,
  "lastSeenAt" DATETIME NOT NULL,
  "currentPath" TEXT,
  "status" TEXT NOT NULL DEFAULT 'online',
  "updatedAt" DATETIME NOT NULL
);

CREATE INDEX "UserPresence_lastSeenAt_idx" ON "UserPresence"("lastSeenAt");
