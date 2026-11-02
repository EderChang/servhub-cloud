import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { fromJsonString, toJsonString } from '../../common/utils';

interface AuthUser {
  id: string;
  firstName?: string | null;
  lastName?: string | null;
  roles?: string[];
}

@Injectable()
export class TrainingAdminService {
  constructor(private readonly prisma: PrismaService) {}

  // ──────────────────── 管理统计 ────────────────────

  async dashboard() {
    const [
      courseCount,
      lessonCount,
      questionTotal,
      draftCount,
      approvedCount,
      examCount,
      learnerCount,
      attemptCount,
      recentQuestions,
      recentAttempts,
    ] = await Promise.all([
      this.prisma.trainingCourse.count(),
      this.prisma.trainingLesson.count(),
      this.prisma.trainingQuestion.count(),
      this.prisma.trainingQuestion.count({ where: { status: 'draft' } }),
      this.prisma.trainingQuestion.count({ where: { status: 'approved' } }),
      this.prisma.trainingExam.count(),
      this.prisma.trainingXpLog.groupBy({ by: ['userId'] }),
      this.prisma.trainingAttempt.count(),
      this.prisma.trainingQuestion.findMany({
        where: { status: 'draft' },
        orderBy: { createdAt: 'desc' },
        take: 5,
        select: { id: true, stem: true, sourceType: true, sourceDocTitle: true, createdAt: true },
      }),
      this.prisma.trainingAttempt.findMany({
        orderBy: { createdAt: 'desc' },
        take: 5,
        select: { id: true, kind: true, title: true, score: true, passed: true, createdAt: true, userId: true },
      }),
    ]);
    const userIds = [...new Set(recentAttempts.map((a) => a.userId))];
    const users = await this.prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, firstName: true, lastName: true },
    });
    const uMap = new Map(users.map((u) => [u.id, [u.lastName, u.firstName].filter(Boolean).join('') || '学员']));
    return {
      courseCount,
      lessonCount,
      questionTotal,
      draftCount,
      approvedCount,
      examCount,
      learnerCount: learnerCount.length,
      attemptCount,
      recentQuestions,
      recentAttempts: recentAttempts.map((a) => ({ ...a, userName: uMap.get(a.userId) })),
    };
  }

  // ──────────────────── 课程管理 ────────────────────

  async listCourses() {
    const courses = await this.prisma.trainingCourse.findMany({
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      include: { lessons: { orderBy: { sortOrder: 'asc' } } },
    });
    return courses.map((c) => ({
      id: c.id,
      slug: c.slug,
      title: c.title,
      summary: c.summary,
      category: c.category,
      level: c.level,
      skills: fromJsonString<string[]>(c.skills, []),
      icon: c.icon,
      color: c.color,
      status: c.status,
      sortOrder: c.sortOrder,
      lessonCount: c.lessons.length,
      lessons: c.lessons.map((l) => ({
        id: l.id,
        title: l.title,
        kind: l.kind,
        videoUrl: l.videoUrl ?? null,
        durationMin: l.durationMin,
        status: l.status,
        sourceType: l.sourceType,
        sourceDocId: l.sourceDocId,
      })),
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
    }));
  }

  async upsertCourse(
    user: AuthUser,
    body: {
      id?: string;
      title: string;
      summary?: string;
      category?: string;
      level?: number;
      skills?: string[];
      icon?: string;
      color?: string;
      status?: string;
    },
  ) {
    if (!body.title?.trim()) throw new BadRequestException('课程标题不能为空');
    const data = {
      title: body.title.trim(),
      summary: body.summary ?? '',
      category: body.category ?? '基础必修',
      level: body.level ?? 1,
      skills: toJsonString(body.skills ?? []),
      icon: body.icon || '📚',
      color: body.color || '#1677ff',
      status: body.status ?? 'published',
    };
    if (body.id) {
      return this.prisma.trainingCourse.update({ where: { id: body.id }, data });
    }
    return this.prisma.trainingCourse.create({
      data: {
        ...data,
        slug: `course-${Date.now()}`,
        createdById: user.id,
      },
    });
  }

  async deleteCourse(id: string) {
    await this.prisma.trainingCourse.delete({ where: { id } });
    return { deleted: true };
  }

  /** 课程批量操作：发布 / 隐藏 / 删除 / 批量修改分类与难度 */
  async batchCourses(body: { ids: string[]; action: 'publish' | 'hide' | 'delete' | 'update'; category?: string; level?: number }) {
    if (!body.ids?.length) throw new BadRequestException('请选择课程');
    if (body.action === 'delete') {
      const r = await this.prisma.trainingCourse.deleteMany({ where: { id: { in: body.ids } } });
      return { affected: r.count };
    }
    if (body.action === 'publish' || body.action === 'hide') {
      const r = await this.prisma.trainingCourse.updateMany({
        where: { id: { in: body.ids } },
        data: { status: body.action === 'publish' ? 'published' : 'hidden' },
      });
      return { affected: r.count };
    }
    const data: { category?: string; level?: number } = {};
    if (body.category?.trim()) data.category = body.category.trim();
    if (body.level) data.level = body.level;
    if (Object.keys(data).length === 0) throw new BadRequestException('请至少选择一项要修改的属性');
    const r = await this.prisma.trainingCourse.updateMany({ where: { id: { in: body.ids } }, data });
    return { affected: r.count };
  }

  async upsertLesson(
    user: AuthUser,
    body: {
      id?: string;
      courseId: string;
      title: string;
      summary?: string;
      content?: string;
      kind?: string;
      videoUrl?: string;
      durationMin?: number;
      status?: string;
    },
  ) {
    if (!body.title?.trim()) throw new BadRequestException('课时标题不能为空');
    const course = await this.prisma.trainingCourse.findUnique({ where: { id: body.courseId } });
    if (!course) throw new NotFoundException('课程不存在');
    if (body.id) {
      // 编辑时未传正文/摘要则不覆盖（管理端列表不返回正文，避免误清空）
      const data: {
        title: string;
        kind: string;
        durationMin: number;
        status: string;
        summary?: string;
        content?: string;
        videoUrl?: string | null;
      } = {
        title: body.title.trim(),
        kind: body.kind ?? 'reading',
        durationMin: body.durationMin ?? 10,
        status: body.status ?? 'published',
      };
      if (body.summary !== undefined) data.summary = body.summary;
      if (body.content !== undefined) data.content = body.content;
      if (body.videoUrl !== undefined) data.videoUrl = body.videoUrl || null;
      return this.prisma.trainingLesson.update({ where: { id: body.id }, data });
    }
    const maxSort = await this.prisma.trainingLesson.aggregate({
      where: { courseId: body.courseId },
      _max: { sortOrder: true },
    });
    return this.prisma.trainingLesson.create({
      data: {
        courseId: body.courseId,
        title: body.title.trim(),
        summary: body.summary ?? '',
        content: body.content ?? '',
        kind: body.kind ?? 'reading',
        videoUrl: body.videoUrl || null,
        durationMin: body.durationMin ?? 10,
        status: body.status ?? 'published',
        xpReward: 20,
        sortOrder: (maxSort._max.sortOrder ?? -1) + 1,
        sourceType: 'local',
      },
    });
  }

  async deleteLesson(id: string) {
    await this.prisma.trainingLesson.delete({ where: { id } });
    return { deleted: true };
  }

  /** 从知识库文档一键转课：直接把文档内容建为一门新课的课时 */
  async createCourseFromDoc(
    user: AuthUser,
    body: { docIds: string[]; title?: string; category?: string; level?: number },
  ) {
    if (!body.docIds?.length) throw new BadRequestException('请选择知识文档');
    const docs = await this.prisma.knowledgeDoc.findMany({
      where: { id: { in: body.docIds }, type: 'document', deletedAt: null },
      select: { id: true, title: true, content: true },
    });
    if (docs.length === 0) throw new NotFoundException('未找到选中的知识文档');
    const course = await this.prisma.trainingCourse.create({
      data: {
        slug: `course-${Date.now()}`,
        title: body.title?.trim() || docs[0].title,
        summary: `来自知识库的 ${docs.length} 篇文档，一键转课生成。`,
        category: body.category ?? '基础必修',
        level: body.level ?? 1,
        skills: toJsonString(['产品知识']),
        objectives: toJsonString(['掌握知识库文档中的核心业务知识']),
        icon: '📄',
        color: '#1677ff',
        status: 'published',
        createdById: user.id,
      },
    });
    for (const [i, doc] of docs.entries()) {
      await this.prisma.trainingLesson.create({
        data: {
          courseId: course.id,
          title: doc.title,
          summary: '',
          content: doc.content,
          kind: 'reading',
          durationMin: 10,
          xpReward: 20,
          sortOrder: i,
          sourceType: 'feishu',
          sourceDocId: doc.id,
          status: 'published',
        },
      });
    }
    return course;
  }

  // ──────────────────── 题库管理 ────────────────────

  async listQuestions(query: { status?: string; skillTag?: string; sourceType?: string; search?: string; page?: number; pageSize?: number }) {
    const page = Math.max(query.page ?? 1, 1);
    const pageSize = Math.min(Math.max(query.pageSize ?? 20, 1), 100);
    const where: Record<string, unknown> = {};
    if (query.status) where.status = query.status;
    if (query.skillTag) where.skillTag = query.skillTag;
    if (query.sourceType) where.sourceType = query.sourceType;
    if (query.search) where.stem = { contains: query.search };
    const [total, items] = await Promise.all([
      this.prisma.trainingQuestion.count({ where }),
      this.prisma.trainingQuestion.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return {
      items: items.map((q) => ({
        ...q,
        options: fromJsonString<Array<{ key: string; text: string }>>(q.options, []),
      })),
      pagination: { total, page, pageSize, totalPages: Math.ceil(total / pageSize) },
    };
  }

  async upsertQuestion(
    user: AuthUser,
    body: {
      id?: string;
      type: string;
      stem: string;
      options?: Array<{ key: string; text: string }>;
      answer: string;
      explanation?: string;
      difficulty?: number;
      skillTag?: string;
      status?: string;
    },
  ) {
    if (!body.stem?.trim()) throw new BadRequestException('题干不能为空');
    if (!body.answer) throw new BadRequestException('答案不能为空');
    const data = {
      type: body.type,
      stem: body.stem.trim(),
      options: toJsonString(body.options ?? []),
      answer: body.answer,
      explanation: body.explanation ?? '',
      difficulty: body.difficulty ?? 1,
      skillTag: body.skillTag || '通用',
      status: body.status ?? 'draft',
    };
    if (body.id) {
      return this.prisma.trainingQuestion.update({ where: { id: body.id }, data });
    }
    return this.prisma.trainingQuestion.create({ data: { ...data, sourceType: 'manual', createdById: user.id } });
  }

  async reviewQuestion(user: AuthUser, id: string, action: 'approve' | 'reject') {
    const question = await this.prisma.trainingQuestion.findUnique({ where: { id } });
    if (!question) throw new NotFoundException('题目不存在');
    return this.prisma.trainingQuestion.update({
      where: { id },
      data: {
        status: action === 'approve' ? 'approved' : 'disabled',
        reviewedById: user.id,
        reviewedAt: new Date(),
      },
    });
  }

  async batchApprove(user: AuthUser, ids: string[]) {
    if (!ids?.length) throw new BadRequestException('请选择题目');
    const result = await this.prisma.trainingQuestion.updateMany({
      where: { id: { in: ids }, status: 'draft' },
      data: { status: 'approved', reviewedById: user.id, reviewedAt: new Date() },
    });
    return { approved: result.count };
  }

  async deleteQuestion(id: string) {
    await this.prisma.trainingQuestion.delete({ where: { id } });
    return { deleted: true };
  }

  async skillTags() {
    const rows = await this.prisma.trainingQuestion.groupBy({ by: ['skillTag'] });
    return rows.map((r) => r.skillTag);
  }

  // ──────────────────── 试卷管理 ────────────────────

  async listExams() {
    const exams = await this.prisma.trainingExam.findMany({ orderBy: [{ level: 'asc' }, { createdAt: 'asc' }] });
    return exams.map((e) => ({
      ...e,
      questionIds: fromJsonString<string[]>(e.questionIds, []),
      questionCount: fromJsonString<string[]>(e.questionIds, []).length,
    }));
  }

  async upsertExam(
    user: AuthUser,
    body: {
      id?: string;
      title: string;
      description?: string;
      passScore?: number;
      durationMin?: number;
      questionIds: string[];
      level?: number;
      status?: string;
    },
  ) {
    if (!body.title?.trim()) throw new BadRequestException('试卷标题不能为空');
    if (!body.questionIds?.length) throw new BadRequestException('请至少选择一道题目');
    const data = {
      title: body.title.trim(),
      description: body.description ?? '',
      passScore: body.passScore ?? 60,
      durationMin: body.durationMin ?? 30,
      questionIds: toJsonString(body.questionIds),
      level: body.level ?? 1,
      status: body.status ?? 'published',
    };
    if (body.id) {
      return this.prisma.trainingExam.update({ where: { id: body.id }, data });
    }
    return this.prisma.trainingExam.create({ data: { ...data, createdById: user.id } });
  }

  async deleteExam(id: string) {
    await this.prisma.trainingExam.delete({ where: { id } });
    return { deleted: true };
  }

  // ──────────────────── 徽章管理 ────────────────────

  async listBadges() {
    return this.prisma.trainingBadge.findMany({ orderBy: [{ status: 'asc' }, { sortOrder: 'asc' }] });
  }

  async upsertBadge(body: { id?: string; key?: string; name: string; description?: string; icon?: string; color?: string; status?: string; sortOrder?: number }) {
    if (!body.name?.trim()) throw new BadRequestException('徽章名称不能为空');
    if (body.id) {
      // 编辑：key 不允许修改（因为是唯一标识且 TrainingUserBadge 引用它）
      const data: any = { name: body.name.trim() };
      if (body.description !== undefined) data.description = body.description;
      if (body.icon !== undefined) data.icon = body.icon || '';
      if (body.color !== undefined) data.color = body.color || '#faad14';
      if (body.status !== undefined) data.status = body.status;
      if (body.sortOrder !== undefined) data.sortOrder = body.sortOrder;
      return this.prisma.trainingBadge.update({ where: { id: body.id }, data });
    }
    if (!body.key?.trim()) throw new BadRequestException('徽章唯一标识 key 不能为空');
    return this.prisma.trainingBadge.create({
      data: {
        key: body.key.trim(),
        name: body.name.trim(),
        description: body.description ?? '',
        icon: body.icon || '',
        color: body.color || '#faad14',
        status: body.status ?? 'published',
        sortOrder: body.sortOrder ?? 0,
      },
    });
  }

  async deleteBadge(id: string) {
    // 删除徽章模板前先清理所有用户获得记录
    const badge = await this.prisma.trainingBadge.findUnique({ where: { id } });
    if (!badge) throw new NotFoundException('徽章不存在');
    await this.prisma.trainingUserBadge.deleteMany({ where: { badgeKey: badge.key } });
    return this.prisma.trainingBadge.delete({ where: { id } });
  }

  // ──────────────────── 社区帖子管理 ────────────────────

  async batchPosts(body: { ids: string[]; action: 'delete' | 'pin' | 'hide'; pinned?: boolean; topic?: string }) {
    if (!body.ids?.length) throw new BadRequestException('请选择帖子');
    if (body.action === 'delete') {
      await this.prisma.trainingComment.deleteMany({ where: { postId: { in: body.ids } } });
      const r = await this.prisma.trainingPost.deleteMany({ where: { id: { in: body.ids } } });
      return { affected: r.count };
    }
    const data: any = {};
    if (body.action === 'pin') data.pinned = body.pinned ?? true;
    if (body.action === 'hide') data.pinned = false; // 简化：hide 等同于取消置顶；或可后续加 status 字段
    if (body.topic?.trim()) data.topic = body.topic.trim();
    if (Object.keys(data).length === 0) throw new BadRequestException('请至少指定一项操作');
    const r = await this.prisma.trainingPost.updateMany({ where: { id: { in: body.ids } }, data });
    return { affected: r.count };
  }

  // ──────────────────── 学习者数据 ────────────────────

  async learners(query: { page?: number; pageSize?: number; search?: string }) {
    const page = Math.max(query.page ?? 1, 1);
    const pageSize = Math.min(Math.max(query.pageSize ?? 20, 1), 100);
    const where = query.search
      ? { OR: [{ firstName: { contains: query.search } }, { lastName: { contains: query.search } }, { username: { contains: query.search } }] }
      : {};
    const [total, users] = await this.prisma.$transaction([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        orderBy: { createdAt: 'asc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: { id: true, username: true, firstName: true, lastName: true, lastLoginAt: true },
      }),
    ]);
    const userIds = users.map((u) => u.id);
    const [xpLogs, lessonProgress, attempts, badges] = await Promise.all([
      this.prisma.trainingXpLog.groupBy({
        by: ['userId'],
        where: { userId: { in: userIds } },
        _sum: { amount: true },
      }),
      this.prisma.trainingLessonProgress.groupBy({
        by: ['userId'],
        where: { userId: { in: userIds }, done: true },
        _count: true,
      }),
      this.prisma.trainingAttempt.groupBy({
        by: ['userId'],
        where: { userId: { in: userIds } },
        _count: true,
      }),
      this.prisma.trainingUserBadge.groupBy({
        by: ['userId'],
        where: { userId: { in: userIds } },
        _count: true,
      }),
    ]);
    const xpMap = new Map(xpLogs.map((x) => [x.userId, x._sum.amount ?? 0]));
    const lessonMap = new Map(lessonProgress.map((x) => [x.userId, x._count]));
    const attemptMap = new Map(attempts.map((x) => [x.userId, x._count]));
    const badgeMap = new Map(badges.map((x) => [x.userId, x._count]));
    return {
      items: users.map((u) => ({
        ...u,
        xp: xpMap.get(u.id) ?? 0,
        lessonDone: lessonMap.get(u.id) ?? 0,
        attemptCount: attemptMap.get(u.id) ?? 0,
        badgeCount: badgeMap.get(u.id) ?? 0,
      })),
      pagination: { total, page, pageSize, totalPages: Math.ceil(total / pageSize) },
    };
  }
}
