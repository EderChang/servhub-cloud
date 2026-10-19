-- 项目每日覆盖服务时间新增休息模式：custom=自定义星期 / all=全覆盖 / rest1=六休一 / rest2=五休二
ALTER TABLE "HrmsProject" ADD COLUMN IF NOT EXISTS "coverageMode" TEXT NOT NULL DEFAULT 'custom';
ALTER TABLE "HrmsProject" ADD COLUMN IF NOT EXISTS "coverageRestDays" TEXT;

ALTER TABLE "ServiceProject" ADD COLUMN IF NOT EXISTS "coverageMode" TEXT NOT NULL DEFAULT 'custom';
ALTER TABLE "ServiceProject" ADD COLUMN IF NOT EXISTS "coverageRestDays" TEXT;
