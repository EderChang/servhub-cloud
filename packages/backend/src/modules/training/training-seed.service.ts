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
 * 培训学院种子数据：模块启动时幂等写入内置课程 / 题库 / 场景 / 社区帖。
 * 已有同 slug 内容时跳过，不覆盖管理员在页面上的修改。
 */
@Injectable()
export class TrainingSeedService implements OnModuleInit {
  private readonly logger = new Logger(TrainingSeedService.name);

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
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
      const existing = await this.prisma.trainingCourse.findUnique({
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

    // ── 实战场景 ──
    for (const [index, s] of SEED_SCENARIOS.entries()) {
      const existing = await this.prisma.trainingScenario.findUnique({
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

    // ── 徽章定义存入 Setting（前端成就页读取） ──
    await this.prisma.setting.upsert({
      where: { key: 'training.badges' },
      create: { key: 'training.badges', value: toJsonString(BADGES), type: 'json' },
      update: { value: toJsonString(BADGES), type: 'json' },
    });

    this.logger.log('培训学院种子数据就绪。');
  }
}
