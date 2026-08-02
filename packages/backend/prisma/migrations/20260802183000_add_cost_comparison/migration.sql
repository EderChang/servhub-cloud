CREATE TABLE "CostComparisonSetting" (
    "id" TEXT NOT NULL PRIMARY KEY DEFAULT 'default',
    "headcount" INTEGER NOT NULL DEFAULT 10,
    "monthlyPayDays" REAL NOT NULL DEFAULT 21.75,
    "dailyWorkHours" REAL NOT NULL DEFAULT 8,
    "scheduleFactor" REAL NOT NULL DEFAULT 1.2,
    "annualAttritionRate" REAL NOT NULL DEFAULT 20,
    "outsourcedMonthlyFee" REAL NOT NULL DEFAULT 6500,
    "fixedSalary" REAL NOT NULL DEFAULT 4500,
    "socialInsuranceHousingFund" REAL NOT NULL DEFAULT 1350,
    "employeeBenefits" REAL NOT NULL DEFAULT 500,
    "annualBonusAllocation" REAL NOT NULL DEFAULT 375,
    "recruitmentAllocation" REAL NOT NULL DEFAULT 125,
    "trainingAllocation" REAL NOT NULL DEFAULT 80,
    "managementAllocation" REAL NOT NULL DEFAULT 200,
    "computerEquipment" REAL NOT NULL DEFAULT 150,
    "systemCrmFee" REAL NOT NULL DEFAULT 100,
    "phoneSupplies" REAL NOT NULL DEFAULT 50,
    "workstationRent" REAL NOT NULL DEFAULT 300,
    "utilitiesProperty" REAL NOT NULL DEFAULT 80,
    "outsourcedServiceFee" REAL NOT NULL DEFAULT 6500,
    "foodAccommodationSubsidy" REAL NOT NULL DEFAULT 0,
    "outsourceCoordinationManagement" REAL NOT NULL DEFAULT 150,
    "outsourceFacilitySystemSupport" REAL NOT NULL DEFAULT 100,
    "customCategories" TEXT NOT NULL DEFAULT '[]',
    "qualitativeComparison" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL
);

CREATE TABLE "CostComparisonRun" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "headcount" INTEGER NOT NULL,
    "paramsSnapshot" TEXT NOT NULL,
    "periodYear" INTEGER NOT NULL,
    "periodMonth" TEXT NOT NULL,
    "label" TEXT,
    "notes" TEXT,
    "selfPerCapita" REAL NOT NULL,
    "selfMonthlyTotal" REAL NOT NULL,
    "selfAnnualTotal" REAL NOT NULL,
    "outsourcePerCapita" REAL NOT NULL,
    "outsourceMonthlyTotal" REAL NOT NULL,
    "outsourceAnnualTotal" REAL NOT NULL,
    "diffPerCapita" REAL NOT NULL,
    "diffMonthlyTotal" REAL NOT NULL,
    "diffAnnualTotal" REAL NOT NULL,
    "diffRate" REAL NOT NULL,
    "conclusion" TEXT NOT NULL,
    "result" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "CostComparisonRun_createdAt_idx" ON "CostComparisonRun"("createdAt");
CREATE INDEX "CostComparisonRun_createdById_idx" ON "CostComparisonRun"("createdById");
CREATE INDEX "CostComparisonRun_periodYear_periodMonth_idx" ON "CostComparisonRun"("periodYear", "periodMonth");

INSERT OR IGNORE INTO "RolePermission" ("id", "roleId", "entity", "action", "scope")
SELECT
    lower(hex(randomblob(16))),
    role."id",
    'CostComparison',
    'read',
    role."dataScope"
FROM "Role" AS role;
