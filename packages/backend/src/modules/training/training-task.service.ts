import { randomBytes } from 'crypto';
import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { fromJsonString, formatPersonName, toJsonString } from '../../common/utils';
import { NotificationsService } from '../notifications/notifications.service';
import {
  employeeWhereOfServiceProjects,
  serviceProjectIdOfEmployee,
} from './project-scope.util';

interface Actor {
  id: string;
  username?: string;
  firstName?: string | null;
  lastName?: string | null;
}

export interface SurveyQuestion {
  id: string;
  type: 'single' | 'multi' | 'text';
  title: string;
  options?: string[];
  required?: boolean;
}

const KIND_LABEL: Record<string, string> = { course: '课程', exam: '考试', scenario: '情景演练' };

@Injectable()
export class TrainingTaskService {
  private readonly logger = new Logger(TrainingTaskService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  private nameOf(user?: { username?: string; firstName?: string | null; lastName?: string | null } | null): string {
    if (!user) return '';
    return formatPersonName({ firstName: user.firstName ?? null, lastName: user.lastName ?? null, username: user.username ?? '' });
  }

  // ──────────────────── 覆盖范围解析 ────────────────────

  /** 解析任务覆盖的学员名单：指定人 ∪ 项目成员 ∪ 新人（近 N 天入职） */
  private async resolveTaskUsers(task: {
    userIds: string;
    projectIds: string;
    newbieOnly: boolean;
    newbieDays: number;
  }): Promise<string[]> {
    const ids = new Set(fromJsonString<string[]>(task.userIds, []));
    const projectIds = fromJsonString<string[]>(task.projectIds, []).filter(Boolean);
    if (projectIds.length) {
      // 任务的 projectIds 是服务项目 ID，员工档案存的是 HRMS 项目 ID，需要换算
      const where = employeeWhereOfServiceProjects(projectIds) ?? {};
      const employees = await this.prisma.hrmsEmployee.findMany({
        where: { ...where, userId: { not: null } },
        select: { userId: true },
      });
      employees.forEach((e) => e.userId && ids.add(e.userId));
    }
    if (task.newbieOnly) {
      const since = new Date(Date.now() - Math.max(task.newbieDays, 1) * 86400_000);
      const newbies = await this.prisma.hrmsEmployee.findMany({
        where: { userId: { not: null }, hireDate: { gte: since } },
        select: { userId: true },
      });
      newbies.forEach((e) => e.userId && ids.add(e.userId));
    }
    return Array.from(ids).filter(Boolean);
  }

  /** 幂等补齐任务的学员记录（读任务列表 / 我的任务时都会调用） */
  private async ensureItems(task: {
    id: string;
    userIds: string;
    projectIds: string;
    newbieOnly: boolean;
    newbieDays: number;
    status: string;
  }) {
    if (task.status !== 'published') return;
    const userIds = await this.resolveTaskUsers(task);
    if (!userIds.length) return;
    const existing = await this.prisma.trainingTaskItem.findMany({
      where: { taskId: task.id, userId: { in: userIds } },
      select: { userId: true },
    });
    const have = new Set(existing.map((e) => e.userId));
    const missing = userIds.filter((id) => !have.has(id));
    if (missing.length) {
      await this.prisma.trainingTaskItem.createMany({
        data: missing.map((userId) => ({ taskId: task.id, userId })),
      });
    }
  }

  /** 管理端项目下拉（课程/题库/考试归属 + 任务覆盖范围共用） */
  async listProjects() {
    const projects = await this.prisma.serviceProject.findMany({
      select: { id: true, name: true, code: true, status: true },
      orderBy: { createdAt: 'asc' },
    });
    return projects;
  }

  // ──────────────────── 管理端：任务 ────────────────────

  async listTasks() {
    const tasks = await this.prisma.trainingTask.findMany({
      orderBy: { createdAt: 'desc' },
      include: { _count: { select: { items: true } } },
    });
    const taskIds = tasks.map((t) => t.id);
    const doneAgg = await this.prisma.trainingTaskItem.groupBy({
      by: ['taskId'],
      where: { taskId: { in: taskIds }, done: true },
      _count: { _all: true },
    });
    const doneMap = new Map(doneAgg.map((d) => [d.taskId, d._count._all]));
    // 补齐最新覆盖范围
    await Promise.all(tasks.map((t) => this.ensureItems(t)));
    const freshCounts = await this.prisma.trainingTaskItem.groupBy({
      by: ['taskId'],
      where: { taskId: { in: taskIds } },
      _count: { _all: true },
    });
    const totalMap = new Map(freshCounts.map((d) => [d.taskId, d._count._all]));

    // 填充目标标题
    const courseIds = tasks.filter((t) => t.kind === 'course').map((t) => t.targetId);
    const examIds = tasks.filter((t) => t.kind === 'exam').map((t) => t.targetId);
    const scenarioIds = tasks.filter((t) => t.kind === 'scenario').map((t) => t.targetId);
    const [courses, exams, scenarios] = await Promise.all([
      courseIds.length ? this.prisma.trainingCourse.findMany({ where: { id: { in: courseIds } }, select: { id: true, title: true } }) : [],
      examIds.length ? this.prisma.trainingExam.findMany({ where: { id: { in: examIds } }, select: { id: true, title: true } }) : [],
      scenarioIds.length ? this.prisma.trainingScenario.findMany({ where: { id: { in: scenarioIds } }, select: { id: true, title: true } }) : [],
    ]);
    const titleMap = new Map<string, string>();
    [...courses, ...exams, ...scenarios].forEach((x) => titleMap.set(x.id, x.title));

    return tasks.map((t) => {
      const total = totalMap.get(t.id) ?? t._count.items;
      const done = doneMap.get(t.id) ?? 0;
      return {
        id: t.id,
        title: t.title,
        description: t.description,
        kind: t.kind,
        kindLabel: KIND_LABEL[t.kind] ?? t.kind,
        targetId: t.targetId,
        targetTitle: titleMap.get(t.targetId) ?? '（内容已删除）',
        userIds: fromJsonString<string[]>(t.userIds, []),
        projectIds: fromJsonString<string[]>(t.projectIds, []),
        newbieOnly: t.newbieOnly,
        newbieDays: t.newbieDays,
        required: t.required,
        dueDate: t.dueDate,
        status: t.status,
        createdAt: t.createdAt,
        learnerTotal: total,
        doneTotal: done,
        overdue: Boolean(t.dueDate && t.dueDate < new Date() && done < total),
      };
    });
  }

  async upsertTask(
    user: Actor,
    body: {
      id?: string;
      title: string;
      description?: string;
      kind?: string;
      targetId?: string;
      userIds?: string[];
      projectIds?: string[];
      newbieOnly?: boolean;
      newbieDays?: number;
      required?: boolean;
      dueDate?: string | null;
      status?: string;
    },
  ) {
    if (!body.title?.trim()) throw new BadRequestException('请填写任务标题');
    const kind = ['course', 'exam', 'scenario'].includes(body.kind ?? '') ? body.kind! : 'course';
    if (!body.targetId) throw new BadRequestException('请选择任务内容');
    const dueDate = body.dueDate ? new Date(body.dueDate) : null;
    const data = {
      title: body.title.trim(),
      description: body.description ?? '',
      kind,
      targetId: body.targetId,
      userIds: toJsonString(body.userIds ?? []),
      projectIds: toJsonString(body.projectIds ?? []),
      newbieOnly: Boolean(body.newbieOnly),
      newbieDays: Math.min(Math.max(body.newbieDays ?? 30, 1), 365),
      required: body.required !== false,
      dueDate,
      status: body.status === 'draft' ? 'draft' : 'published',
    };

    let task;
    if (body.id) {
      task = await this.prisma.trainingTask.update({ where: { id: body.id }, data });
    } else {
      task = await this.prisma.trainingTask.create({ data: { ...data, createdById: user.id } });
    }
    if (task.status === 'published') {
      await this.ensureItems(task);
      // 新建时通知覆盖学员
      if (!body.id) {
        const userIds = await this.resolveTaskUsers(task);
        if (userIds.length) {
          await this.notifications
            .createMany({
              userIds,
              type: 'training_task_assigned',
              title: `新培训任务：${task.title}`,
              message: `${KIND_LABEL[kind] ?? kind}「${data.title}」${data.required ? '（必修）' : '（选修）'}${
                dueDate ? `，请在 ${dueDate.toISOString().slice(0, 10)} 前完成` : ''
              }，前往培训学院处理`,
              createdById: user.id,
              data: { event: 'training_task_assigned', taskId: task.id, route: '/training/tasks' },
            })
            .catch((error) => this.logger.warn(`培训任务通知失败：${error instanceof Error ? error.message : error}`));
        }
      }
    }
    return { id: task.id };
  }

  async deleteTask(id: string) {
    await this.prisma.trainingTask.delete({ where: { id } }).catch(() => null);
    return { deleted: true };
  }

  async taskLearners(taskId: string) {
    const task = await this.prisma.trainingTask.findUnique({ where: { id: taskId } });
    if (!task) throw new NotFoundException('任务不存在');
    await this.ensureItems(task);
    const items = await this.prisma.trainingTaskItem.findMany({
      where: { taskId },
      orderBy: { createdAt: 'asc' },
    });
    const userIds = items.map((i) => i.userId);
    const [users, employees] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, username: true, firstName: true, lastName: true } }),
      this.prisma.hrmsEmployee.findMany({
        where: { userId: { in: userIds } },
        select: { userId: true, projectId: true, project: { select: { serviceProjectId: true } } },
      }),
    ]);
    const userMap = new Map(users.map((u) => [u.id, u]));
    const projectMap = new Map(employees.map((e) => [e.userId, serviceProjectIdOfEmployee(e)]));
    return items.map((item) => ({
      id: item.id,
      userId: item.userId,
      name: this.nameOf(userMap.get(item.userId)),
      projectId: projectMap.get(item.userId) ?? null,
      done: item.done,
      doneAt: item.doneAt,
      progress: item.progress,
      overdue: Boolean(task.dueDate && !item.done && task.dueDate < new Date()),
    }));
  }

  async remindTask(taskId: string, user: Actor) {
    const task = await this.prisma.trainingTask.findUnique({ where: { id: taskId } });
    if (!task) throw new NotFoundException('任务不存在');
    await this.ensureItems(task);
    const pending = await this.prisma.trainingTaskItem.findMany({
      where: { taskId, done: false },
      select: { userId: true },
    });
    if (!pending.length) return { reminded: 0 };
    await this.notifications
      .createMany({
        userIds: pending.map((p) => p.userId),
        type: 'training_task_reminder',
        title: `培训任务提醒：${task.title}`,
        message: `${KIND_LABEL[task.kind] ?? task.kind}任务还未完成${task.dueDate ? `，截止 ${task.dueDate.toISOString().slice(0, 10)}` : ''}，请尽快处理`,
        createdById: user.id,
        data: { event: 'training_task_reminder', taskId: task.id, route: '/training/tasks' },
      })
      .catch((error) => this.logger.warn(`任务提醒失败：${error instanceof Error ? error.message : error}`));
    await this.prisma.trainingTaskItem.updateMany({
      where: { taskId, done: false },
      data: { remindedAt: new Date() },
    });
    return { reminded: pending.length };
  }

  // ──────────────────── 学员端：我的任务 ────────────────────

  async myTasks(user: Actor) {
    // 补齐所有进行中任务对自己的记录
    const tasks = await this.prisma.trainingTask.findMany({ where: { status: 'published' } });
    await Promise.all(tasks.map((t) => this.ensureItems(t)));
    // employees 仅用于并行加载，这里不需要解构其结果
    const [items] = await Promise.all([
      this.prisma.trainingTaskItem.findMany({
        where: { userId: user.id },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.hrmsEmployee.findFirst({
        where: { userId: user.id },
        select: { hireDate: true },
      }),
    ]);
    const taskMap = new Map(tasks.map((t) => [t.id, t]));
    const result: Array<{
      id: string; taskId: string; title: string; description: string; kind: string; kindLabel: string;
      targetId: string; targetTitle: string; required: boolean; dueDate: Date | null;
      done: boolean; doneAt: Date | null; progress: number; overdue: boolean; newbie: boolean;
    }> = [];
    for (const item of items) {
      const task = taskMap.get(item.taskId);
      if (!task) continue;
      let targetTitle = '';
      if (task.kind === 'course') {
        const c = await this.prisma.trainingCourse.findUnique({ where: { id: task.targetId }, select: { title: true } });
        targetTitle = c?.title ?? '（课程已删除）';
      } else if (task.kind === 'exam') {
        const e = await this.prisma.trainingExam.findUnique({ where: { id: task.targetId }, select: { title: true } });
        targetTitle = e?.title ?? '（考试已删除）';
      } else {
        const s = await this.prisma.trainingScenario.findUnique({ where: { id: task.targetId }, select: { title: true } });
        targetTitle = s?.title ?? '（情景已删除）';
      }
      result.push({
        id: item.id,
        taskId: task.id,
        title: task.title,
        description: task.description,
        kind: task.kind,
        kindLabel: KIND_LABEL[task.kind] ?? task.kind,
        targetId: task.targetId,
        targetTitle,
        required: task.required,
        dueDate: task.dueDate,
        done: item.done,
        doneAt: item.doneAt,
        progress: item.progress,
        overdue: Boolean(task.dueDate && !item.done && task.dueDate < new Date()),
        newbie: task.newbieOnly,
      });
    }
    // 必修未完成在前，然后按截止时间升序
    result.sort((a, b) => {
      if (a.done !== b.done) return a.done ? 1 : -1;
      if (!a.done && a.required !== b.required) return a.required ? -1 : 1;
      const ad = a.dueDate?.getTime() ?? Infinity;
      const bd = b.dueDate?.getTime() ?? Infinity;
      return ad - bd;
    });
    return result;
  }

  /** 课程课时完成时同步任务进度；课程全部学完 → 任务完成 + 发课程证书 */
  async syncCourseLessonDone(userId: string, courseId: string) {
    try {
      const [course, lessonTotal, doneCount] = await Promise.all([
        this.prisma.trainingCourse.findUnique({ where: { id: courseId }, select: { title: true } }),
        this.prisma.trainingLesson.count({ where: { courseId, status: 'published' } }),
        this.prisma.trainingLessonProgress.count({ where: { userId, courseId, done: true } }),
      ]);
      if (!course || lessonTotal === 0) return;
      const progress = Math.round((doneCount / lessonTotal) * 100);
      const finished = doneCount >= lessonTotal;
      const items = await this.prisma.trainingTaskItem.findMany({
        where: { userId, done: false, task: { kind: 'course', targetId: courseId, status: 'published' } },
        select: { id: true },
      });
      if (items.length) {
        await this.prisma.trainingTaskItem.updateMany({
          where: { id: { in: items.map((i) => i.id) } },
          data: finished ? { done: true, doneAt: new Date(), progress: 100 } : { progress },
        });
      } else if (!finished) {
        // 未完成的任务行可能还没生成，这里不动（读取我的任务时会补齐并带出 progress）
      }
      if (finished) {
        await this.issueCertificate(userId, 'course', courseId, course.title, null);
      }
    } catch (error) {
      this.logger.warn(`同步课程任务进度失败：${error instanceof Error ? error.message : error}`);
    }
  }

  /** 考试通过时：同步任务 + 发证书 */
  async syncExamPassed(userId: string, examId: string, score: number) {
    try {
      const exam = await this.prisma.trainingExam.findUnique({ where: { id: examId }, select: { title: true } });
      if (!exam) return;
      await this.prisma.trainingTaskItem.updateMany({
        where: { userId, done: false, task: { kind: 'exam', targetId: examId, status: 'published' } },
        data: { done: true, doneAt: new Date(), progress: 100 },
      });
      await this.issueCertificate(userId, 'exam', examId, exam.title, score);
    } catch (error) {
      this.logger.warn(`同步考试任务失败：${error instanceof Error ? error.message : error}`);
    }
  }

  // ──────────────────── 证书 ────────────────────

  async issueCertificate(
    userId: string,
    sourceType: 'course' | 'exam',
    sourceId: string,
    sourceTitle: string,
    score: number | null,
  ) {
    const existing = await this.prisma.trainingCertificate.findUnique({
      where: { userId_sourceType_sourceId: { userId, sourceType, sourceId } },
    });
    if (existing) {
      if (sourceType === 'exam' && score !== null && score > (existing.score ?? 0)) {
        return this.prisma.trainingCertificate.update({ where: { id: existing.id }, data: { score } });
      }
      return existing;
    }
    const serialNo = `CERT-${sourceType === 'exam' ? 'E' : 'C'}-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomBytes(3)
      .toString('hex')
      .slice(0, 5)
      .toUpperCase()}`;
    const cert = await this.prisma.trainingCertificate.create({
      data: { userId, sourceType, sourceId, sourceTitle, score, serialNo },
    });
    await this.notifications
      .createMany({
        userIds: [userId],
        type: 'training_certificate',
        title: `恭喜获得证书：${sourceTitle}`,
        message: `证书编号 ${serialNo}，可在培训学院「我的证书」中查看`,
        data: { event: 'training_certificate', certificateId: cert.id, route: '/training/certificates' },
      })
      .catch((error) => this.logger.warn(`证书通知失败：${error instanceof Error ? error.message : error}`));
    return cert;
  }

  async myCertificates(user: Actor) {
    return this.prisma.trainingCertificate.findMany({
      where: { userId: user.id },
      orderBy: { issuedAt: 'desc' },
    });
  }

  async listCertificates(params: { userId?: string; sourceType?: string }) {
    const where: Record<string, unknown> = {};
    if (params.userId) where.userId = params.userId;
    if (params.sourceType) where.sourceType = params.sourceType;
    const certs = await this.prisma.trainingCertificate.findMany({ where, orderBy: { issuedAt: 'desc' }, take: 500 });
    const users = await this.prisma.user.findMany({
      where: { id: { in: Array.from(new Set(certs.map((c) => c.userId))) } },
      select: { id: true, username: true, firstName: true, lastName: true },
    });
    const userMap = new Map(users.map((u) => [u.id, u]));
    return certs.map((c) => ({ ...c, userName: this.nameOf(userMap.get(c.userId)) }));
  }

  // ──────────────────── 课程评论 ────────────────────

  async listCourseComments(courseId: string) {
    return this.prisma.trainingCourseComment.findMany({
      where: { courseId, status: 'visible' },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async postCourseComment(user: Actor, courseId: string, body: { rating?: number; body: string }) {
    const text = String(body.body ?? '').trim();
    if (!text) throw new BadRequestException('请填写评论内容');
    const course = await this.prisma.trainingCourse.findUnique({ where: { id: courseId }, select: { id: true } });
    if (!course) throw new NotFoundException('课程不存在');
    // 每人每课程一条，重复提交视为更新
    const existing = await this.prisma.trainingCourseComment.findFirst({
      where: { courseId, userId: user.id },
    });
    const rating = Math.min(Math.max(Math.round(body.rating ?? 5), 1), 5);
    if (existing) {
      return this.prisma.trainingCourseComment.update({
        where: { id: existing.id },
        data: { rating, body: text },
      });
    }
    return this.prisma.trainingCourseComment.create({
      data: {
        courseId,
        userId: user.id,
        authorName: this.nameOf(user),
        rating,
        body: text,
      },
    });
  }

  async listAllComments(params: { courseId?: string; status?: string }) {
    const where: Record<string, unknown> = {};
    if (params.courseId) where.courseId = params.courseId;
    if (params.status) where.status = params.status;
    const comments = await this.prisma.trainingCourseComment.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 300,
    });
    const courseIds = Array.from(new Set(comments.map((c) => c.courseId)));
    const courses = await this.prisma.trainingCourse.findMany({
      where: { id: { in: courseIds } },
      select: { id: true, title: true },
    });
    const courseMap = new Map(courses.map((c) => [c.id, c.title]));
    return comments.map((c) => ({ ...c, courseTitle: courseMap.get(c.courseId) ?? '（已删除）' }));
  }

  async reviewComment(id: string, action: 'reply' | 'hide' | 'show', reply?: string) {
    const comment = await this.prisma.trainingCourseComment.findUnique({ where: { id } });
    if (!comment) throw new NotFoundException('评论不存在');
    if (action === 'reply') {
      if (!reply?.trim()) throw new BadRequestException('请填写回复内容');
      return this.prisma.trainingCourseComment.update({
        where: { id },
        data: { reply: reply.trim(), repliedAt: new Date() },
      });
    }
    return this.prisma.trainingCourseComment.update({
      where: { id },
      data: { status: action === 'hide' ? 'hidden' : 'visible' },
    });
  }

  // ──────────────────── 问卷 ────────────────────

  async listSurveys() {
    const surveys = await this.prisma.trainingSurvey.findMany({ orderBy: { createdAt: 'desc' } });
    const counts = await this.prisma.trainingSurveyResponse.groupBy({
      by: ['surveyId'],
      _count: { _all: true },
    });
    const countMap = new Map(counts.map((c) => [c.surveyId, c._count._all]));
    return surveys.map((s) => ({
      id: s.id,
      title: s.title,
      description: s.description,
      questionCount: fromJsonString<SurveyQuestion[]>(s.questions, []).length,
      responseCount: countMap.get(s.id) ?? 0,
      status: s.status,
      createdAt: s.createdAt,
    }));
  }

  async upsertSurvey(
    body: {
      id?: string;
      title: string;
      description?: string;
      questions?: SurveyQuestion[];
      status?: string;
    },
  ) {
    if (!body.title?.trim()) throw new BadRequestException('请填写问卷标题');
    const questions = (body.questions ?? []).filter((q) => q.title?.trim());
    if (!questions.length) throw new BadRequestException('至少配置一个问卷问题');
    const data = {
      title: body.title.trim(),
      description: body.description ?? '',
      questions: toJsonString(questions),
      status: body.status === 'draft' ? 'draft' : 'published',
    };
    const survey = body.id
      ? await this.prisma.trainingSurvey.update({ where: { id: body.id }, data })
      : await this.prisma.trainingSurvey.create({ data });
    return { id: survey.id };
  }

  async deleteSurvey(id: string) {
    await this.prisma.trainingSurveyResponse.deleteMany({ where: { surveyId: id } });
    await this.prisma.trainingSurvey.delete({ where: { id } }).catch(() => null);
    return { deleted: true };
  }

  async surveyResponses(surveyId: string) {
    const survey = await this.prisma.trainingSurvey.findUnique({ where: { id: surveyId } });
    if (!survey) throw new NotFoundException('问卷不存在');
    const responses = await this.prisma.trainingSurveyResponse.findMany({
      where: { surveyId },
      orderBy: { createdAt: 'desc' },
    });
    const questions = fromJsonString<SurveyQuestion[]>(survey.questions, []);
    // 单选题统计
    const stats = questions
      .filter((q) => q.type === 'single')
      .map((q) => ({
        id: q.id,
        title: q.title,
        options: (q.options ?? []).map((opt) => ({
          text: opt,
          count: responses.filter((r) => {
            const ans = fromJsonString<Array<{ id: string; value: unknown }>>(r.answers, []);
            return ans.find((a) => a.id === q.id)?.value === opt;
          }).length,
        })),
      }));
    return {
      survey: { id: survey.id, title: survey.title, questions },
      stats,
      responses: responses.map((r) => ({
        id: r.id,
        userName: r.userName,
        answers: fromJsonString<Array<{ id: string; value: unknown }>>(r.answers, []),
        createdAt: r.createdAt,
      })),
    };
  }

  async listSurveysForMe() {
    return this.prisma.trainingSurvey.findMany({ where: { status: 'published' }, orderBy: { createdAt: 'desc' } });
  }

  async submitSurvey(user: Actor, surveyId: string, answers: Array<{ id: string; value: string | string[] }>) {
    const survey = await this.prisma.trainingSurvey.findFirst({ where: { id: surveyId, status: 'published' } });
    if (!survey) throw new NotFoundException('问卷不存在或已下线');
    const questions = fromJsonString<SurveyQuestion[]>(survey.questions, []);
    for (const q of questions) {
      if (!q.required) continue;
      const hit = answers.find((a) => a.id === q.id);
      const value = hit?.value;
      const empty = Array.isArray(value) ? value.length === 0 : !value;
      if (empty) throw new BadRequestException(`请回答：${q.title}`);
    }
    const existing = await this.prisma.trainingSurveyResponse.findUnique({
      where: { surveyId_userId: { surveyId, userId: user.id } },
    });
    if (existing) throw new ForbiddenException('已提交过该问卷');
    await this.prisma.trainingSurveyResponse.create({
      data: { surveyId, userId: user.id, userName: this.nameOf(user), answers: toJsonString(answers) },
    });
    return { success: true };
  }

  // ──────────────────── 报表 ────────────────────

  async reportCourses() {
    const courses = await this.prisma.trainingCourse.findMany({
      include: { lessons: { where: { status: 'published' }, select: { id: true } } },
    });
    const result: Array<Record<string, unknown>> = [];
    for (const c of courses) {
      const lessonTotal = c.lessons.length;
      const learners = await this.prisma.trainingLessonProgress.groupBy({
        by: ['userId'],
        where: { courseId: c.id },
        _count: { _all: true },
        _sum: { durationSec: true },
      });
      let finished = 0;
      for (const l of learners) {
        const done = await this.prisma.trainingLessonProgress.count({
          where: { courseId: c.id, userId: l.userId, done: true },
        });
        if (lessonTotal > 0 && done >= lessonTotal) finished += 1;
      }
      const totalSec = learners.reduce((sum, l) => sum + (l._sum.durationSec ?? 0), 0);
      result.push({
        课程: c.title,
        分类: c.category,
        状态: c.status,
        课时数: lessonTotal,
        学习人数: learners.length,
        完成人数: finished,
        完成率: learners.length ? `${Math.round((finished / learners.length) * 100)}%` : '-',
        总学习时长: `${Math.round(totalSec / 60)} 分钟`,
      });
    }
    return result;
  }

  async reportExams() {
    const exams = await this.prisma.trainingExam.findMany();
    const result: Array<Record<string, unknown>> = [];
    for (const e of exams) {
      const agg = await this.prisma.trainingAttempt.aggregate({
        where: { examId: e.id, kind: 'exam' },
        _count: { _all: true },
        _avg: { score: true },
      });
      const passed = await this.prisma.trainingAttempt.count({ where: { examId: e.id, kind: 'exam', passed: true } });
      result.push({
        考试: e.title,
        状态: e.status,
        及格分: e.passScore,
        考试人次: agg._count._all,
        平均分: agg._avg.score ? Math.round(agg._avg.score) : '-',
        通过人次: passed,
        通过率: agg._count._all ? `${Math.round((passed / agg._count._all) * 100)}%` : '-',
      });
    }
    return result;
  }

  async reportLearners() {
    const users = await this.prisma.user.findMany({
      select: { id: true, username: true, firstName: true, lastName: true },
    });
    const [xpAgg, progressAgg, attempts, certs, taskItems, employees, serviceProjects] = await Promise.all([
      this.prisma.trainingXpLog.groupBy({ by: ['userId'], _sum: { amount: true } }),
      this.prisma.trainingLessonProgress.groupBy({
        by: ['userId'],
        where: { done: true },
        _count: { _all: true },
      }),
      this.prisma.trainingAttempt.groupBy({ by: ['userId'], where: { kind: 'exam', passed: true }, _count: { _all: true } }),
      this.prisma.trainingCertificate.groupBy({ by: ['userId'], _count: { _all: true } }),
      this.prisma.trainingTaskItem.groupBy({ by: ['userId'], where: { done: true }, _count: { _all: true } }),
      this.prisma.hrmsEmployee.findMany({
        select: { userId: true, projectId: true, project: { select: { serviceProjectId: true } } },
      }),
      this.prisma.serviceProject.findMany({ select: { id: true, name: true } }),
    ]);
    const xpMap = new Map(xpAgg.map((x) => [x.userId, x._sum.amount ?? 0]));
    const lessonMap = new Map(progressAgg.map((x) => [x.userId, x._count._all]));
    const examMap = new Map(attempts.map((x) => [x.userId, x._count._all]));
    const certMap = new Map(certs.map((x) => [x.userId, x._count._all]));
    const taskMap = new Map(taskItems.map((x) => [x.userId, x._count._all]));
    const projectNameMap = new Map(serviceProjects.map((p) => [p.id, p.name]));
    // 员工档案里的项目 ID 是 HRMS 项目，导出的「所属项目」要显示成培训侧的服务项目名称
    const projectMap = new Map(
      employees.map((e) => {
        const serviceProjectId = serviceProjectIdOfEmployee(e);
        return [e.userId, (serviceProjectId && projectNameMap.get(serviceProjectId)) || '-'];
      }),
    );
    return users
      .filter((u) => (xpMap.get(u.id) ?? 0) > 0 || (lessonMap.get(u.id) ?? 0) > 0)
      .map((u) => ({
        姓名: this.nameOf(u),
        账号: u.username,
        所属项目: projectMap.get(u.id) ?? '-',
        经验值: xpMap.get(u.id) ?? 0,
        完成课时: lessonMap.get(u.id) ?? 0,
        通过考试: examMap.get(u.id) ?? 0,
        证书数: certMap.get(u.id) ?? 0,
        完成任务: taskMap.get(u.id) ?? 0,
      }));
  }
}
