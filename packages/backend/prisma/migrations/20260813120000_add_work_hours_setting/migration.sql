CREATE TABLE "WorkHoursSetting" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "workdays" TEXT NOT NULL DEFAULT '[1,2,3,4,5]',
    "dailyStartTime" TEXT NOT NULL DEFAULT '09:00',
    "dailyEndTime" TEXT NOT NULL DEFAULT '18:00',
    "breakMinutes" INTEGER NOT NULL DEFAULT 0,
    "holidays" TEXT NOT NULL DEFAULT '[]',
    "extraWorkdays" TEXT NOT NULL DEFAULT '[]',
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Shanghai',
    "updatedAt" DATETIME NOT NULL
);
