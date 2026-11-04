import { currentTenantId } from '../../common/tenant';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { toJsonString } from '../../common/utils';
import {
  SEED_COURSES,
  SEED_QUESTIONS,
  SEED_SCENARIOS,
  SEED_POSTS,
  BADGES,
} from './training-content';

/**
 * 题库内置种子只写入一次的标记键。
 * 存在该 Setting 时启动不再自动补题，管理员删空题库后不会被回灌。
 */
const QUESTION_SEED_FLAG = 'training.seed.questions';

/**
 * 培训学院种子数据：模块启动时幂等写入内置课程 / 题库 / 场景 / 社区帖。
 * 已有同 slug 内容时跳过，不覆盖管理员在页面上的修改。
 */
@Injectable()
export class TrainingSeedService implements OnModuleInit {
  private readonly logger = new Logger(TrainingSeedService.name);

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    // 产品默认不携带任何展示内容（课程/题库/考试/社区帖）。
    // 需要演示数据时显式设置 SEED_DEMO_DATA=true。
    if (process.env.SEED_DEMO_DATA !== 'true') return;
    try {
      await this.seed();
    } catch (err) {
      this.logger.error(`培训学院种子数据初始化失败: ${err}`);
    }
  }

  async seed() {
    const admin = await this.prisma.user.findFirst({
      where: { roles: { some: { role: { name: 'admin' } } } },
      select: { id: true },
    });
    const adminId = admin?.id ?? null;

    // ── 课程 + 课时 ──
    for (const [index, course] of SEED_COURSES.entries()) {
      const existing = await this.prisma.trainingCourse.findFirst({
        where: { slug: course.slug },
        select: { id: true },
      });
      if (existing) continue;
      const created = await this.prisma.trainingCourse.create({
        data: {
          slug: course.slug,
          title: course.title,
          summary: course.summary,
          category: course.category,
          level: course.level,
          skills: toJsonString(course.skills),
          objectives: toJsonString(course.objectives),
          icon: course.icon,
          color: course.color,
          sortOrder: index,
          status: 'published',
          createdById: adminId,
        },
      });
      for (const [li, lesson] of course.lessons.entries()) {
        await this.prisma.trainingLesson.create({
          data: {
            courseId: created.id,
            title: lesson.title,
            summary: lesson.summary,
            content: lesson.content,
            kind: lesson.kind,
            durationMin: lesson.durationMin,
            xpReward: lesson.xpReward,
            sortOrder: li,
            status: 'published',
            sourceType: 'local',
          },
        });
      }
    }

    // ── 题库（approved 可直接用于练习/考试）──
    // 只种一次：写入后打标记，管理员清空题库后重启服务不会再被灌回来。
    // （旧逻辑是「表里没题就种」，清空后一重启就复活，等于清不掉。）
    const questionSeeded = await this.prisma.setting.findFirst({
      where: { key: QUESTION_SEED_FLAG },
      select: { key: true },
    });
    if (!questionSeeded) {
      const questionCount = await this.prisma.trainingQuestion.count({
        where: { sourceType: 'manual' },
      });
      if (questionCount === 0) {
        for (const q of SEED_QUESTIONS) {
          await this.prisma.trainingQuestion.create({
            data: {
              type: q.type,
              stem: q.stem,
              options: toJsonString(q.options),
              answer: q.answer,
              explanation: q.explanation,
              difficulty: q.difficulty,
              skillTag: q.skillTag,
              status: 'approved',
              sourceType: 'manual',
              createdById: adminId,
              reviewedById: adminId,
              reviewedAt: new Date(),
            },
          });
        }
      }
      await this.prisma.setting
        .create({ data: { key: QUESTION_SEED_FLAG, value: '1', type: 'string' } })
        .catch(() => undefined);
    }

    // ── 实战场景 ──
    for (const [index, s] of SEED_SCENARIOS.entries()) {
      const existing = await this.prisma.trainingScenario.findFirst({
        where: { slug: s.slug },
        select: { id: true },
      });
      if (existing) continue;
      await this.prisma.trainingScenario.create({
        data: {
          slug: s.slug,
          title: s.title,
          intro: s.intro,
          difficulty: s.difficulty,
          customerName: s.customerName,
          customerRole: s.customerRole,
          customerMood: s.customerMood,
          skillFocus: toJsonString(s.skillFocus),
          stages: toJsonString(s.stages),
          sortOrder: index,
          status: 'published',
        },
      });
    }

    // ── 认证考试 ──
    const examCount = await this.prisma.trainingExam.count();
    if (examCount === 0) {
      const approved = await this.prisma.trainingQuestion.findMany({
        where: { status: 'approved' },
        select: { id: true, difficulty: true },
        orderBy: { createdAt: 'asc' },
      });
      const pick = (level: number, n: number) =>
        approved.filter((q) => q.difficulty <= level).slice(0, n).map((q) => q.id);
      await this.prisma.trainingExam.create({
        data: {
          title: '客服新人转正认证',
          description: '覆盖服务礼仪、沟通话术、工单规范三大模块，通过后获得转正资格。',
          passScore: 60,
          durationMin: 20,
          questionIds: toJsonString(pick(1, 10)),
          level: 1,
          status: 'published',
          createdById: adminId,
        },
      });
      await this.prisma.trainingExam.create({
        data: {
          title: '中级服务技能认证',
          description: '聚焦需求诊断、情绪安抚与投诉处理实战能力，是晋升资深客服的必考项。',
          passScore: 75,
          durationMin: 25,
          questionIds: toJsonString(pick(2, 12)),
          level: 2,
          status: 'published',
          createdById: adminId,
        },
      });
      await this.prisma.trainingExam.create({
        data: {
          title: '高级服务专家认证',
          description: '覆盖数据分析、NPS、高危工单与知识运营，面向专家坐席与储备干部选拔。',
          passScore: 80,
          durationMin: 25,
          questionIds: toJsonString(pick(3, 14)),
          level: 3,
          status: 'published',
          createdById: adminId,
        },
      });
    }

    // ── 社区种子帖 ──
    const postCount = await this.prisma.trainingPost.count();
    if (postCount === 0 && adminId) {
      const adminUser = await this.prisma.user.findUnique({
        where: { id: adminId },
        select: { firstName: true, lastName: true },
      });
      const authorName = [adminUser?.lastName, adminUser?.firstName]
        .filter(Boolean)
        .join('') || '管理员';
      for (const [pi, p] of SEED_POSTS.entries()) {
        const post = await this.prisma.trainingPost.create({
          data: {
            userId: adminId,
            authorName,
            topic: p.topic,
            title: p.title,
            body: p.body,
            pinned: p.pinned,
            likeCount: p.pinned ? 3 : 0,
            likedBy: p.pinned ? toJsonString(adminId ? [adminId] : []) : '[]',
          },
        });
        for (const [ci, body] of p.comments.entries()) {
          await this.prisma.trainingComment.create({
            data: {
              postId: post.id,
              userId: adminId,
              authorName,
              body,
            },
          });
          void ci;
          void pi;
        }
      }
    }

    // ── 徽章定义存入 Setting（兼容旧版前端） ──
    await this.prisma.setting.upsert({
      where: { tenantId_key: { tenantId: currentTenantId(), key: 'training.badges' } },
      create: { key: 'training.badges', value: toJsonString(BADGES), type: 'json' },
      update: { value: toJsonString(BADGES), type: 'json' },
    });

    // ── 内置徽章落到 TrainingBadge 表（成就墙与管理端都读这张表） ──
    await ensureBadgeCatalog(this.prisma);

    this.logger.log('培训学院种子数据就绪。');
  }
}

/** 徽章等级对应的默认颜色 */
const BADGE_TIER_COLOR: Record<string, string> = {
  bronze: '#cd7f32',
  silver: '#8c8c8c',
  gold: '#faad14',
};

/**
 * 把内置徽章定义幂等写入 TrainingBadge。
 *
 * 徽章曾经只存在于代码常量与 Setting 里，TrainingBadge 表一直是空的：
 * 管理端「成就徽章」读表 → 空列表；学员成就墙读常量 → 有列表但改不动。
 * 现在统一以表为准，缺哪个 key 就补哪个，已存在的不覆盖（管理员改过的名称 / 颜色 / 图标要保留）。
 */
export async function ensureBadgeCatalog(prisma: PrismaService): Promise<void> {
  const existing = await prisma.trainingBadge.findMany({ select: { key: true } });
  const keys = new Set(existing.map((b) => b.key));
  const missing = BADGES.map((badge, index) => ({ badge, index })).filter(({ badge }) => !keys.has(badge.key));
  if (missing.length === 0) return;
  for (const { badge, index } of missing) {
    await prisma.trainingBadge.create({
      data: {
        key: badge.key,
        name: badge.name,
        description: badge.desc,
        icon: '',
        color: BADGE_TIER_COLOR[badge.tier] ?? '#faad14',
        status: 'published',
        sortOrder: index,
      },
    });
  }
}
