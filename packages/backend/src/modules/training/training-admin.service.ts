import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { fromJsonString, toJsonString } from '../../common/utils';
import { TrainingVideoService, type VideoConfig } from './training-video.service';
import { ensureBadgeCatalog } from './training-seed.service';
import { ApprovalService } from '../approval/approval.service';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { sanitizeRichHtml } from '../../common/security/rich-html';

/** 培训学院首页横幅背景图的设置键 */
const HOME_BANNER_KEY = 'training.home.banner';

interface AuthUser {
  id: string;
  firstName?: string | null;
  lastName?: string | null;
  roles?: string[];
}

/** 导入题目逐条规范化；不合规的单条跳过并给出原因，不影响其余题目 */
function normalizeImportQuestion(raw: Record<string, unknown>):
  | { ok: true; item: { type: string; stem: string; options: string; answer: string; explanation: string; difficulty: number; skillTag: string; status: string; sourceDocTitle: string | null } }
  | { ok: false; reason: string } {
  const type = String(raw?.type ?? '').toLowerCase();
  if (!['single', 'judge', 'fill'].includes(type)) return { ok: false, reason: '题型必须是 single / judge / fill' };
  const stem = String(raw.stem ?? '').trim();
  const answer = String(raw.answer ?? '').trim();
  if (!stem) return { ok: false, reason: '题干为空' };
  if (!answer) return { ok: false, reason: '答案为空' };

  let optionsRaw: unknown = raw.options;
  if (typeof optionsRaw === 'string') {
    try { optionsRaw = JSON.parse(optionsRaw); } catch { optionsRaw = []; }
  }
  const options = (Array.isArray(optionsRaw) ? optionsRaw : [])
    .map((o, i) => {
      const obj = (o && typeof o === 'object' ? o : { text: String(o) }) as Record<string, unknown>;
      return { key: String(obj.key ?? 'ABCD'[i] ?? i + 1).toUpperCase(), text: String(obj.text ?? '').trim() };
    })
    .filter((o) => o.text);

  let finalAnswer = answer;
  if (type === 'single') {
    const normalized = options.map((o, i) => ({ key: 'ABCD'[i] ?? o.key, text: o.text })).slice(0, 4);
    if (normalized.length < 2) return { ok: false, reason: '单选题至少需要 2 个选项' };
    finalAnswer = answer.toUpperCase().replace(/[^A-D]/g, '');
    if (!normalized.some((o) => o.key === finalAnswer)) return { ok: false, reason: '单选题答案必须对应某个选项 key（A-D）' };
    options.length = 0;
    options.push(...normalized);
  } else {
    options.length = 0;
    if (type === 'judge') {
      const yes = ['对', '正确', 'true', 'yes', '√'].includes(answer.toLowerCase());
      const no = ['错', '错误', 'false', 'no', '×'].includes(answer.toLowerCase());
      if (!yes && !no) return { ok: false, reason: '判断题答案只能是「对」或「错」' };
      finalAnswer = yes ? '对' : '错';
    }
  }

  const status = ['draft', 'approved', 'disabled'].includes(String(raw.status ?? '')) ? String(raw.status) : 'draft';
  return {
    ok: true,
    item: {
      type,
      stem: stem.slice(0, 500),
      options: toJsonString(options),
      answer: finalAnswer.slice(0, 200),
      explanation: String(raw.explanation ?? '').trim().slice(0, 500),
      difficulty: Math.min(Math.max(Number(raw.difficulty) || 1, 1), 3),
      skillTag: String(raw.skillTag ?? '').trim() || '通用',
      status,
      sourceDocTitle: raw.sourceDocTitle ? String(raw.sourceDocTitle).slice(0, 200) : null,
    },
  };
}

/** 管理端按项目筛选：undefined/all=全部，shared=仅通用（projectId=null），其它=指定项目 */
function adminProjectWhere(projectId?: string): Record<string, unknown> | undefined {
  if (!projectId || projectId === 'all') return undefined;
  if (projectId === 'shared') return { projectId: null };
  return { projectId };
}

@Injectable()
export class TrainingAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly videoService: TrainingVideoService,
    private readonly approval: ApprovalService,
  ) {}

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

  async listCourses(projectId?: string) {
    const scope = adminProjectWhere(projectId);
    const courses = await this.prisma.trainingCourse.findMany({
      ...(scope ? { where: scope } : {}),
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      include: { lessons: { orderBy: { sortOrder: 'asc' } } },
    });
    return courses.map((c) => ({
      id: c.id,
      projectId: c.projectId,
      slug: c.slug,
      title: c.title,
      summary: c.summary,
      category: c.category,
      level: c.level,
      skills: fromJsonString<string[]>(c.skills, []),
      icon: c.icon,
      color: c.color,
      coverAttachmentId: c.coverAttachmentId,
      coverCrop: c.coverCrop ? fromJsonString<Record<string, number>>(c.coverCrop, {}) : null,
      enrollmentMode: c.enrollmentMode,
      requireApproval: c.requireApproval,
      enrolledCount: c.enrolledCount,
      maxEnrollments: c.maxEnrollments,
      status: c.status,
      sortOrder: c.sortOrder,
      lessonCount: c.lessons.length,
      lessons: c.lessons.map((l) => ({
        id: l.id,
        title: l.title,
        kind: l.kind,
        videoSource: l.videoSource,
        videoUrl: l.videoUrl ?? null,
        videoConfig: fromJsonString<VideoConfig>(l.videoConfig, {}),
        videoPoster: l.videoPoster ?? null,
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
      projectId?: string | null;
      coverAttachmentId?: string | null;
      coverCrop?: { scale?: number; offsetX?: number; offsetY?: number; fit?: 'cover' | 'width' } | null;
      enrollmentMode?: string;
      requireApproval?: boolean;
      maxEnrollments?: number | null;
    },
  ) {
    if (!body.title?.trim()) throw new BadRequestException('课程标题不能为空');
    const data = {
      projectId: body.projectId || null,
      title: body.title.trim(),
      summary: body.summary ?? '',
      category: body.category ?? '基础必修',
      level: body.level ?? 1,
      skills: toJsonString(body.skills ?? []),
      icon: body.icon || 'book',
      color: body.color || '#1677ff',
      coverAttachmentId: body.coverAttachmentId || null,
      coverCrop: body.coverCrop ? toJsonString(body.coverCrop) : null,
      enrollmentMode: body.enrollmentMode ?? 'open',
      requireApproval: body.requireApproval ?? false,
      maxEnrollments: body.maxEnrollments ?? null,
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

  // ──────────────────── 首页横幅背景 ────────────────────

  /** 培训学院首页顶部横幅的背景图配置（存在 Setting 表） */
  async getHomeBanner(): Promise<{
    attachmentId: string | null;
    crop: { scale?: number; offsetX?: number; offsetY?: number; fit?: 'cover' | 'width' } | null;
  }> {
    const row = await this.prisma.setting.findFirst({
      where: { key: HOME_BANNER_KEY },
    });
    if (!row?.value) return { attachmentId: null, crop: null };
    try {
      const parsed = JSON.parse(row.value) as {
        attachmentId?: string | null;
        crop?: { scale?: number; offsetX?: number; offsetY?: number; fit?: 'cover' | 'width' } | null;
      };
      return {
        attachmentId: parsed.attachmentId ?? null,
        crop: parsed.crop ?? null,
      };
    } catch {
      return { attachmentId: null, crop: null };
    }
  }

  /** 保存首页横幅背景图配置 */
  async saveHomeBanner(body: {
    attachmentId?: string | null;
    crop?: { scale?: number; offsetX?: number; offsetY?: number; fit?: 'cover' | 'width' } | null;
  }) {
    const value = JSON.stringify({
      attachmentId: body.attachmentId ?? null,
      crop: body.crop ?? null,
    });
    const existing = await this.prisma.setting.findFirst({
      where: { key: HOME_BANNER_KEY },
    });
    if (existing) {
      await this.prisma.setting.update({ where: { id: existing.id }, data: { value } });
    } else {
      await this.prisma.setting.create({ data: { key: HOME_BANNER_KEY, value, type: 'json' } });
    }
    return this.getHomeBanner();
  }

  // ──────────────────── 报名管理 ────────────────────

  /** 某门课的报名名单 */
  async listEnrollments(courseId: string, status?: string) {
    const where: Record<string, unknown> = { courseId };
    if (status && status !== 'all') where.status = status;
    const rows = await this.prisma.trainingEnrollment.findMany({
      where,
      orderBy: [{ status: 'asc' }, { enrolledAt: 'desc' }],
    });
    return rows.map((r) => ({
      id: r.id,
      courseId: r.courseId,
      userId: r.userId,
      userName: r.userName,
      status: r.status,
      note: r.note,
      reviewNote: r.reviewNote,
      enrolledAt: r.enrolledAt,
      reviewedAt: r.reviewedAt,
    }));
  }

  /** 审核报名：通过 / 拒绝 */
  async reviewEnrollment(
    user: AuthUser,
    id: string,
    action: 'approve' | 'reject',
    reviewNote?: string,
  ) {
    const enrollment = await this.prisma.trainingEnrollment.findUnique({
      where: { id },
    });
    if (!enrollment) throw new NotFoundException('报名记录不存在');
    // 报名还在审批中心流转时，管理端直接审核要同步撤销实例，避免审批结果再次回写造成重复计数
    if (enrollment.approvalId && enrollment.status === 'pending') {
      try {
        await this.approval.cancel(enrollment.approvalId, user as unknown as AuthenticatedUser);
      } catch {
        // 审批已流转结束时忽略
      }
    }
    const status = action === 'approve' ? 'approved' : 'rejected';
    const wasApproved = enrollment.status === 'approved';
    await this.prisma.trainingEnrollment.update({
      where: { id },
      data: {
        status,
        reviewNote: reviewNote?.trim() ?? '',
        reviewedById: user.id,
        reviewedAt: new Date(),
        updatedAt: new Date(),
      },
    });
    // 通过时把课程人数 +1；从已通过改为拒绝时 -1
    if (status === 'approved' && !wasApproved) {
      await this.prisma.trainingCourse.update({
        where: { id: enrollment.courseId },
        data: { enrolledCount: { increment: 1 } },
      });
    } else if (status === 'rejected' && wasApproved) {
      await this.prisma.trainingCourse.update({
        where: { id: enrollment.courseId },
        data: { enrolledCount: { decrement: 1 } },
      });
    }
    return { id, status };
  }

  /** 批量审核 */
  async batchReviewEnrollments(
    user: AuthUser,
    body: { ids: string[]; action: 'approve' | 'reject' },
  ) {
    if (!body.ids?.length) throw new BadRequestException('请选择报名记录');
    let affected = 0;
    for (const id of body.ids) {
      await this.reviewEnrollment(user, id, body.action);
      affected += 1;
    }
    return { affected };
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
      videoSource?: string;
      videoUrl?: string | null;
      videoConfig?: string | Record<string, unknown> | null;
      videoPoster?: string | null;
      durationMin?: number;
      status?: string;
    },
  ) {
    if (!body.title?.trim()) throw new BadRequestException('课时标题不能为空');
    const course = await this.prisma.trainingCourse.findUnique({ where: { id: body.courseId } });
    if (!course) throw new NotFoundException('课程不存在');

    // 视频配置可能是 JSON 字符串（老调用）或对象（管理端表单直接提交）
    const incomingConfig: VideoConfig | null = body.videoConfig === undefined || body.videoConfig === null
      ? null
      : typeof body.videoConfig === 'string'
        ? fromJsonString<VideoConfig>(body.videoConfig, {})
        : (body.videoConfig as VideoConfig);

    if (body.id) {
      const existing = await this.prisma.trainingLesson.findUnique({
        where: { id: body.id },
        select: { videoSource: true, videoUrl: true, videoConfig: true, videoPoster: true },
      });
      if (!existing) throw new NotFoundException('课时不存在');

      // 保存前按「合并后的最终状态」校验，避免只改一个字段就绕过校验
      const nextSource = this.videoService.normalizeSource(body.videoSource ?? existing.videoSource);
      const nextUrl = body.videoUrl !== undefined ? (body.videoUrl || null) : existing.videoUrl;
      const nextConfig = incomingConfig ?? fromJsonString<VideoConfig>(existing.videoConfig, {});
      this.videoService.validate(nextSource, nextUrl, nextConfig);

      // 编辑时未传正文/摘要则不覆盖（管理端列表不返回正文，避免误清空）
      const data: {
        title: string;
        kind: string;
        durationMin: number;
        status: string;
        summary?: string;
        content?: string;
        videoSource?: string;
        videoUrl?: string | null;
        videoConfig?: string;
        videoPoster?: string | null;
      } = {
        title: body.title.trim(),
        kind: body.kind ?? 'reading',
        durationMin: body.durationMin ?? 10,
        status: body.status ?? 'published',
      };
      if (body.summary !== undefined) data.summary = body.summary;
      if (body.content !== undefined) data.content = body.content;
      if (body.videoSource !== undefined) data.videoSource = nextSource;
      if (body.videoUrl !== undefined) data.videoUrl = nextUrl;
      if (incomingConfig !== null) data.videoConfig = toJsonString(incomingConfig);
      if (body.videoPoster !== undefined) data.videoPoster = body.videoPoster || null;

      const updated = await this.prisma.trainingLesson.update({ where: { id: body.id }, data });
      this.videoService.invalidate(body.id); // 配置变了，丢掉旧的接口解析缓存
      return updated;
    }

    const source = this.videoService.normalizeSource(body.videoSource ?? 'upload');
    const url = body.videoUrl || null;
    const config = incomingConfig ?? {};
    this.videoService.validate(source, url, config);

    const maxSort = await this.prisma.trainingLesson.aggregate({
      where: { courseId: body.courseId },
      _max: { sortOrder: true },
    });
    return this.prisma.trainingLesson.create({
      data: {
        courseId: body.courseId,
        title: body.title.trim(),
        summary: body.summary ?? '',
        content: sanitizeRichHtml(body.content ?? ''),
        kind: body.kind ?? 'reading',
        videoSource: source,
        videoUrl: url,
        videoConfig: toJsonString(config),
        videoPoster: body.videoPoster || null,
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
    this.videoService.invalidate(id);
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
        icon: 'file',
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

  private buildQuestionWhere(query: { status?: string; skillTag?: string; sourceType?: string; search?: string; projectId?: string }) {
    const where: Record<string, unknown> = {};
    if (query.status) where.status = query.status;
    if (query.skillTag) where.skillTag = query.skillTag;
    if (query.sourceType) where.sourceType = query.sourceType;
    if (query.search) where.stem = { contains: query.search };
    const scope = adminProjectWhere(query.projectId);
    if (scope) Object.assign(where, scope);
    return where;
  }

  async listQuestions(query: { status?: string; skillTag?: string; sourceType?: string; search?: string; projectId?: string; page?: number; pageSize?: number }) {
    const page = Math.max(query.page ?? 1, 1);
    const pageSize = Math.min(Math.max(query.pageSize ?? 20, 1), 100);
    const where = this.buildQuestionWhere(query);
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
      projectId?: string | null;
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
      projectId: body.projectId || null,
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

  /**
   * 批量编辑：只往前端真正提交的字段上写，没提交的一律保持原样。
   * projectId 传 null 表示改为「全体通用」，不传表示不改项目归属。
   */
  async batchUpdateQuestions(
    user: AuthUser,
    body: {
      ids: string[];
      difficulty?: number;
      skillTag?: string;
      status?: string;
      type?: string;
      projectId?: string | null;
    },
  ) {
    if (!body.ids?.length) throw new BadRequestException('请选择要修改的题目');
    const data: Record<string, unknown> = {};
    if (body.type) {
      if (!['single', 'judge', 'fill'].includes(body.type)) throw new BadRequestException('题型不正确');
      data.type = body.type;
    }
    if (typeof body.difficulty === 'number') {
      data.difficulty = Math.min(Math.max(Math.round(body.difficulty), 1), 5);
    }
    if (body.skillTag?.trim()) data.skillTag = body.skillTag.trim();
    if (body.status) {
      if (!['draft', 'approved', 'disabled'].includes(body.status)) throw new BadRequestException('状态不正确');
      data.status = body.status;
      if (body.status === 'approved') {
        data.reviewedById = user.id;
        data.reviewedAt = new Date();
      }
    }
    if (body.projectId !== undefined) data.projectId = body.projectId || null;
    if (Object.keys(data).length === 0) throw new BadRequestException('请至少填写一项要修改的内容');
    const result = await this.prisma.trainingQuestion.updateMany({
      where: { id: { in: body.ids } },
      data,
    });
    return { updated: result.count };
  }

  async batchDeleteQuestions(ids: string[]) {
    if (!ids?.length) throw new BadRequestException('请选择要删除的题目');
    const result = await this.prisma.trainingQuestion.deleteMany({ where: { id: { in: ids } } });
    return { deleted: result.count };
  }

  /** 导出：按当前筛选条件全量输出（不分页），前端再选择 JSON / CSV 落盘 */
  async exportQuestions(query: { status?: string; skillTag?: string; sourceType?: string; search?: string }) {
    const rows = await this.prisma.trainingQuestion.findMany({
      where: this.buildQuestionWhere(query),
      orderBy: { createdAt: 'asc' },
    });
    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      count: rows.length,
      items: rows.map((q) => ({
        type: q.type,
        stem: q.stem,
        options: fromJsonString<Array<{ key: string; text: string }>>(q.options, []),
        answer: q.answer,
        explanation: q.explanation,
        difficulty: q.difficulty,
        skillTag: q.skillTag,
        status: q.status,
        sourceType: q.sourceType,
        sourceDocTitle: q.sourceDocTitle,
      })),
    };
  }

  /** 导入：逐条校验，支持跳过重复 / 覆盖 / 全部追加，返回逐条错误而不是整批失败 */
  async importQuestions(
    user: AuthUser,
    body: {
      items: Array<Record<string, unknown>>;
      mode?: 'skip' | 'overwrite' | 'append';
      sourceType?: string;
    },
  ) {
    const items = Array.isArray(body.items) ? body.items : [];
    if (items.length === 0) throw new BadRequestException('没有可导入的题目');
    if (items.length > 1000) throw new BadRequestException('单次最多导入 1000 道题，请分批导入');
    const mode = body.mode ?? 'skip';
    const sourceType = String(body.sourceType || 'import');

    const existing = await this.prisma.trainingQuestion.findMany({ select: { id: true, type: true, stem: true } });
    const index = new Map(existing.map((q) => [`${q.type}::${q.stem}`, q.id]));
    const errors: Array<{ row: number; reason: string }> = [];
    let created = 0;
    let updated = 0;
    let skipped = 0;

    for (const [i, raw] of items.entries()) {
      const parsed = normalizeImportQuestion(raw);
      if (!parsed.ok) {
        errors.push({ row: i + 1, reason: parsed.reason });
        continue;
      }
      const item = parsed.item;
      const key = `${item.type}::${item.stem}`;
      const duplicateId = mode === 'append' ? undefined : index.get(key);
      if (duplicateId) {
        if (mode === 'skip') {
          skipped += 1;
          continue;
        }
        await this.prisma.trainingQuestion.update({ where: { id: duplicateId }, data: item });
        updated += 1;
        continue;
      }
      const createdRow = await this.prisma.trainingQuestion.create({
        data: { ...item, sourceType, createdById: user?.id ?? null },
      });
      index.set(key, createdRow.id);
      created += 1;
    }
    return { total: items.length, created, updated, skipped, errors };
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

  // ──────────────────── 演练场景管理 ────────────────────

  /** 管理端场景列表（按项目筛选） */
  async listScenarios(projectId?: string) {
    const scope = adminProjectWhere(projectId);
    const scenarios = await this.prisma.trainingScenario.findMany({
      ...(scope ? { where: scope } : {}),
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    return scenarios.map((s) => {
      // 管理端编辑需要回显阶段与话术选项，否则保存基础信息时会被空 stages 覆盖
      const stages = fromJsonString<Array<{
        name: string;
        goal: string;
        customer: string;
        options: Array<{ text: string; score: number; feedback: string }>;
      }>>(s.stages, []);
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
        skillFocus: fromJsonString<string[]>(s.skillFocus, []),
        stages,
        stageCount: stages.length,
        sortOrder: s.sortOrder,
        status: s.status,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
      };
    });
  }

  /** 新增/更新演练场景 */
  async upsertScenario(
    user: AuthUser,
    body: {
      id?: string;
      title: string;
      intro?: string;
      difficulty?: number;
      customerName?: string;
      customerRole?: string;
      customerMood?: string;
      skillFocus?: string[];
      stages?: unknown[];
      sortOrder?: number;
      status?: string;
      projectId?: string | null;
    },
  ) {
    if (!body.title?.trim()) throw new BadRequestException('场景标题不能为空');
    const data = {
      projectId: body.projectId || null,
      title: body.title.trim(),
      intro: body.intro ?? '',
      difficulty: body.difficulty ?? 2,
      customerName: body.customerName ?? '',
      customerRole: body.customerRole ?? '',
      customerMood: body.customerMood ?? '',
      skillFocus: toJsonString(body.skillFocus ?? []),
      stages: toJsonString(body.stages ?? []),
      sortOrder: body.sortOrder ?? 0,
      status: body.status ?? 'published',
    };
    if (body.id) {
      return this.prisma.trainingScenario.update({ where: { id: body.id }, data });
    }
    return this.prisma.trainingScenario.create({
      data: { ...data, slug: `scenario-${Date.now()}` },
    });
  }

  async deleteScenario(id: string) {
    await this.prisma.trainingScenario.delete({ where: { id } });
    return { deleted: true };
  }

  async listExams(projectId?: string) {
    const scope = adminProjectWhere(projectId);
    const exams = await this.prisma.trainingExam.findMany({
      ...(scope ? { where: scope } : {}),
      orderBy: [{ level: 'asc' }, { createdAt: 'asc' }],
    });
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
      retakeLimit?: number;
      shuffle?: boolean;
      status?: string;
      projectId?: string | null;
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
      retakeLimit: Math.max(body.retakeLimit ?? 0, 0),
      shuffle: Boolean(body.shuffle),
      status: body.status ?? 'published',
      projectId: body.projectId || null,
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
    // 首次进入时把内置徽章补齐，否则管理端看到的是空列表
    await ensureBadgeCatalog(this.prisma);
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

  /** 后台帖子列表：置顶优先、最新在前，带点赞数与评论数（不返回点赞人列表） */
  async listPosts(query: { topic?: string; search?: string } = {}) {
    const where: Record<string, any> = {};
    if (query.topic) where.topic = query.topic;
    const keyword = query.search?.trim();
    if (keyword) {
      where.OR = [
        { title: { contains: keyword } },
        { body: { contains: keyword } },
        { authorName: { contains: keyword } },
      ];
    }
    const posts = await this.prisma.trainingPost.findMany({
      where,
      orderBy: [{ pinned: 'desc' }, { createdAt: 'desc' }],
      take: 200,
      include: { _count: { select: { comments: true } } },
    });
    return posts.map((p) => ({
      id: p.id,
      authorName: p.authorName,
      topic: p.topic,
      title: p.title,
      body: p.body,
      pinned: p.pinned,
      likeCount: p.likeCount,
      commentCount: p._count.comments,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    }));
  }

  /** 编辑帖子（标题 / 正文 / 话题 / 置顶） */
  async upsertPost(body: { id: string; title?: string; body?: string; topic?: string; pinned?: boolean }) {
    if (!body.id) throw new BadRequestException('缺少帖子 ID');
    const exists = await this.prisma.trainingPost.findUnique({ where: { id: body.id }, select: { id: true } });
    if (!exists) throw new NotFoundException('帖子不存在');
    const data: Record<string, any> = {};
    if (body.title !== undefined) {
      if (!body.title.trim()) throw new BadRequestException('帖子标题不能为空');
      data.title = body.title.trim();
    }
    if (body.body !== undefined) data.body = body.body;
    if (body.topic !== undefined) data.topic = body.topic?.trim() || '其他';
    if (body.pinned !== undefined) data.pinned = body.pinned;
    if (Object.keys(data).length === 0) throw new BadRequestException('没有需要更新的内容');
    const updated = await this.prisma.trainingPost.update({
      where: { id: body.id },
      data,
      include: { _count: { select: { comments: true } } },
    });
    return {
      id: updated.id,
      authorName: updated.authorName,
      topic: updated.topic,
      title: updated.title,
      body: updated.body,
      pinned: updated.pinned,
      likeCount: updated.likeCount,
      commentCount: updated._count.comments,
      createdAt: updated.createdAt,
      updatedAt: updated.updatedAt,
    };
  }

  /** 删除帖子（连带楼层评论，避免留下孤儿评论） */
  async deletePost(id: string) {
    const exists = await this.prisma.trainingPost.findUnique({ where: { id }, select: { id: true } });
    if (!exists) throw new NotFoundException('帖子不存在');
    await this.prisma.trainingComment.deleteMany({ where: { postId: id } });
    await this.prisma.trainingPost.delete({ where: { id } });
    return { deleted: true };
  }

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
