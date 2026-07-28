ALTER TABLE "HrmsDataBinding"
ADD COLUMN "metricRole" TEXT NOT NULL DEFAULT 'combined';

ALTER TABLE "HrmsDataBinding"
ADD COLUMN "shopScope" TEXT NOT NULL DEFAULT 'all';
