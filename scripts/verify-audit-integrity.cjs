#!/usr/bin/env node
/**
 * 审计日志哈希链完整性校验（等保二级：审计记录防篡改）
 * 用法：在 packages/backend 目录执行 `node ../../scripts/verify-audit-integrity.cjs`
 * 需要环境变量 DATABASE_URL（本地 SQLite: file:./dev.db）。
 */
const path = require('path');
const crypto = require('crypto');
const { PrismaClient } = require(path.join(__dirname, '..', 'node_modules', '@prisma/client'));

const prisma = new PrismaClient();

function computeHash(prevHash, record, createdAt) {
  const payload = JSON.stringify([
    prevHash,
    record.userId,
    record.actionType,
    record.route,
    record.target,
    record.metadata,
    record.ipAddress,
    record.userAgent,
    createdAt instanceof Date ? createdAt.toISOString() : String(createdAt),
  ]);
  return crypto.createHash('sha256').update(payload).digest('hex');
}

(async () => {
  const rows = await prisma.hrmsOperationAudit.findMany({
    where: { recordHash: { not: null }, chainSeq: { not: null } },
    orderBy: { chainSeq: 'asc' },
  });
  let expectedPrev = 'GENESIS';
  let broken = 0;
  let expectedSeq = 1;
  for (const row of rows) {
    if (row.chainSeq !== expectedSeq) {
      broken += 1;
      console.error(`[序号缺失/回退] ${row.id} chainSeq=${row.chainSeq} 期望=${expectedSeq}`);
    }
    expectedSeq = (row.chainSeq || 0) + 1;
    if (row.prevHash !== expectedPrev) {
      broken += 1;
      console.error(`[断链] ${row.id} createdAt=${row.createdAt.toISOString()} 期望 prevHash=${expectedPrev}，实际=${row.prevHash}`);
    }
    const recomputed = computeHash(row.prevHash, row, row.createdAt);
    if (recomputed !== row.recordHash) {
      broken += 1;
      console.error(`[篡改] ${row.id} createdAt=${row.createdAt.toISOString()} 记录内容与哈希不一致`);
    }
    expectedPrev = row.recordHash;
  }
  console.log(`校验记录 ${rows.length} 条，异常 ${broken} 条`);
  await prisma.$disconnect();
  process.exit(broken > 0 ? 1 : 0);
})().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(2);
});
