import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { TrainingService } from './training.service';
import { TrainingAdminService } from './training-admin.service';
import { TrainingQuizgenService } from './training-quizgen.service';
import { TrainingVideoService } from './training-video.service';
import { TrainingLlmService } from './training-llm.service';
import {
  CurrentUser,
  AuthenticatedUser,
} from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { Public } from '../../common/decorators/public.decorator';

/**
 * 学习端：所有已登录用户可用（不挂权限装饰器，JwtAuthGuard 全局生效）
 */
@ApiTags('培训学院')
@ApiBearerAuth('access-token')
@Controller('training')
export class TrainingController {
  constructor(
    private readonly trainingService: TrainingService,
    private readonly quizgenService: TrainingQuizgenService,
    private readonly videoService: TrainingVideoService,
  ) {}

  // ── 工作台 ──
  @Get('overview')
  @ApiOperation({ summary: '学习工作台概览' })
  overview(@CurrentUser() user?: AuthenticatedUser) {
    return this.trainingService.overview(user as AuthenticatedUser);
  }

  @Get('leaderboard')
  @ApiOperation({ summary: '经验排行榜' })
  leaderboard() {
    return this.trainingService.leaderboard();
  }

  // ── 课程 ──
  @Get('courses')
  @ApiOperation({ summary: '课程列表（含个人进度）' })
  listCourses(@CurrentUser() user?: AuthenticatedUser) {
    return this.trainingService.listCourses(user as AuthenticatedUser);
  }

  @Get('courses/:id')
  @ApiOperation({ summary: '课程详情（含课时与进度）' })
  courseDetail(
    @Param('id') id: string,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.trainingService.courseDetail(user as AuthenticatedUser, id);
  }

  @Post('lessons/:id/complete')
  @ApiOperation({ summary: '完成课时（获得经验）' })
  completeLesson(
    @Param('id') id: string,
    @Body() body: { note?: string; durationSec?: number },
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.trainingService.completeLesson(user as AuthenticatedUser, id, body?.note, body?.durationSec);
  }

  @Post('lessons/:id/time')
  @ApiOperation({ summary: '上报课时学习时长（心跳累计）' })
  addLessonTime(
    @Param('id') id: string,
    @Body() body: { deltaSec?: number },
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.trainingService.addLessonTime(user as AuthenticatedUser, id, body?.deltaSec ?? 0);
  }

  // ── 课时视频 ──

  @Get('lessons/:id/video')
  @ApiOperation({ summary: '解析课时播放地址（上传 / 直链 / m3u8 / 接口取址）' })
  lessonVideo(@Param('id') id: string) {
    return this.videoService.playInfo(id);
  }

  /**
   * 播放代理：浏览器侧 hls.js 拉 m3u8 与分片时无法携带 Authorization 头，
   * 因此这里用短时签名（l=课时, e=过期时间, s=HMAC）代替登录态。
   */
  @Public()
  @Get('video/hls')
  @ApiOperation({ summary: 'm3u8 播放列表与分片代理（签名访问）' })
  async hlsProxy(
    @Query('l') lessonId: string,
    @Query('u') encodedUrl: string,
    @Query('e') exp: string,
    @Query('s') sig: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    await this.videoService.serveProxy(res, {
      kind: 'hls',
      lessonId,
      encodedUrl,
      exp,
      sig,
      range: req.headers.range,
    });
  }

  @Public()
  @Get('video/stream')
  @ApiOperation({ summary: '普通视频文件代理（支持 Range 拖动，签名访问）' })
  async streamProxy(
    @Query('l') lessonId: string,
    @Query('u') encodedUrl: string,
    @Query('e') exp: string,
    @Query('s') sig: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    await this.videoService.serveProxy(res, {
      kind: 'stream',
      lessonId,
      encodedUrl,
      exp,
      sig,
      range: req.headers.range,
    });
  }

  // ── 练习 ──
  @Get('practice/questions')
  @ApiOperation({ summary: '抽题练习（可按课程/能力标签筛选）' })
  practiceQuestions(
    @Query('courseId') courseId?: string,
    @Query('skillTag') skillTag?: string,
    @Query('limit') limit?: number,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.trainingService.practiceQuestions(user as AuthenticatedUser, {
      courseId: courseId || undefined,
      skillTag: skillTag || undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Post('practice/submit')
  @ApiOperation({ summary: '提交练习（自动评分）' })
  submitPractice(
    @Body() body: { title?: string; skillTags?: string[]; answers: Array<{ questionId: string; answer: string }> },
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.trainingService.submitPractice(user as AuthenticatedUser, body);
  }

  // ── 考试 ──
  @Get('exams')
  @ApiOperation({ summary: '认证考试列表' })
  listExams(@CurrentUser() user?: AuthenticatedUser) {
    return this.trainingService.listExams(user as AuthenticatedUser);
  }

  @Get('exams/:id')
  @ApiOperation({ summary: '试卷详情（不下发答案）' })
  examDetail(
    @Param('id') id: string,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.trainingService.examDetail(user as AuthenticatedUser, id);
  }

  @Post('exams/:id/submit')
  @ApiOperation({ summary: '交卷（自动评分）' })
  submitExam(
    @Param('id') id: string,
    @Body() body: { answers: Array<{ questionId: string; answer: string }>; durationSec?: number },
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.trainingService.submitExam(user as AuthenticatedUser, id, body);
  }

  // ── 实战训练 ──
  @Get('scenarios')
  @ApiOperation({ summary: '实战训练场景列表' })
  listScenarios(@CurrentUser() user?: AuthenticatedUser) {
    return this.trainingService.listScenarios(user as AuthenticatedUser);
  }

  @Get('scenarios/:id')
  @ApiOperation({ summary: '实战场景详情（六阶段对话）' })
  scenarioDetail(
    @Param('id') id: string,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.trainingService.scenarioDetail(user as AuthenticatedUser, id);
  }

  @Post('scenarios/:id/submit')
  @ApiOperation({ summary: '提交实战训练（逐阶段评分）' })
  submitScenario(
    @Param('id') id: string,
    @Body() body: { answers: Array<{ stageIndex: number; optionIndex: number }> },
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.trainingService.submitScenario(user as AuthenticatedUser, id, body);
  }

  // ── 进度与路径 ──
  @Get('progress')
  @ApiOperation({ summary: '学习进度（雷达图 + 推荐 + 历史）' })
  progress(@CurrentUser() user?: AuthenticatedUser) {
    return this.trainingService.progress(user as AuthenticatedUser);
  }

  @Put('progress/pref')
  @ApiOperation({ summary: '保存学习路径偏好' })
  savePref(
    @Body() body: { goal?: string; level?: string; weakSkills?: string[]; weeklyHours?: number },
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.trainingService.savePref(user as AuthenticatedUser, body);
  }

  // ── 成就 ──
  @Get('badges')
  @ApiOperation({ summary: '成就徽章（全部定义 + 获得状态）' })
  badges(@CurrentUser() user?: AuthenticatedUser) {
    return this.trainingService.badges(user as AuthenticatedUser);
  }

  @Get('badge-templates')
  @ApiOperation({ summary: '获取徽章模板列表（学习端渲染用）' })
  listBadges() {
    return this.trainingService.listBadges();
  }

  // ── 社区 ──
  @Get('community/posts')
  @ApiOperation({ summary: '帖子列表（可按话题筛选）' })
  listPosts(
    @Query('topic') topic?: string,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.trainingService.listPosts(user as AuthenticatedUser, topic || undefined);
  }

  @Get('community/posts/:id')
  @ApiOperation({ summary: '帖子详情（含评论）' })
  postDetail(
    @Param('id') id: string,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.trainingService.postDetail(user as AuthenticatedUser, id);
  }

  @Post('community/posts')
  @ApiOperation({ summary: '发布帖子' })
  createPost(
    @Body() body: { topic?: string; title: string; body: string },
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.trainingService.createPost(user as AuthenticatedUser, body);
  }

  @Post('community/posts/:id/like')
  @ApiOperation({ summary: '点赞 / 取消点赞' })
  likePost(
    @Param('id') id: string,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.trainingService.likePost(user as AuthenticatedUser, id);
  }

  @Post('community/posts/:id/comments')
  @ApiOperation({ summary: '发表评论' })
  commentPost(
    @Param('id') id: string,
    @Body() body: { body: string },
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.trainingService.commentPost(user as AuthenticatedUser, id, body?.body);
  }
}

/**
 * 管理端：需要 Training 实体权限（角色权限中可授权）
 */
@ApiTags('培训学院管理')
@ApiBearerAuth('access-token')
@Controller('training/admin')
export class TrainingAdminController {
  constructor(
    private readonly adminService: TrainingAdminService,
    private readonly quizgenService: TrainingQuizgenService,
    private readonly videoService: TrainingVideoService,
    private readonly llmService: TrainingLlmService,
  ) {}

  @Get('dashboard')
  @ApiOperation({ summary: '培训管理统计' })
  @RequirePermissions({ entity: 'Training', action: 'update' })
  dashboard() {
    return this.adminService.dashboard();
  }

  // ── 课程管理 ──
  @Get('courses')
  @ApiOperation({ summary: '课程管理列表' })
  @RequirePermissions({ entity: 'Training', action: 'update' })
  listCourses() {
    return this.adminService.listCourses();
  }

  @Put('courses')
  @ApiOperation({ summary: '新增/更新课程' })
  @RequirePermissions({ entity: 'Training', action: 'update' })
  upsertCourse(
    @Body() body: { id?: string; title: string; summary?: string; category?: string; level?: number; skills?: string[]; icon?: string; color?: string; status?: string },
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.adminService.upsertCourse(user as AuthenticatedUser, body);
  }

  @Delete('courses/:id')
  @ApiOperation({ summary: '删除课程' })
  @RequirePermissions({ entity: 'Training', action: 'delete' })
  deleteCourse(@Param('id') id: string) {
    return this.adminService.deleteCourse(id);
  }

  @Post('courses/batch')
  @ApiOperation({ summary: '课程批量操作（发布/隐藏/删除/改属性）' })
  @RequirePermissions({ entity: 'Training', action: 'update' })
  batchCourses(
    @Body() body: { ids: string[]; action: 'publish' | 'hide' | 'delete' | 'update'; category?: string; level?: number },
  ) {
    return this.adminService.batchCourses(body);
  }

  @Put('lessons')
  @ApiOperation({ summary: '新增/更新课时' })
  @RequirePermissions({ entity: 'Training', action: 'update' })
  upsertLesson(
    @Body()
    body: {
      id?: string;
      courseId: string;
      title: string;
      summary?: string;
      content?: string;
      kind?: string;
      videoSource?: string;
      videoUrl?: string | null;
      videoConfig?: string | Record<string, unknown>;
      videoPoster?: string | null;
      durationMin?: number;
      status?: string;
    },
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.adminService.upsertLesson(user as AuthenticatedUser, body);
  }

  @Post('lessons/video/test')
  @ApiOperation({ summary: '试解析课时视频（上传/m3u8/直链/接口取址），保存前验证配置' })
  @RequirePermissions({ entity: 'Training', action: 'update' })
  testLessonVideo(
    @Body()
    body: {
      lessonId?: string;
      videoSource?: string;
      videoUrl?: string | null;
      videoConfig?: string | Record<string, unknown>;
      videoPoster?: string | null;
    },
  ) {
    return this.videoService.testDraft(body);
  }

  @Delete('lessons/:id')
  @ApiOperation({ summary: '删除课时' })
  @RequirePermissions({ entity: 'Training', action: 'delete' })
  deleteLesson(@Param('id') id: string) {
    return this.adminService.deleteLesson(id);
  }

  @Post('courses/from-doc')
  @ApiOperation({ summary: '知识库文档一键转课' })
  @RequirePermissions({ entity: 'Training', action: 'update' })
  createCourseFromDoc(
    @Body() body: { docIds: string[]; title?: string; category?: string; level?: number },
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.adminService.createCourseFromDoc(user as AuthenticatedUser, body);
  }

  // ── 一键出题 ──
  @Post('quizgen/preview')
  @ApiOperation({ summary: '从知识文档生成题目预览（不入库）' })
  @RequirePermissions({ entity: 'Training', action: 'update' })
  quizgenPreview(@Body() body: { docIds: string[]; skillTag?: string }) {
    return this.quizgenService.preview(body?.docIds ?? [], body?.skillTag);
  }

  @Post('quizgen/generate')
  @ApiOperation({ summary: '知识库一键出题（草稿入库，需人工审核）' })
  @RequirePermissions({ entity: 'Training', action: 'update' })
  quizgenGenerate(
    @Body() body: { docIds: string[]; skillTag?: string },
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.quizgenService.generate(body?.docIds ?? [], body?.skillTag, user?.id);
  }

  // ── 题库管理 ──
  @Get('questions')
  @ApiOperation({ summary: '题库列表（分页筛选）' })
  @RequirePermissions({ entity: 'Training', action: 'update' })
  listQuestions(
    @Query('status') status?: string,
    @Query('skillTag') skillTag?: string,
    @Query('sourceType') sourceType?: string,
    @Query('search') search?: string,
    @Query('page') page?: number,
    @Query('pageSize') pageSize?: number,
  ) {
    return this.adminService.listQuestions({
      status: status || undefined,
      skillTag: skillTag || undefined,
      sourceType: sourceType || undefined,
      search: search || undefined,
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined,
    });
  }

  @Get('questions/skill-tags')
  @ApiOperation({ summary: '已有题目能力标签' })
  @RequirePermissions({ entity: 'Training', action: 'update' })
  skillTags() {
    return this.adminService.skillTags();
  }

  @Get('questions/export')
  @ApiOperation({ summary: '按当前筛选条件导出题库（不分页）' })
  @RequirePermissions({ entity: 'Training', action: 'update' })
  exportQuestions(
    @Query('status') status?: string,
    @Query('skillTag') skillTag?: string,
    @Query('sourceType') sourceType?: string,
    @Query('search') search?: string,
  ) {
    return this.adminService.exportQuestions({
      status: status || undefined,
      skillTag: skillTag || undefined,
      sourceType: sourceType || undefined,
      search: search || undefined,
    });
  }

  @Post('questions/import')
  @ApiOperation({ summary: '批量导入题目（草稿/覆盖/追加）' })
  @RequirePermissions({ entity: 'Training', action: 'update' })
  importQuestions(
    @Body() body: { items: Array<Record<string, unknown>>; mode?: 'skip' | 'overwrite' | 'append'; sourceType?: string },
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.adminService.importQuestions(user as AuthenticatedUser, body);
  }

  @Put('questions')
  @ApiOperation({ summary: '新增/编辑题目' })
  @RequirePermissions({ entity: 'Training', action: 'update' })
  upsertQuestion(
    @Body() body: { id?: string; type: string; stem: string; options?: Array<{ key: string; text: string }>; answer: string; explanation?: string; difficulty?: number; skillTag?: string; status?: string },
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.adminService.upsertQuestion(user as AuthenticatedUser, body);
  }

  @Post('questions/:id/review')
  @ApiOperation({ summary: '审核题目（approve 通过 / reject 禁用）' })
  @RequirePermissions({ entity: 'Training', action: 'update' })
  reviewQuestion(
    @Param('id') id: string,
    @Body() body: { action: 'approve' | 'reject' },
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.adminService.reviewQuestion(user as AuthenticatedUser, id, body?.action);
  }

  @Post('questions/batch-approve')
  @ApiOperation({ summary: '批量审核通过' })
  @RequirePermissions({ entity: 'Training', action: 'update' })
  batchApprove(
    @Body() body: { ids: string[] },
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.adminService.batchApprove(user as AuthenticatedUser, body?.ids ?? []);
  }

  @Post('questions/batch-delete')
  @ApiOperation({ summary: '批量删除题目' })
  @RequirePermissions({ entity: 'Training', action: 'delete' })
  batchDeleteQuestions(@Body() body: { ids: string[] }) {
    return this.adminService.batchDeleteQuestions(body?.ids ?? []);
  }

  @Delete('questions/:id')
  @ApiOperation({ summary: '删除题目' })
  @RequirePermissions({ entity: 'Training', action: 'delete' })
  deleteQuestion(@Param('id') id: string) {
    return this.adminService.deleteQuestion(id);
  }

  // ── LLM 智能出题 ──
  @Get('llm/config')
  @ApiOperation({ summary: '读取 LLM 配置（密钥脱敏）' })
  @RequirePermissions({ entity: 'Training', action: 'update' })
  llmConfig() {
    return this.llmService.publicConfig();
  }

  @Put('llm/config')
  @ApiOperation({ summary: '保存 LLM 配置' })
  @RequirePermissions({ entity: 'Training', action: 'update' })
  saveLlmConfig(@Body() body: { baseUrl?: string; apiKey?: string; model?: string; temperature?: number; timeoutMs?: number }) {
    return this.llmService.saveConfig(body);
  }

  @Post('llm/test')
  @ApiOperation({ summary: '测试 LLM 连通性' })
  @RequirePermissions({ entity: 'Training', action: 'update' })
  testLlm() {
    return this.llmService.test();
  }

  @Post('questions/ai-preview')
  @ApiOperation({ summary: 'LLM 智能出题预览（不落库）' })
  @RequirePermissions({ entity: 'Training', action: 'update' })
  aiPreview(@Body() body: {
    docIds?: string[]; text?: string; count?: number; types?: string[]; difficulty?: number; skillTag?: string;
  }) {
    return this.llmService.preview(body);
  }

  // ── 试卷管理 ──
  @Get('exams')
  @ApiOperation({ summary: '试卷管理列表' })
  @RequirePermissions({ entity: 'Training', action: 'update' })
  listExams() {
    return this.adminService.listExams();
  }

  @Put('exams')
  @ApiOperation({ summary: '新增/更新试卷' })
  @RequirePermissions({ entity: 'Training', action: 'update' })
  upsertExam(
    @Body() body: { id?: string; title: string; description?: string; passScore?: number; durationMin?: number; questionIds: string[]; level?: number; status?: string },
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.adminService.upsertExam(user as AuthenticatedUser, body);
  }

  @Delete('exams/:id')
  @ApiOperation({ summary: '删除试卷' })
  @RequirePermissions({ entity: 'Training', action: 'delete' })
  deleteExam(@Param('id') id: string) {
    return this.adminService.deleteExam(id);
  }

  // ── 学习者数据 ──
  @Get('learners')
  @ApiOperation({ summary: '学习者数据（分页）' })
  @RequirePermissions({ entity: 'Training', action: 'update' })
  learners(
    @Query('page') page?: number,
    @Query('pageSize') pageSize?: number,
    @Query('search') search?: string,
  ) {
    return this.adminService.learners({
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined,
      search: search || undefined,
    });
  }

  // ── 徽章管理 ──
  @Get('badges')
  @ApiOperation({ summary: '列出所有徽章模板' })
  @RequirePermissions({ entity: 'Training', action: 'read' })
  listBadges() {
    return this.adminService.listBadges();
  }

  @Put('badges')
  @ApiOperation({ summary: '新增/更新徽章模板' })
  @RequirePermissions({ entity: 'Training', action: 'update' })
  upsertBadge(
    @Body() body: { id?: string; key?: string; name: string; description?: string; icon?: string; color?: string; status?: string; sortOrder?: number },
  ) {
    return this.adminService.upsertBadge(body);
  }

  @Delete('badges/:id')
  @ApiOperation({ summary: '删除徽章模板' })
  @RequirePermissions({ entity: 'Training', action: 'delete' })
  deleteBadge(@Param('id') id: string) {
    return this.adminService.deleteBadge(id);
  }

  // ── 社区帖子管理 ──
  @Get('posts')
  @ApiOperation({ summary: '社区帖子列表（含点赞数、评论数）' })
  @RequirePermissions({ entity: 'Training', action: 'read' })
  listPosts(@Query('topic') topic?: string, @Query('search') search?: string) {
    return this.adminService.listPosts({ topic: topic || undefined, search: search || undefined });
  }

  @Put('posts')
  @ApiOperation({ summary: '编辑社区帖子' })
  @RequirePermissions({ entity: 'Training', action: 'update' })
  upsertPost(
    @Body() body: { id: string; title?: string; body?: string; topic?: string; pinned?: boolean },
  ) {
    return this.adminService.upsertPost(body);
  }

  @Delete('posts/:id')
  @ApiOperation({ summary: '删除社区帖子' })
  @RequirePermissions({ entity: 'Training', action: 'delete' })
  deletePost(@Param('id') id: string) {
    return this.adminService.deletePost(id);
  }

  @Post('posts/batch')
  @ApiOperation({ summary: '社区帖子批量操作（删除/置顶/改话题）' })
  @RequirePermissions({ entity: 'Training', action: 'update' })
  batchPosts(
    @Body() body: { ids: string[]; action: 'delete' | 'pin' | 'hide'; pinned?: boolean; topic?: string },
  ) {
    return this.adminService.batchPosts(body);
  }
}
