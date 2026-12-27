import { randomInt } from 'crypto';
import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { fromJsonString, toJsonString } from '../../common/utils';
import { BADGES, PATH_GOALS, XP_LEVELS } from './training-content';
import { ensureBadgeCatalog } from './training-seed.service';
import { TrainingTaskService } from './training-task.service';
import { serviceProjectIdsOfUser } from './project-scope.util';
import { ApprovalService, type ApprovalLevel } from '../approval/approval.service';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator';

interface AuthUser {
  id: string;
  firstName?: string | null;
  lastName?: string | null;
}

/** 报名审批流程 code（审批中心 ApprovalFlow.code） */
const ENROLLMENT_FLOW_CODE = 'training_enrollment';
const ENROLLMENT_FLOW_NAME = '课程报名审批';

/** 安全解析 JSON 字符串数组：异常/历史数据不是数组时返回空数组，避免前端 map 渲染崩溃 */
function parseStringArray(value: string | null | undefined): string[] {
  const parsed = fromJsonString<unknown>(value, []);
  return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
}

@Injectable()
export class TrainingService {
  private readonly logger = new Logger(TrainingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly taskService: TrainingTaskService,
    private readonly approval: ApprovalService,
  ) {}

  // ──────────────────── 通用工具 ────────────────────

  /**
   * 学员可见范围：全体通用（projectId 为空）+ 自己所在项目。
   * 没有员工档案 / 未绑定项目时只看通用内容。
   * 显式传入 projectId 时按指定项目筛选：'shared' = 仅通用，其他值 = 指定项目。
   */
  private async visibleProjectScope(
    userId: string,
    projectId?: string,
  ): Promise<Record<string, unknown>> {
    // 显式指定项目时按项目筛选（'shared' = 仅全体通用）
    if (projectId === 'shared') return { projectId: null };
    if (projectId) return { projectId };
    // 员工档案存的是 HRMS 项目 ID，培训内容存的是服务项目 ID，必须先换算再比较
    const mine = await serviceProjectIdsOfUser(this.prisma, userId);
    if (mine.length === 0) return { projectId: null };
    return {
      OR: [
        { projectId: null },
        mine.length === 1 ? { projectId: mine[0] } : { projectId: { in: mine } },
      ],
    };
  }

  private levelOf(xp: number) {
    let current = XP_LEVELS[0];
    for (const lv of XP_LEVELS) if (xp >= lv.min) current = lv;
    const next = XP_LEVELS.find((lv) => lv.min > xp) ?? null;
    return {
      level: current.level,
      name: current.name,
      xp,
      nextLevel: next ? { name: next.name, min: next.min } : null,
    };
  }

  private async getXp(userId: string): Promise<number> {
    const logs = await this.prisma.trainingXpLog.aggregate({
      where: { userId },
      _sum: { amount: true },
    });
    return logs._sum.amount ?? 0;
  }

  private async grantXp(userId: string, amount: number, reason: string) {
    if (amount <= 0) return;
    await this.prisma.trainingXpLog.create({ data: { userId, amount, reason } });
  }

  private async grantBadge(userId: string, badgeKey: string): Promise<boolean> {
    // 先查再写：常见重复授予不再触发唯一约束异常
    // （Prisma 撞约束时即使被 catch 也会打 prisma:error 日志刷屏）。
    const existing = await this.prisma.trainingUserBadge.findUnique({
      where: { userId_badgeKey: { userId, badgeKey } },
      select: { id: true },
    });
    if (existing) return false; // 已拥有
    try {
      await this.prisma.trainingUserBadge.create({
        data: { userId, badgeKey },
      });
      return true; // 新获得
    } catch {
      // 极小概率：并发请求同时通过查重后撞唯一约束，视为已拥有
      return false;
    }
  }

  /** 按条件检查并发放徽章，返回本次新获得的徽章 key */
  private async checkBadges(userId: string): Promise<string[]> {
    const earned: string[] = [];
    const [lessonDone, attempts, examPassed, scenarioRecords, xp, posts] = await Promise.all([
      this.prisma.trainingLessonProgress.count({ where: { userId, done: true } }),
      this.prisma.trainingAttempt.findMany({
        where: { userId },
        select: { total: true, correct: true, kind: true, score: true, passed: true },
      }),
      this.prisma.trainingAttempt.findFirst({ where: { userId, kind: 'exam', passed: true } }),
      this.prisma.trainingScenarioRecord.findMany({ where: { userId }, select: { stars: true, scenarioId: true } }),
      this.getXp(userId),
      this.prisma.trainingPost.count({ where: { userId } }),
    ]);

    const newBadge = async (key: string, condition: boolean) => {
      if (condition && (await this.grantBadge(userId, key))) earned.push(key);
    };
    await newBadge('lesson1', lessonDone >= 1);
    await newBadge('lesson10', lessonDone >= 10);
    await newBadge('practice50', attempts.filter((a) => a.kind === 'practice').reduce((s, a) => s + a.total, 0) >= 50);
    await newBadge('perfect', attempts.some((a) => a.kind === 'practice' && a.total >= 5 && a.correct === a.total));
    await newBadge('exam', Boolean(examPassed));
    await newBadge('exam90', attempts.some((a) => a.kind === 'exam' && a.score >= 90));
    await newBadge('train3', scenarioRecords.some((r) => r.stars >= 3));
    const scenarioTotal = await this.prisma.trainingScenario.count({ where: { status: 'published' } });
    await newBadge(
      'trainall',
      scenarioTotal > 0
        && new Set(scenarioRecords.filter((r) => r.stars >= 2).map((r) => r.scenarioId)).size >= scenarioTotal,
    );
    await newBadge('xp500', xp >= 500);
    await newBadge('post', posts >= 1);
    await newBadge(
      'popular',
      (await this.prisma.trainingPost.findFirst({ where: { userId, likeCount: { gte: 10 } } })) != null,
    );
    await newBadge('course1', (await this.countFinishedCourses(userId)) >= 1);
    return earned;
  }

  private async countFinishedCourses(userId: string): Promise<number> {
    const grouped = await this.prisma.trainingLessonProgress.groupBy({
      by: ['courseId'],
      where: { userId, done: true },
    });
    let finished = 0;
    for (const g of grouped) {
      const total = await this.prisma.trainingLesson.count({ where: { courseId: g.courseId } });
      const done = await this.prisma.trainingLessonProgress.count({
        where: { userId, courseId: g.courseId, done: true },
      });
      if (total > 0 && done >= total) finished += 1;
    }
    return finished;
  }

  private normalizeAnswer(input: string): string {
    return (input ?? '').trim().replace(/\s+/g, '');
  }

  private isAnswerCorrect(type: string, answer: string, input: string): boolean {
    const a = this.normalizeAnswer(answer);
    const u = this.normalizeAnswer(input);
    if (type === 'fill') {
      if (a === u) return true;
      // 数值或包含式匹配
      if (a.length >= 2 && (u.includes(a) || a.includes(u))) return true;
      return false;
    }
    return a === u;
  }

  // ──────────────────── 工作台 ────────────────────

  async overview(user: AuthUser) {
    const userId = user.id;
    const [xp, badges, courseTotal, lessonDone, attempts, scenarioRecords, recentAttempts] =
      await Promise.all([
        this.getXp(userId),
        this.prisma.trainingUserBadge.findMany({ where: { userId }, select: { badgeKey: true, earnedAt: true } }),
        this.prisma.trainingCourse.count({ where: { status: 'published' } }),
        this.prisma.trainingLessonProgress.count({ where: { userId, done: true } }),
        this.prisma.trainingAttempt.findMany({ where: { userId } }),
        this.prisma.trainingScenarioRecord.findMany({ where: { userId } }),
        this.prisma.trainingAttempt.findMany({
          where: { userId },
          orderBy: { createdAt: 'desc' },
          take: 5,
          select: { id: true, kind: true, title: true, score: true, passed: true, createdAt: true },
        }),
      ]);
    const [lessonTotal, badgeTotal] = await Promise.all([
      this.prisma.trainingLesson.count({ where: { status: 'published' } }),
      this.prisma.trainingBadge.count({ where: { status: 'published' } }),
    ]);
    const examAttempts = attempts.filter((a) => a.kind === 'exam');
    const practiceAttempts = attempts.filter((a) => a.kind === 'practice');
    return {
      level: this.levelOf(xp),
      badges: badges.map((b) => b.badgeKey),
      badgeCount: badges.length,
      badgeTotal: badgeTotal || BADGES.length,
      stats: {
        courseTotal,
        lessonDone,
        lessonTotal,
        practiceCount: practiceAttempts.length,
        practiceCorrectRate: (() => {
          const total = practiceAttempts.reduce((s, a) => s + a.total, 0);
          const correct = practiceAttempts.reduce((s, a) => s + a.correct, 0);
          return total > 0 ? Math.round((correct / total) * 100) : 0;
        })(),
        examCount: examAttempts.length,
        examPassed: examAttempts.filter((a) => a.passed).length,
        bestExamScore: examAttempts.reduce((m, a) => Math.max(m, a.score), 0),
        scenarioCount: scenarioRecords.length,
        avgStars: scenarioRecords.length
          ? Number((scenarioRecords.reduce((s, r) => s + r.stars, 0) / scenarioRecords.length).toFixed(1))
          : 0,
      },
      recentAttempts,
      pathGoals: PATH_GOALS,
    };
  }

  // ──────────────────── 课程 ────────────────────

  /**
   * 判断学员对某门课是否已获准学习。
   * 规则：
   * - 不需要报名的课程（enrollmentMode=closed 表示不开放报名，但课程本身仍可学）→ 直接可学
   * - 自由报名（open）：报名即通过
   * - 需审核（requireApproval）：状态为 approved 才可学
   * 课程本身对所有人员可见，是否能学由报名状态决定。
   */
  private async canLearnCourse(
    userId: string,
    courseId: string,
    requireApproval: boolean,
  ): Promise<{ allowed: boolean; status: string | null }> {
    if (!requireApproval) return { allowed: true, status: null };
    const enrollment = await this.prisma.trainingEnrollment.findUnique({
      where: { userId_courseId: { userId, courseId } },
      select: { status: true },
    });
    if (!enrollment) return { allowed: false, status: null };
    return { allowed: enrollment.status === 'approved', status: enrollment.status };
  }

  /** 学员报名课程 */
  async enrollCourse(user: AuthUser, courseId: string, note?: string) {
    const course = await this.prisma.trainingCourse.findFirst({
      where: { status: 'published', AND: [{ OR: [{ id: courseId }, { slug: courseId }] }] },
      select: {
        id: true, title: true, enrollmentMode: true, requireApproval: true,
        maxEnrollments: true, enrolledCount: true,
      },
    });
    if (!course) throw new NotFoundException('课程不存在');
    if (course.enrollmentMode === 'closed') {
      throw new BadRequestException('该课程当前未开放报名');
    }
    if (
      course.maxEnrollments != null
      && course.enrolledCount >= course.maxEnrollments
    ) {
      throw new BadRequestException('该课程报名人数已满');
    }

    const existing = await this.prisma.trainingEnrollment.findUnique({
      where: { userId_courseId: { userId: user.id, courseId: course.id } },
    });
    if (existing && existing.status !== 'cancelled' && existing.status !== 'rejected') {
      return { status: existing.status, message: '你已报名该课程' };
    }

    // 需审核：先落 pending 记录，再提交审批中心流转（审批结果由 approval-effects 回写）
    if (course.requireApproval) {
      const enrollmentId = existing?.id
        ?? (
          await this.prisma.trainingEnrollment.create({
            data: {
              courseId: course.id,
              userId: user.id,
              userName: `${user.lastName ?? ''}${user.firstName ?? ''}`.trim() || user.id,
              status: 'pending',
              note: note?.trim() ?? '',
            },
          })
        ).id;
      if (existing) {
        await this.prisma.trainingEnrollment.update({
          where: { id: existing.id },
          data: { status: 'pending', note: note?.trim() ?? '', reviewedAt: null, reviewedById: null, reviewNote: null, updatedAt: new Date() },
        });
      }

      const flowCode = await this.ensureEnrollmentFlow();
      if (!flowCode) {
        // 没有可用审批人：退化为自动通过（与请假审批同一策略）
        await this.prisma.trainingEnrollment.update({
          where: { id: enrollmentId },
          data: { status: 'approved', reviewedAt: new Date(), reviewNote: '无可用审批人，自动通过' },
        });
        await this.prisma.trainingCourse.update({
          where: { id: course.id },
          data: { enrolledCount: { increment: 1 } },
        });
        return { status: 'approved', message: '报名成功，可以开始学习了' };
      }

      const userName = `${user.lastName ?? ''}${user.firstName ?? ''}`.trim() || user.id;
      const instance = await this.approval.submitApproval(
        {
          flowId: flowCode,
          title: `${userName} 报名「${course.title}」的审批`,
          content: [
            `课程：${course.title}`,
            note?.trim() ? `留言：${note.trim()}` : '',
            '来源：培训学院 · 课程报名',
          ].filter(Boolean).join('\n'),
          bizType: 'training_enrollment',
          bizId: enrollmentId,
        },
        user as unknown as AuthenticatedUser,
      );
      await this.prisma.trainingEnrollment.update({
        where: { id: enrollmentId },
        data: { approvalId: instance.id },
      });
      return { status: 'pending', message: '报名已提交，进入审批流程，审核通过后即可开始学习' };
    }

    // 自由报名：报名即通过
    if (existing) {
      await this.prisma.trainingEnrollment.update({
        where: { id: existing.id },
        data: { status: 'approved', enrolledAt: new Date(), note: note?.trim() ?? '', updatedAt: new Date() },
      });
    } else {
      await this.prisma.trainingEnrollment.create({
        data: {
          courseId: course.id,
          userId: user.id,
          userName: `${user.lastName ?? ''}${user.firstName ?? ''}`.trim() || user.id,
          status: 'approved',
          note: note?.trim() ?? '',
        },
      });
    }
    await this.prisma.trainingCourse.update({
      where: { id: course.id },
      data: { enrolledCount: { increment: 1 } },
    });
    return { status: 'approved', message: '报名成功，可以开始学习了' };
  }

  /**
   * 确保存在「课程报名审批」流程定义（与请假审批同一套策略：部门负责人 → 管理员兜底）。
   * 返回流程 code；没有可用审批人时返回 null。
   */
  private async ensureEnrollmentFlow(): Promise<string | null> {
    const exists = await this.prisma.approvalFlow.findFirst({
      where: { code: ENROLLMENT_FLOW_CODE },
    });
    if (exists && !exists.deletedAt) return exists.code;

    const admins = await this.prisma.userRole.findMany({
      where: { role: { name: 'admin' } },
      select: { userId: true },
      take: 3,
    });
    const approverIds = admins.map((item) => item.userId);
    if (!approverIds.length) return null;

    const { currentTenantId } = await import('../../common/tenant');
    const levels: ApprovalLevel[] = [
      { level: 1, name: '报名审核', approverType: 'user', approverIds },
    ];
    await this.prisma.approvalFlow.upsert({
      where: { tenantId_code: { tenantId: currentTenantId(), code: ENROLLMENT_FLOW_CODE } },
      create: {
        code: ENROLLMENT_FLOW_CODE,
        name: ENROLLMENT_FLOW_NAME,
        description: '培训学院课程报名审核（报名需审核的课程自动进入该流程）',
        config: toJsonString(levels),
      },
      update: { deletedAt: null, isActive: true, config: toJsonString(levels) },
    });
    return ENROLLMENT_FLOW_CODE;
  }

  /** 取消报名 */
  async cancelEnrollment(user: AuthUser, courseId: string) {
    const enrollment = await this.prisma.trainingEnrollment.findUnique({
      where: { userId_courseId: { userId: user.id, courseId } },
    });
    if (!enrollment) throw new NotFoundException('尚未报名该课程');
    if (enrollment.status === 'cancelled') return { status: 'cancelled' };
    const wasApproved = enrollment.status === 'approved';
    if (enrollment.approvalId && enrollment.status === 'pending') {
      // 同步撤销审批中心里还在流转的实例
      try {
        await this.approval.cancel(enrollment.approvalId, user as unknown as AuthenticatedUser);
      } catch (error) {
        this.logger.warn(`撤销报名审批失败：${(error as Error).message}`);
      }
    }
    await this.prisma.trainingEnrollment.update({
      where: { id: enrollment.id },
      data: { status: 'cancelled', updatedAt: new Date() },
    });
    if (wasApproved) {
      await this.prisma.trainingCourse.update({
        where: { id: courseId },
        data: { enrolledCount: { decrement: 1 } },
      });
    }
    return { status: 'cancelled' };
  }

  /** 我的报名列表 */
  async myEnrollments(user: AuthUser) {
    const rows = await this.prisma.trainingEnrollment.findMany({
      where: { userId: user.id },
      orderBy: { updatedAt: 'desc' },
    });
    const courseIds = [...new Set(rows.map((r) => r.courseId))];
    const courses = await this.prisma.trainingCourse.findMany({
      where: { id: { in: courseIds } },
      select: { id: true, title: true, icon: true, color: true, category: true, level: true },
    });
    const map = new Map(courses.map((c) => [c.id, c]));
    return rows.map((r) => ({
      id: r.id,
      courseId: r.courseId,
      status: r.status,
      note: r.note,
      reviewNote: r.reviewNote,
      enrolledAt: r.enrolledAt,
      course: map.get(r.courseId) ?? null,
    }));
  }

  async listCourses(user: AuthUser) {
    // 课程对所有人员可见（不分项目），能否学习由报名状态决定
    const courses = await this.prisma.trainingCourse.findMany({
      where: { status: 'published' },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      include: { lessons: { where: { status: 'published' }, select: { id: true }, orderBy: { sortOrder: 'asc' } } },
    });
    const progress = await this.prisma.trainingLessonProgress.findMany({
      where: { userId: user.id, done: true },
      select: { courseId: true, lessonId: true },
    });
    const doneByCourse = new Map<string, Set<string>>();
    for (const p of progress) {
      if (!doneByCourse.has(p.courseId)) doneByCourse.set(p.courseId, new Set());
      doneByCourse.get(p.courseId)!.add(p.lessonId);
    }
    const enrollments = await this.prisma.trainingEnrollment.findMany({
      where: { userId: user.id },
      select: { courseId: true, status: true },
    });
    const enrollMap = new Map(enrollments.map((e) => [e.courseId, e.status]));
    return courses.map((c) => {
      const done = doneByCourse.get(c.id);
      const doneCount = done ? c.lessons.filter((l) => done.has(l.id)).length : 0;
      const enrollmentStatus = enrollMap.get(c.id) ?? null;
      const requireApproval = c.requireApproval;
      const canLearn = !requireApproval
        || enrollmentStatus === 'approved';
      return {
        id: c.id,
        projectId: c.projectId,
        slug: c.slug,
        title: c.title,
        summary: c.summary,
        category: c.category,
        level: c.level,
        skills: parseStringArray(c.skills),
        icon: c.icon,
        color: c.color,
        coverAttachmentId: c.coverAttachmentId,
        coverCrop: c.coverCrop ? fromJsonString<Record<string, number>>(c.coverCrop, {}) : null,
        enrollmentMode: c.enrollmentMode,
        requireApproval,
        enrolledCount: c.enrolledCount,
        maxEnrollments: c.maxEnrollments,
        enrollmentStatus,
        canLearn,
        lessonTotal: c.lessons.length,
        lessonDone: doneCount,
        finished: c.lessons.length > 0 && doneCount >= c.lessons.length,
        totalMinutes: 0,
      };
    });
  }

  async courseDetail(user: AuthUser, courseId: string) {
    // 课程对所有人员可见；能否学习取决于报名状态
    const course = await this.prisma.trainingCourse.findFirst({
      where: {
        status: 'published',
        AND: [{ OR: [{ id: courseId }, { slug: courseId }] }],
      },
      include: {
        lessons: { where: { status: 'published' }, orderBy: { sortOrder: 'asc' } },
      },
    });
    if (!course) throw new NotFoundException('课程不存在');
    const enrollment = await this.prisma.trainingEnrollment.findUnique({
      where: { userId_courseId: { userId: user.id, courseId: course.id } },
      select: { status: true },
    });
    const enrollmentStatus = enrollment?.status ?? null;
    const canLearn = !course.requireApproval || enrollmentStatus === 'approved';
    const progress = await this.prisma.trainingLessonProgress.findMany({
      where: { userId: user.id, courseId: course.id },
    });
    const progressMap = new Map(progress.map((p) => [p.lessonId, p]));
    return {
      id: course.id,
      slug: course.slug,
      title: course.title,
      summary: course.summary,
      category: course.category,
      level: course.level,
      skills: parseStringArray(course.skills),
      objectives: parseStringArray(course.objectives),
      icon: course.icon,
      color: course.color,
      coverAttachmentId: course.coverAttachmentId,
      coverCrop: course.coverCrop ? fromJsonString<Record<string, number>>(course.coverCrop, {}) : null,
      enrollmentMode: course.enrollmentMode,
      requireApproval: course.requireApproval,
      enrolledCount: course.enrolledCount,
      maxEnrollments: course.maxEnrollments,
      enrollmentStatus,
      canLearn,
      lessons: course.lessons.map((l) => ({
        id: l.id,
        title: l.title,
        summary: l.summary,
        content: l.content,
        kind: l.kind,
        videoSource: l.videoSource,
        videoUrl: l.videoUrl ?? null,
        videoPoster: l.videoPoster ?? null,
        hasVideo: Boolean(l.videoUrl) || l.videoSource === 'api',
        durationMin: l.durationMin,
        xpReward: l.xpReward,
        done: progressMap.get(l.id)?.done ?? false,
        note: progressMap.get(l.id)?.note ?? null,
        durationSec: progressMap.get(l.id)?.durationSec ?? 0,
      })),
      finished:
        course.lessons.length > 0
        && course.lessons.every((l) => progressMap.get(l.id)?.done),
    };
  }

  async completeLesson(user: AuthUser, lessonId: string, note?: string, durationSec?: number) {
    const lesson = await this.prisma.trainingLesson.findUnique({
      where: { id: lessonId },
      include: { course: { select: { id: true, title: true } } },
    });
    if (!lesson) throw new NotFoundException('课时不存在');
    const extraSec = Math.min(Math.max(Math.floor(durationSec ?? 0), 0), 7200);
    const existing = await this.prisma.trainingLessonProgress.findUnique({
      where: { userId_lessonId: { userId: user.id, lessonId } },
    });
    if (existing?.done) {
      // 已完成仍允许补记学习时长
      if (extraSec > 0) {
        await this.prisma.trainingLessonProgress.update({
          where: { id: existing.id },
          data: { durationSec: { increment: extraSec } },
        });
      }
      return { alreadyDone: true, xpGained: 0, newBadges: [] as string[] };
    }
    await this.prisma.trainingLessonProgress.upsert({
      where: { userId_lessonId: { userId: user.id, lessonId } },
      create: {
        userId: user.id,
        lessonId,
        courseId: lesson.courseId,
        done: true,
        note: note ?? null,
        durationSec: extraSec,
        completedAt: new Date(),
      },
      update: {
        done: true,
        note: note ?? undefined,
        durationSec: { increment: extraSec },
        completedAt: new Date(),
      },
    });
    await this.grantXp(user.id, lesson.xpReward, `完成课时「${lesson.title}」`);
    const newBadges = await this.checkBadges(user.id);
    void this.taskService.syncCourseLessonDone(user.id, lesson.courseId);
    return { alreadyDone: false, xpGained: lesson.xpReward, newBadges };
  }

  /** 学习时长达标心跳：前端每 30 秒上报一次增量，服务端累计（单次上限 5 分钟防刷） */
  async addLessonTime(user: AuthUser, lessonId: string, deltaSec: number) {
    const sec = Math.min(Math.max(Math.floor(deltaSec ?? 0), 0), 300);
    if (sec <= 0) return { durationSec: 0 };
    const lesson = await this.prisma.trainingLesson.findUnique({ where: { id: lessonId } });
    if (!lesson) throw new NotFoundException('课时不存在');
    const progress = await this.prisma.trainingLessonProgress.upsert({
      where: { userId_lessonId: { userId: user.id, lessonId } },
      create: {
        userId: user.id,
        lessonId,
        courseId: lesson.courseId,
        durationSec: sec,
      },
      update: { durationSec: { increment: sec } },
    });
    return { durationSec: progress.durationSec };
  }

  // ──────────────────── 练习 ────────────────────

  async practiceQuestions(user: AuthUser, query: { courseId?: string; skillTag?: string; limit?: number; projectId?: string }) {
    const limit = Math.min(Math.max(query.limit ?? 10, 1), 30);
    const scope = await this.visibleProjectScope(user.id, query.projectId);
    const conditions: Record<string, unknown>[] = [scope];
    if (query.skillTag) conditions.push({ skillTag: query.skillTag });
    if (query.courseId) {
      const course = await this.prisma.trainingCourse.findFirst({
        where: { OR: [{ id: query.courseId }, { slug: query.courseId }] },
        select: { skills: true, lessons: { select: { id: true } } },
      });
      if (!course) throw new NotFoundException('课程不存在');
      const skills = parseStringArray(course.skills);
      // 课程练习优先在「课程能力标签 + 通用题」里轮换，抽不到再退化为题目全集
      if (skills.length) {
        const rows = await this.pickRotationQuestions(
          user.id,
          { status: 'approved', AND: [...conditions, { OR: [{ skillTag: { in: skills } }, { skillTag: '通用' }] }] },
          limit,
        );
        if (rows.length) return rows.map((q) => this.toClientQuestion(q));
      }
    }
    const rows = await this.pickRotationQuestions(
      user.id,
      { status: 'approved', AND: conditions },
      limit,
    );
    return rows.map((q) => this.toClientQuestion(q));
  }

  /**
   * 按题库轮换抽题。
   *
   * 旧写法是「按更新时间取最新 N 条再打乱」，所以每次进来都是同一批题，只是顺序变了。
   * 现在：先在**没做过的题**里随机抽；凑不够再按「最久没做」的顺序补（LRU），
   * 于是整个题库会一轮一轮覆盖过去，轮完一轮才重新从头开始。
   */
  private async pickRotationQuestions(
    userId: string,
    where: Record<string, unknown>,
    limit: number,
  ) {
    // 只取 ID，题库上千条也不会有性能问题
    const pool = await this.prisma.trainingQuestion.findMany({ where, select: { id: true } });
    if (pool.length === 0) return [];
    const ids = pool.map((q) => q.id);
    if (ids.length <= limit) {
      const rows = await this.prisma.trainingQuestion.findMany({ where: { id: { in: ids } } });
      return this.shuffle(rows);
    }

    const seenAt = await this.practicedAtMap(userId);
    const unseen: string[] = [];
    const seen: Array<{ id: string; at: number }> = [];
    for (const id of ids) {
      const at = seenAt.get(id);
      if (at === undefined) unseen.push(id);
      else seen.push({ id, at });
    }

    const picked = this.shuffle(unseen).slice(0, limit);
    if (picked.length < limit) {
      seen.sort((a, b) => a.at - b.at); // 最久没做的优先
      picked.push(...seen.slice(0, limit - picked.length).map((s) => s.id));
    }

    const rows = await this.prisma.trainingQuestion.findMany({ where: { id: { in: picked } } });
    const rowMap = new Map(rows.map((r) => [r.id, r]));
    const ordered = picked.flatMap((id) => {
      const row = rowMap.get(id);
      return row ? [row] : [];
    });
    return this.shuffle(ordered);
  }

  /** 最近若干次练习里，每道题最后一次出现的时间（毫秒），供轮换排序使用 */
  private async practicedAtMap(userId: string): Promise<Map<string, number>> {
    const attempts = await this.prisma.trainingAttempt.findMany({
      where: { userId, kind: 'practice' },
      orderBy: { createdAt: 'desc' },
      take: 500,
      select: { answers: true, createdAt: true },
    });
    const map = new Map<string, number>();
    for (const attempt of attempts) {
      const ts = attempt.createdAt.getTime();
      const details = fromJsonString<Array<{ questionId?: string }>>(attempt.answers, []);
      for (const detail of details) {
        const qid = detail?.questionId;
        if (!qid) continue;
        const prev = map.get(qid);
        if (prev === undefined || ts > prev) map.set(qid, ts);
      }
    }
    return map;
  }

  private shuffle<T>(arr: T[]): T[] {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = randomInt(0, i + 1);
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  private toClientQuestion(q: { id: string; type: string; stem: string; options: string; projectId?: string | null }) {
    return {
      id: q.id,
      type: q.type,
      stem: q.stem,
      projectId: q.projectId ?? null,
      options: fromJsonString<Array<{ key: string; text: string }>>(q.options, []),
    };
  }

  async submitPractice(
    user: AuthUser,
    body: { title?: string; skillTags?: string[]; answers: Array<{ questionId: string; answer: string }> },
  ) {
    if (!body.answers?.length) throw new BadRequestException('没有可提交的答案');
    const ids = body.answers.map((a) => a.questionId);
    const questions = await this.prisma.trainingQuestion.findMany({ where: { id: { in: ids } } });
    const qMap = new Map(questions.map((q) => [q.id, q]));
    const details = body.answers.map((a) => {
      const q = qMap.get(a.questionId);
      const correct = q ? this.isAnswerCorrect(q.type, q.answer, a.answer) : false;
      return {
        questionId: a.questionId,
        answer: a.answer,
        correctAnswer: q?.answer ?? '',
        explanation: q?.explanation ?? '',
        correct,
      };
    });
    const total = details.length;
    const correct = details.filter((d) => d.correct).length;
    const xpGained = correct * 5 + (total === correct ? 10 : 0);
    await this.prisma.trainingAttempt.create({
      data: {
        userId: user.id,
        kind: 'practice',
        title: body.title ?? '专项练习',
        skillTags: toJsonString(body.skillTags ?? []),
        answers: toJsonString(details),
        total,
        correct,
        score: total > 0 ? Math.round((correct / total) * 100) : 0,
        passed: total > 0 && correct === total,
      },
    });
    await this.grantXp(user.id, xpGained, `练习答对 ${correct}/${total}`);
    const newBadges = await this.checkBadges(user.id);
    return { total, correct, xpGained, details, newBadges };
  }

  // ──────────────────── 考试 ────────────────────

  async listExams(user: AuthUser, query: { projectId?: string } = {}) {
    const scope = await this.visibleProjectScope(user.id, query.projectId);
    const exams = await this.prisma.trainingExam.findMany({
      where: { status: 'published', ...scope },
      orderBy: { level: 'asc' },
    });
    const attempts = await this.prisma.trainingAttempt.findMany({
      where: { userId: user.id, kind: 'exam' },
      orderBy: { createdAt: 'desc' },
    });
    return exams.map((e) => {
      const mine = attempts.filter((a) => a.examId === e.id);
      return {
        id: e.id,
        projectId: e.projectId,
        title: e.title,
        description: e.description,
        passScore: e.passScore,
        durationMin: e.durationMin,
        level: e.level,
        questionCount: parseStringArray(e.questionIds).length,
        attemptCount: mine.length,
        bestScore: mine.reduce((m, a) => Math.max(m, a.score), 0),
        passed: mine.some((a) => a.passed),
        lastAttemptAt: mine[0]?.createdAt ?? null,
      };
    });
  }

  async examDetail(user: AuthUser, examId: string) {
    const scope = await this.visibleProjectScope(user.id);
    const exam = await this.prisma.trainingExam.findFirst({
      where: { id: examId, status: 'published', ...scope },
    });
    if (!exam) throw new NotFoundException('考试不存在');

    // 补考限制：retakeLimit>0 时统计已用次数
    let retakesLeft: number | null = null;
    if (exam.retakeLimit > 0) {
      const used = await this.prisma.trainingAttempt.count({
        where: { userId: user.id, examId: exam.id, kind: 'exam' },
      });
      retakesLeft = Math.max(exam.retakeLimit - used, 0);
      if (retakesLeft === 0) {
        const best = await this.prisma.trainingAttempt.findFirst({
          where: { userId: user.id, examId: exam.id, kind: 'exam' },
          orderBy: { score: 'desc' },
          select: { score: true, passed: true },
        });
        throw new BadRequestException(
          `考试次数已用完（最多 ${exam.retakeLimit} 次）${best ? `，最好成绩 ${best.score} 分${best.passed ? '（已通过）' : ''}` : ''}`,
        );
      }
    }

    const ids = parseStringArray(exam.questionIds);
    let orderedIds = [...ids];
    // Fisher-Yates 打乱题目顺序
    const shuffleArr = <T>(arr: T[]): T[] => {
      const a = [...arr];
      for (let i = a.length - 1; i > 0; i -= 1) {
        const j = randomInt(0, i + 1);
        [a[i], a[j]] = [a[j], a[i]];
      }
      return a;
    };
    if (exam.shuffle) orderedIds = shuffleArr(ids);
    const questions = await this.prisma.trainingQuestion.findMany({ where: { id: { in: orderedIds } } });
    let resultQuestions = orderedIds
      .map((id) => questions.find((q) => q.id === id))
      .filter(Boolean)
      .map((q) => this.toClientQuestion(q!));
    // 乱序时选项也打乱（保留 key，打乱展示顺序）
    if (exam.shuffle) {
      resultQuestions = resultQuestions.map((q) => ({ ...q, options: shuffleArr(q.options) }));
    }
    return {
      id: exam.id,
      title: exam.title,
      description: exam.description,
      passScore: exam.passScore,
      durationMin: exam.durationMin,
      retakesLeft,
      questions: resultQuestions,
    };
  }

  async submitExam(user: AuthUser, examId: string, body: { answers: Array<{ questionId: string; answer: string }>; durationSec?: number }) {
    const scope = await this.visibleProjectScope(user.id);
    const exam = await this.prisma.trainingExam.findFirst({
      where: { id: examId, status: 'published', ...scope },
    });
    if (!exam) throw new NotFoundException('考试不存在');
    const ids = parseStringArray(exam.questionIds);
    const questions = await this.prisma.trainingQuestion.findMany({ where: { id: { in: ids } } });
    const qMap = new Map(questions.map((q) => [q.id, q]));
    const answerMap = new Map((body.answers ?? []).map((a) => [a.questionId, a.answer]));
    const details = ids.map((id) => {
      const q = qMap.get(id);
      const answer = answerMap.get(id) ?? '';
      const correct = q ? this.isAnswerCorrect(q.type, q.answer, answer) : false;
      return { questionId: id, answer, correctAnswer: q?.answer ?? '', explanation: q?.explanation ?? '', correct };
    });
    const total = details.length;
    const correct = details.filter((d) => d.correct).length;
    const score = total > 0 ? Math.round((correct / total) * 100) : 0;
    const passed = score >= exam.passScore;
    await this.prisma.trainingAttempt.create({
      data: {
        userId: user.id,
        examId: exam.id,
        kind: 'exam',
        title: exam.title,
        skillTags: toJsonString([]),
        answers: toJsonString(details),
        total,
        correct,
        score,
        passed,
        durationSec: body.durationSec ?? 0,
      },
    });
    const xpGained = passed ? 50 + (score >= 90 ? 20 : 0) : Math.round(correct * 2);
    await this.grantXp(user.id, xpGained, `考试「${exam.title}」${passed ? '通过' : '未通过'} ${score} 分`);
    const newBadges = await this.checkBadges(user.id);
    if (passed) await this.taskService.syncExamPassed(user.id, exam.id, score);
    return { score, passed, passScore: exam.passScore, total, correct, xpGained, details, newBadges };
  }

  // ──────────────────── 实战训练 ────────────────────

  async listScenarios(user: AuthUser, query: { projectId?: string } = {}) {
    const scope = await this.visibleProjectScope(user.id, query.projectId);
    const scenarios = await this.prisma.trainingScenario.findMany({
      where: { status: 'published', ...scope },
      orderBy: { sortOrder: 'asc' },
    });
    const records = await this.prisma.trainingScenarioRecord.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: 'desc' },
    });
    return scenarios.map((s) => {
      const mine = records.filter((r) => r.scenarioId === s.id);
      const best = mine.reduce((m, r) => Math.max(m, r.stars), 0);
      return {
        id: s.id,
        projectId: s.projectId,
        slug: s.slug,
        title: s.title,
        intro: s.intro,
        difficulty: s.difficulty,
        customerName: s.customerName,
        customerRole: s.customerRole,
        customerMood: s.customerMood,
        skillFocus: parseStringArray(s.skillFocus),
        stageCount: fromJsonString<unknown[]>(s.stages, []).length,
        bestStars: best,
        attemptCount: mine.length,
      };
    });
  }

  async scenarioDetail(user: AuthUser, scenarioId: string) {
    const scope = await this.visibleProjectScope(user.id);
    const s = await this.prisma.trainingScenario.findFirst({
      where: {
        status: 'published',
        AND: [{ OR: [{ id: scenarioId }, { slug: scenarioId }] }, scope],
      },
    });
    if (!s) throw new NotFoundException('场景不存在');
    void user;
    return {
      id: s.id,
      slug: s.slug,
      title: s.title,
      intro: s.intro,
      difficulty: s.difficulty,
      customer: { name: s.customerName, role: s.customerRole, mood: s.customerMood },
      skillFocus: parseStringArray(s.skillFocus),
      stages: fromJsonString<Array<{
        name: string; goal: string; customer: string;
        options: Array<{ text: string; score: number; feedback: string }>;
      }>>(s.stages, []),
    };
  }

  async submitScenario(
    user: AuthUser,
    scenarioId: string,
    body: { answers: Array<{ stageIndex: number; optionIndex: number }> },
  ) {
    const s = await this.prisma.trainingScenario.findFirst({
      where: { OR: [{ id: scenarioId }, { slug: scenarioId }], status: 'published' },
    });
    if (!s) throw new NotFoundException('场景不存在');
    const stages = fromJsonString<Array<{
      name: string; goal: string; customer: string;
      options: Array<{ text: string; score: number; feedback: string }>;
    }>>(s.stages, []);
    const answerList = body.answers ?? [];
    const details = stages.map((stage, idx) => {
      const picked = answerList.find((a) => a.stageIndex === idx);
      const option = picked ? stage.options[picked.optionIndex] : undefined;
      const maxScore = Math.max(...stage.options.map((o) => o.score), 1);
      return {
        stageIndex: idx,
        stageName: stage.name,
        optionIndex: picked?.optionIndex ?? -1,
        text: option?.text ?? '',
        score: option?.score ?? 0,
        maxScore,
        feedback: option?.feedback ?? '未作答',
      };
    });
    const totalScore = details.reduce((sum, d) => sum + d.score, 0);
    const maxScore = details.reduce((sum, d) => sum + d.maxScore, 0);
    const rate = maxScore > 0 ? totalScore / maxScore : 0;
    const stars = rate >= 0.9 ? 3 : rate >= 0.7 ? 2 : rate >= 0.5 ? 1 : 0;
    await this.prisma.trainingScenarioRecord.create({
      data: {
        userId: user.id,
        scenarioId: s.id,
        answers: toJsonString(details),
        totalScore,
        maxScore,
        stars,
      },
    });
    const xpGained = 30 + (stars === 3 ? 20 : 0);
    await this.grantXp(user.id, xpGained, `实战训练「${s.title}」${stars} 星`);
    const newBadges = await this.checkBadges(user.id);
    return { totalScore, maxScore, stars, xpGained, details, newBadges };
  }

  // ──────────────────── 进度与路径 ────────────────────

  async progress(user: AuthUser) {
    const userId = user.id;
    const [attempts, scenarioRecords, pref, xp, courses, lessonProgress] = await Promise.all([
      this.prisma.trainingAttempt.findMany({ where: { userId }, orderBy: { createdAt: 'desc' } }),
      this.prisma.trainingScenarioRecord.findMany({ where: { userId }, orderBy: { createdAt: 'desc' } }),
      this.prisma.trainingPathPref.findUnique({ where: { userId } }),
      this.getXp(userId),
      this.listCourses(user),
      this.prisma.trainingLessonProgress.findMany({ where: { userId, done: true }, select: { courseId: true } }),
    ]);
    const learningTime = await this.prisma.trainingLessonProgress.aggregate({
      where: { userId },
      _sum: { durationSec: true },
    });
    // 能力雷达：按 attempt.skillTags 汇总各能力的答题正确率
    const skillStat = new Map<string, { correct: number; total: number }>();
    for (const attempt of attempts) {
      const tags = parseStringArray(attempt.skillTags);
      for (const tag of tags) {
        const stat = skillStat.get(tag) ?? { correct: 0, total: 0 };
        stat.total += attempt.total;
        stat.correct += attempt.correct;
        skillStat.set(tag, stat);
      }
    }
    const radar = [...skillStat.entries()].map(([skill, stat]) => ({
      skill,
      value: stat.total > 0 ? Math.round((stat.correct / stat.total) * 100) : 0,
    }));
    return {
      level: this.levelOf(xp),
      radar,
      pref: pref
        ? {
            goal: pref.goal,
            level: pref.level,
            weakSkills: parseStringArray(pref.weakSkills),
            weeklyHours: pref.weeklyHours,
          }
        : null,
      pathGoals: PATH_GOALS,
      courses,
      recommended: this.recommendCourses(courses, pref?.level ?? '新手', parseStringArray(pref?.weakSkills ?? '[]')),
      history: [
        ...attempts.slice(0, 10).map((a) => ({
          kind: a.kind as string,
          title: a.title,
          score: a.score,
          passed: a.passed,
          at: a.createdAt,
        })),
        ...scenarioRecords.slice(0, 10).map((r) => ({
          kind: 'scenario',
          title: '', // 由前端配合 scenarioId 显示
          scenarioId: r.scenarioId,
          score: r.totalScore,
          passed: r.stars >= 2,
          stars: r.stars,
          at: r.createdAt,
        })),
      ].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime()).slice(0, 12),
      lessonDoneCount: lessonProgress.length,
      totalLearningSec: learningTime._sum.durationSec ?? 0,
    };
  }

  private recommendCourses(courses: Array<{ level: number; skills: string[]; finished: boolean; id: string; title: string }>, level: string, weakSkills: string[]) {
    const levelCap = level === '新手' ? 2 : level === '进阶' ? 3 : 4;
    return courses
      .filter((c) => !c.finished && c.level <= levelCap)
      .sort((a, b) => {
        const aWeak = weakSkills.some((s) => a.skills.includes(s)) ? 0 : 1;
        const bWeak = weakSkills.some((s) => b.skills.includes(s)) ? 0 : 1;
        return aWeak - bWeak || a.level - b.level;
      })
      .slice(0, 3)
      .map((c) => ({ id: c.id, title: c.title, level: c.level }));
  }

  async savePref(
    user: AuthUser,
    body: { goal?: string; level?: string; weakSkills?: string[]; weeklyHours?: number },
  ) {
    const data = {
      goal: body.goal ?? '',
      level: body.level ?? '新手',
      weakSkills: toJsonString(body.weakSkills ?? []),
      weeklyHours: Math.min(Math.max(body.weeklyHours ?? 3, 1), 40),
    };
    await this.prisma.trainingPathPref.upsert({
      where: { userId: user.id },
      create: { userId: user.id, ...data },
      update: data,
    });
    return this.progress(user);
  }

  // ──────────────────── 排行榜 ────────────────────

  async leaderboard() {
    const logs = await this.prisma.trainingXpLog.groupBy({
      by: ['userId'],
      _sum: { amount: true },
      orderBy: { _sum: { amount: 'desc' } },
      take: 20,
    });
    const userIds = logs.map((l) => l.userId);
    const users = await this.prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, firstName: true, lastName: true },
    });
    const uMap = new Map(users.map((u) => [u.id, u]));
    return logs.map((l, idx) => {
      const u = uMap.get(l.userId);
      const name = [u?.lastName, u?.firstName].filter(Boolean).join('') || '神秘学员';
      const xp = l._sum.amount ?? 0;
      return { rank: idx + 1, userId: l.userId, name, level: this.levelOf(xp) };
    });
  }

  // ──────────────────── 成就 ────────────────────

  async listBadges() {
    await ensureBadgeCatalog(this.prisma);
    return this.prisma.trainingBadge.findMany({ orderBy: [{ sortOrder: 'asc' }] });
  }

  async badges(user: AuthUser) {
    // 徽章以 TrainingBadge 表为准：管理员在后台改名 / 换色 / 换图标，成就墙要立刻跟着变
    await ensureBadgeCatalog(this.prisma);
    const [list, earned] = await Promise.all([
      this.prisma.trainingBadge.findMany({
        where: { status: 'published' },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      }),
      this.prisma.trainingUserBadge.findMany({
        where: { userId: user.id },
        select: { badgeKey: true, earnedAt: true },
      }),
    ]);
    const earnedMap = new Map(earned.map((e) => [e.badgeKey, e.earnedAt]));
    return list.map((b) => ({
      key: b.key,
      name: b.name,
      desc: b.description,
      icon: b.icon,
      color: b.color,
      earned: earnedMap.has(b.key),
      earnedAt: earnedMap.get(b.key) ?? null,
    }));
  }

  // ──────────────────── 社区 ────────────────────

  async listPosts(user: AuthUser, topic?: string) {
    const posts = await this.prisma.trainingPost.findMany({
      where: topic ? { topic } : undefined,
      orderBy: [{ pinned: 'desc' }, { createdAt: 'desc' }],
      take: 50,
      include: { comments: { select: { id: true } } },
    });
    return posts.map((p) => ({
      id: p.id,
      authorName: p.authorName,
      topic: p.topic,
      title: p.title,
      body: p.body,
      pinned: p.pinned,
      likeCount: p.likeCount,
      liked: parseStringArray(p.likedBy).includes(user.id),
      commentCount: p.comments.length,
      createdAt: p.createdAt,
    }));
  }

  async postDetail(user: AuthUser, postId: string) {
    const post = await this.prisma.trainingPost.findUnique({
      where: { id: postId },
      include: { comments: { orderBy: { createdAt: 'asc' } } },
    });
    if (!post) throw new NotFoundException('帖子不存在');
    return {
      id: post.id,
      authorName: post.authorName,
      topic: post.topic,
      title: post.title,
      body: post.body,
      pinned: post.pinned,
      likeCount: post.likeCount,
      liked: parseStringArray(post.likedBy).includes(user.id),
      createdAt: post.createdAt,
      comments: post.comments.map((c) => ({
        id: c.id,
        authorName: c.authorName,
        body: c.body,
        createdAt: c.createdAt,
      })),
    };
  }

  async createPost(user: AuthUser, body: { topic?: string; title: string; body: string }) {
    if (!body.title?.trim()) throw new BadRequestException('标题不能为空');
    const name = [user.lastName, user.firstName].filter(Boolean).join('') || '学员';
    const post = await this.prisma.trainingPost.create({
      data: {
        userId: user.id,
        authorName: name,
        topic: body.topic || '话术分享',
        title: body.title.trim(),
        body: body.body ?? '',
      },
    });
    const newBadges = await this.checkBadges(user.id);
    return { id: post.id, newBadges };
  }

  async likePost(user: AuthUser, postId: string) {
    const post = await this.prisma.trainingPost.findUnique({ where: { id: postId } });
    if (!post) throw new NotFoundException('帖子不存在');
    const liked = parseStringArray(post.likedBy);
    const has = liked.includes(user.id);
    const nextLiked = has ? liked.filter((id) => id !== user.id) : [...liked, user.id];
    const updated = await this.prisma.trainingPost.update({
      where: { id: postId },
      data: { likedBy: toJsonString(nextLiked), likeCount: nextLiked.length },
    });
    if (!has) await this.checkBadges(user.id);
    return { liked: !has, likeCount: updated.likeCount };
  }

  async commentPost(user: AuthUser, postId: string, body: string) {
    if (!body?.trim()) throw new BadRequestException('评论内容不能为空');
    const post = await this.prisma.trainingPost.findUnique({ where: { id: postId } });
    if (!post) throw new NotFoundException('帖子不存在');
    const name = [user.lastName, user.firstName].filter(Boolean).join('') || '学员';
    const comment = await this.prisma.trainingComment.create({
      data: { postId, userId: user.id, authorName: name, body: body.trim() },
    });
    return { id: comment.id, authorName: comment.authorName, body: comment.body, createdAt: comment.createdAt };
  }
}
