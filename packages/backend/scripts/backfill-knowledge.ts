/**
 * 知识库 P0 回填脚本（幂等，可重复执行）
 *
 * 线上部署用的是 `prisma db push`（只同步表结构，不跑 migrations 里的 UPDATE），
 * 所以历史文档的 excerpt / searchText / tagsText 三个新列需要这个脚本补一次。
 *
 * 用法：
 *   cd packages/backend
 *   npm run kb:backfill              # 默认每批 200 条
 *   npm run kb:backfill -- --dry-run # 只看要处理多少条，不写库
 */
import { PrismaService } from '../src/prisma/prisma.service';
import {
  buildExcerpt,
  buildSearchText,
  buildTagsText,
} from '../src/modules/knowledge/knowledge.service';
import { fromJsonString } from '../src/common/utils';

const BATCH = 200;

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const prisma = new PrismaService();
  await prisma.$connect();

  const where = {
    OR: [{ searchText: '' }, { excerpt: '' }, { AND: [{ tags: { not: null } }, { tagsText: '' }] }],
  };

  const total = await prisma.knowledgeDoc.count({ where });
  console.log(`[kb:backfill] 待处理 ${total} 条${dryRun ? '（dry-run，不写库）' : ''}`);

  let cursor: string | undefined;
  let done = 0;
  let updated = 0;

  for (;;) {
    const rows = await prisma.knowledgeDoc.findMany({
      where,
      select: {
        id: true,
        title: true,
        content: true,
        category: true,
        tags: true,
        excerpt: true,
        tagsText: true,
        searchText: true,
      },
      orderBy: { id: 'asc' },
      take: BATCH,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
    });
    if (rows.length === 0) break;
    cursor = rows[rows.length - 1].id;
    done += rows.length;

    for (const row of rows) {
      const tags = row.tags ? fromJsonString<string[]>(row.tags, []) : [];
      const data: Record<string, string> = {};
      if (!row.excerpt) data.excerpt = buildExcerpt(row.content, undefined, 300);
      if (!row.searchText) {
        data.searchText = buildSearchText({
          title: row.title,
          content: row.content,
          category: row.category,
          tags,
        });
      }
      if (!row.tagsText && row.tags) data.tagsText = buildTagsText(tags);
      if (Object.keys(data).length === 0) continue;
      if (!dryRun) {
        await prisma.knowledgeDoc.update({ where: { id: row.id }, data });
      }
      updated += 1;
    }
    console.log(`[kb:backfill] 进度 ${done}/${total}，已更新 ${updated}`);
  }

  await prisma.$disconnect();
  console.log(`[kb:backfill] 完成：扫描 ${done} 条，更新 ${updated} 条`);
}

main().catch(async (error) => {
  console.error('[kb:backfill] 失败：', error);
  process.exit(1);
});
