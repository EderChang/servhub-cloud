CREATE TABLE "EmergencyLicenseRedemption" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "installationId" TEXT NOT NULL,
    "signingKeyId" TEXT NOT NULL,
    "redeemedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" DATETIME NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "EmergencyLicenseRedemption_installationId_redeemedAt_idx"
ON "EmergencyLicenseRedemption"("installationId", "redeemedAt");

CREATE TABLE "EmergencyLicenseAudit" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "installationId" TEXT NOT NULL,
    "licenseId" TEXT,
    "signingKeyId" TEXT,
    "outcome" TEXT NOT NULL,
    "reason" TEXT,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "EmergencyLicenseAudit_installationId_createdAt_idx"
ON "EmergencyLicenseAudit"("installationId", "createdAt");

CREATE INDEX "EmergencyLicenseAudit_outcome_createdAt_idx"
ON "EmergencyLicenseAudit"("outcome", "createdAt");
