// 培训学院 API（学习端全员可用，管理端需要 Training 实体权限）
import { request } from './client';

/** 兼容历史/异常数据：字符串数组字段不是数组时回退为空数组，避免页面 map 渲染崩溃 */
function toSafeStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

// ──────────────────── 类型 ────────────────────

export interface XpLevelInfo {
  level: number;
  name: string;
  xp: number;
  nextLevel: { name: string; min: number } | null;
}

export interface TrainingPathGoal {
  id: string;
  name: string;
  desc: string;
  icon: string;
}

export interface TrainingOverview {
  level: XpLevelInfo;
  badges: string[];
  badgeCount: number;
  badgeTotal: number;
  stats: {
    courseTotal: number;
    lessonDone: number;
    lessonTotal: number;
    practiceCount: number;
    practiceCorrectRate: number;
    examCount: number;
    examPassed: number;
    bestExamScore: number;
    scenarioCount: number;
    avgStars: number;
  };
  recentAttempts: Array<{
    id: string;
    kind: string;
    title: string;
    score: number;
    passed: boolean;
    createdAt: string;
  }>;
  pathGoals: TrainingPathGoal[];
}

export interface TrainingLeaderboardItem {
  rank: number;
  userId: string;
  name: string;
  level: XpLevelInfo;
}

export interface TrainingCourseListItem {
  id: string;
  slug: string;
  title: string;
  summary: string;
  category: string;
  level: number;
  skills: string[];
  icon: string;
  color: string;
  /** 卡片背景图附件 ID */
  coverAttachmentId?: string | null;
  /** 背景图裁剪参数：scale=缩放百分比，offsetX/offsetY=相对容器的百分比，fit=基准适配方式 */
  coverCrop?: { scale?: number; offsetX?: number; offsetY?: number; fit?: 'cover' | 'width' } | null;
  /** 报名模式：open=自由报名 approval=需审核 closed=不开放 */
  enrollmentMode?: 'open' | 'approval' | 'closed' | string;
  /** 是否需要管理员审核后才可学习 */
  requireApproval?: boolean;
  /** 已通过报名的学员数 */
  enrolledCount?: number;
  /** 人数上限；null = 不限 */
  maxEnrollments?: number | null;
  /** 当前用户的报名状态：null=未报名 */
  enrollmentStatus?: 'pending' | 'approved' | 'rejected' | 'cancelled' | null;
  /** 当前用户是否已获准学习 */
  canLearn?: boolean;
  lessonTotal: number;
  lessonDone: number;
  finished: boolean;
  totalMinutes: number;
}

export interface TrainingLessonItem {
  id: string;
  title: string;
  summary: string;
  content: string;
  kind: 'reading' | 'video' | 'dialogue' | 'quiz' | string;
  /** 视频来源：上传附件 / 直链 / HLS(m3u8) / 接口取址 */
  videoSource?: TrainingVideoSource;
  videoUrl: string | null;
  videoPoster?: string | null;
  hasVideo?: boolean;
  durationMin: number;
  xpReward: number;
  done: boolean;
  note: string | null;
  durationSec: number;
}

// ── 课时视频 ──

export type TrainingVideoSource = 'upload' | 'url' | 'hls' | 'api' | 'bilibili';

/** 课时视频配置（存 lesson.videoConfig） */
export interface TrainingVideoConfig {
  proxy?: boolean;
  headers?: Record<string, string>;
  allowPrivate?: boolean;
  poster?: string;
  /** 接口取址 */
  endpoint?: string;
  method?: 'GET' | 'POST';
  query?: Record<string, string>;
  body?: string;
  urlPath?: string;
  typePath?: string;
  posterPath?: string;
  expiresPath?: string;
  cacheSec?: number;
}

/** 后端解析出来的播放信息 */
export interface TrainingLessonPlayInfo {
  lessonId: string;
  source: TrainingVideoSource;
  /** file=本站附件流；hls=m3u8；mp4=普通视频文件；iframe=第三方嵌入播放器（B 站等） */
  playType: 'file' | 'hls' | 'mp4' | 'iframe';
  url: string;
  poster: string | null;
  expiresAt: string | null;
  proxied: boolean;
  cached: boolean;
  warning?: string;
  /** 管理端试解析时返回的真实上游地址 */
  upstreamUrl?: string;
  ok?: boolean;
  elapsedMs?: number;
}

export interface TrainingCourseDetail {
  id: string;
  slug: string;
  title: string;
  summary: string;
  category: string;
  level: number;
  skills: string[];
  objectives: string[];
  icon: string;
  color: string;
  /** 卡片背景图附件 ID */
  coverAttachmentId?: string | null;
  /** 背景图裁剪参数：scale=缩放百分比，offsetX/offsetY=相对容器的百分比，fit=基准适配方式 */
  coverCrop?: { scale?: number; offsetX?: number; offsetY?: number; fit?: 'cover' | 'width' } | null;
  /** 报名模式：open=自由报名 approval=需审核 closed=不开放 */
  enrollmentMode?: 'open' | 'approval' | 'closed' | string;
  /** 是否需要管理员审核后才可学习 */
  requireApproval?: boolean;
  /** 已通过报名的学员数 */
  enrolledCount?: number;
  /** 人数上限；null = 不限 */
  maxEnrollments?: number | null;
  /** 当前用户的报名状态：null=未报名 */
  enrollmentStatus?: 'pending' | 'approved' | 'rejected' | 'cancelled' | null;
  /** 当前用户是否已获准学习 */
  canLearn?: boolean;
  lessons: TrainingLessonItem[];
  finished: boolean;
}

export interface TrainingQuestionItem {
  id: string;
  type: 'single' | 'judge' | 'fill' | string;
  stem: string;
  /** 归属项目；null = 通用 */
  projectId?: string | null;
  options: Array<{ key: string; text: string }>;
}

export interface PracticeAnswerDetail {
  questionId: string;
  answer: string;
  correctAnswer: string;
  explanation: string;
  correct: boolean;
}

export interface PracticeResult {
  total: number;
  correct: number;
  xpGained: number;
  details: PracticeAnswerDetail[];
  newBadges: string[];
}

export interface TrainingExamListItem {
  id: string;
  projectId: string | null;
  title: string;
  description: string;
  passScore: number;
  durationMin: number;
  level: number;
  questionCount: number;
  attemptCount: number;
  bestScore: number;
  passed: boolean;
  lastAttemptAt: string | null;
}

export interface TrainingExamDetail {
  id: string;
  title: string;
  description: string;
  passScore: number;
  durationMin: number;
  /** 补考限制：null=不限次数；0=已用完 */
  retakesLeft?: number | null;
  questions: TrainingQuestionItem[];
}

export interface ExamResult extends PracticeResult {
  score: number;
  passed: boolean;
  passScore: number;
}

export interface TrainingScenarioListItem {
  id: string;
  projectId: string | null;
  slug: string;
  title: string;
  intro: string;
  difficulty: number;
  customerName: string;
  customerRole: string;
  customerMood: string;
  skillFocus: string[];
  stageCount: number;
  bestStars: number;
  attemptCount: number;
}

export interface TrainingScenarioStage {
  name: string;
  goal: string;
  customer: string;
  options: Array<{ text: string; score: number; feedback: string }>;
}

export interface TrainingScenarioDetail {
  id: string;
  slug: string;
  title: string;
  intro: string;
  difficulty: number;
  customer: { name: string; role: string; mood: string };
  skillFocus: string[];
  stages: TrainingScenarioStage[];
}

export interface ScenarioResult {
  totalScore: number;
  maxScore: number;
  stars: number;
  xpGained: number;
  details: Array<{
    stageIndex: number;
    stageName: string;
    optionIndex: number;
    text: string;
    score: number;
    maxScore: number;
    feedback: string;
  }>;
  newBadges: string[];
}

export interface TrainingProgress {
  level: XpLevelInfo;
  radar: Array<{ skill: string; value: number }>;
  pref: {
    goal: string;
    level: string;
    weakSkills: string[];
    weeklyHours: number;
  } | null;
  pathGoals: TrainingPathGoal[];
  courses: TrainingCourseListItem[];
  recommended: Array<{ id: string; title: string; level: number }>;
  history: Array<{
    kind: string;
    title: string;
    scenarioId?: string;
    score: number;
    passed: boolean;
    stars?: number;
    at: string;
  }>;
  lessonDoneCount: number;
  totalLearningSec: number;
}

export interface TrainingBadgeDef {
  key: string;
  name: string;
  desc: string;
  icon: string;
  /** 徽章颜色（以管理端配置为准，旧数据可能为空） */
  color?: string;
  earned: boolean;
  earnedAt: string | null;
}

export interface TrainingPostItem {
  id: string;
  authorName: string;
  topic: string;
  title: string;
  body: string;
  pinned: boolean;
  likeCount: number;
  liked: boolean;
  commentCount: number;
  createdAt: string;
}

export interface TrainingPostDetail extends Omit<TrainingPostItem, 'commentCount'> {
  comments: Array<{
    id: string;
    authorName: string;
    body: string;
    createdAt: string;
  }>;
}

// ──────────────────── 管理端类型 ────────────────────

export interface TrainingAdminDashboard {
  courseCount: number;
  lessonCount: number;
  questionTotal: number;
  draftCount: number;
  approvedCount: number;
  examCount: number;
  learnerCount: number;
  attemptCount: number;
  recentQuestions: Array<{
    id: string;
    stem: string;
    sourceType: string;
    sourceDocTitle: string | null;
    createdAt: string;
  }>;
  recentAttempts: Array<{
    id: string;
    kind: string;
    title: string;
    score: number;
    passed: boolean;
    createdAt: string;
    userName: string;
  }>;
}

export interface TrainingAdminScenario {
  id: string;
  projectId?: string | null;
  slug: string;
  title: string;
  intro: string;
  difficulty: number;
  customerName: string;
  customerRole: string;
  customerMood: string;
  skillFocus: string[];
  stages?: TrainingScenarioStage[];
  stageCount: number;
  sortOrder: number;
  status: string;
  createdAt: string;
  updatedAt: string;
}

/** AI 生成演练场景：入参（知识库文档 / 手工资料二选一或都用） */
export interface AiScenarioGenerateInput {
  topic?: string;
  material?: string;
  docIds?: string[];
  stageCount?: number;
  difficulty?: number;
  customerName?: string;
  customerRole?: string;
  customerMood?: string;
  skillFocus?: string[];
}

/** AI 生成演练场景：后端只返回草稿，不落库 */
export interface AiScenarioPreview {
  title: string;
  intro: string;
  customerName: string;
  customerRole: string;
  customerMood: string;
  skillFocus: string[];
  difficulty: number;
  stages: TrainingScenarioStage[];
  model: string;
  usage?: unknown;
  docs: string[];
  requested: number;
}

export interface TrainingAdminEnrollment {
  id: string;
  courseId: string;
  userId: string;
  userName: string;
  /** pending=待审核 approved=已通过 rejected=已拒绝 cancelled=已取消 */
  status: 'pending' | 'approved' | 'rejected' | 'cancelled' | string;
  note: string;
  reviewNote: string | null;
  enrolledAt: string;
  reviewedAt: string | null;
}

export interface TrainingAdminCourse {
  id: string;
  projectId?: string | null;
  slug: string;
  title: string;
  summary: string;
  category: string;
  level: number;
  skills: string[];
  icon: string;
  color: string;
  /** 卡片背景图附件 ID */
  coverAttachmentId?: string | null;
  /** 背景图裁剪参数：scale=缩放百分比，offsetX/offsetY=相对容器的百分比，fit=基准适配方式 */
  coverCrop?: { scale?: number; offsetX?: number; offsetY?: number; fit?: 'cover' | 'width' } | null;
  /** 报名模式：open / approval / closed */
  enrollmentMode?: string;
  requireApproval?: boolean;
  enrolledCount?: number;
  maxEnrollments?: number | null;
  status: string;
  sortOrder: number;
  lessonCount: number;
  lessons: Array<{
    id: string;
    title: string;
    kind: string;
    videoSource: TrainingVideoSource;
    videoUrl: string | null;
    videoConfig: TrainingVideoConfig;
    videoPoster: string | null;
    durationMin: number;
    status: string;
    sourceType: string;
    sourceDocId: string | null;
  }>;
  createdAt: string;
  updatedAt: string;
}

/** 题库导入 / 导出的单条题目结构（与后端 exportQuestions、importQuestions 一致） */
export interface QuestionTransferItem {
  type: string;
  stem: string;
  options: Array<{ key: string; text: string }>;
  answer: string;
  explanation?: string;
  difficulty?: number;
  skillTag?: string;
  status?: string;
  sourceType?: string;
  sourceDocTitle?: string | null;
}

export interface QuestionExportBundle {
  version: number;
  exportedAt: string;
  count: number;
  items: QuestionTransferItem[];
}

export interface QuestionImportResult {
  total: number;
  created: number;
  updated: number;
  skipped: number;
  errors: Array<{ row: number; reason: string }>;
}

/** LLM 厂商。各家参数口径不同，后端 buildBody 会按此下发 thinking / max_tokens 等字段 */
export type LlmProvider =
  | 'deepseek' | 'openai' | 'qwen' | 'zhipu' | 'moonshot' | 'volcengine' | 'ollama' | 'custom';

export interface LlmConfigView {
  configured: boolean;
  provider: LlmProvider;
  baseUrl: string;
  model: string;
  /** 开放平台 Key 的标识，仅用于日志/用量关联，不参与鉴权 */
  trackingId: string;
  temperature: number;
  /** 厂商的 temperature 上限（智谱为 1） */
  temperatureMax: number;
  timeoutMs: number;
  jsonMode: boolean;
  disableThinking: boolean;
  maxTokensField: 'auto' | 'max_tokens' | 'max_completion_tokens';
  extraHeaders: Record<string, string>;
  supportsThinking: boolean;
  /** Ollama 这类本地部署可以不填 Key */
  keyOptional: boolean;
  apiKeyMasked: string;
  fromEnv: boolean;
}

export type LlmConfigInput = {
  provider?: LlmProvider;
  baseUrl: string;
  apiKey: string;
  model: string;
  trackingId?: string;
  temperature?: number;
  timeoutMs?: number;
  jsonMode?: boolean;
  disableThinking?: boolean;
  maxTokensField?: 'auto' | 'max_tokens' | 'max_completion_tokens';
  extraHeaders?: Record<string, string>;
};

export interface LlmTestResult {
  ok: boolean;
  provider: LlmProvider;
  model: string;
  latencyMs: number;
  reply: string;
  trackingId: string | null;
  jsonMode: boolean;
  thinking: 'enabled' | 'disabled' | null;
}

/** AI 场景提示词模板（系统设置 → AI 设置 → 提示词模板） */
export type AiPromptKey =
  | 'question_generate'
  | 'scenario_generate'
  | 'knowledge_answer'
  | 'knowledge_reply'
  | 'bi_insight';

export interface AiPromptItem {
  key: AiPromptKey;
  label: string;
  /** 使用入口说明 */
  scene: string;
  description: string;
  /** 当前生效的提示词（自定义优先，否则为默认） */
  prompt: string;
  /** 内置默认提示词 */
  defaultPrompt: string;
  /** 是否已被管理员自定义 */
  customized: boolean;
}

export interface AiPromptListResult {
  items: AiPromptItem[];
}

export interface AiPreviewResult {
  items: Array<QuestionTransferItem & { type: 'single' | 'judge' | 'fill' }>;
  model: string;
  usage: { total_tokens?: number } | null;
  docs: string[];
  requested: number;
}

export interface TrainingAdminQuestion {
  id: string;
  projectId?: string | null;
  type: string;
  stem: string;
  options: Array<{ key: string; text: string }>;
  answer: string;
  explanation: string;
  difficulty: number;
  skillTag: string;
  status: 'draft' | 'approved' | 'disabled' | string;
  sourceType: string;
  sourceDocTitle: string | null;
  createdAt: string;
}

export interface QuizgenPreviewItem {
  type: 'fill' | 'judge' | 'single' | string;
  stem: string;
  options: Array<{ key: string; text: string }>;
  answer: string;
  explanation: string;
  skillTag: string;
  sourceDocTitle: string;
}

export interface TrainingAdminExam {
  id: string;
  projectId?: string | null;
  title: string;
  description: string;
  passScore: number;
  durationMin: number;
  questionIds: string[];
  questionCount: number;
  level: number;
  retakeLimit?: number;
  shuffle?: boolean;
  status: string;
}

export interface TrainingAdminLearner {
  id: string;
  username: string;
  firstName: string;
  lastName: string;
  lastLoginAt: string | null;
  xp: number;
  lessonDone: number;
  attemptCount: number;
  badgeCount: number;
}

export interface TrainingBadgeAdmin {
  id: string;
  key: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  status: string;
  sortOrder: number;
}

export interface TrainingAdminPost {
  id: string;
  authorName: string;
  topic: string;
  title: string;
  body: string;
  pinned: boolean;
  likeCount: number;
  commentCount: number;
  createdAt: string;
}


// ── 培训任务 / 证书 / 评论 / 问卷 / 报表 ──

export interface TrainingAdminTask {
  id: string;
  title: string;
  description: string;
  kind: 'course' | 'exam' | 'scenario' | string;
  kindLabel: string;
  targetId: string;
  targetTitle: string;
  userIds: string[];
  projectIds: string[];
  newbieOnly: boolean;
  newbieDays: number;
  required: boolean;
  dueDate: string | null;
  status: string;
  createdAt: string;
  learnerTotal: number;
  doneTotal: number;
  overdue: boolean;
}

export interface TrainingAdminTaskLearner {
  id: string;
  userId: string;
  name: string;
  projectId: string | null;
  done: boolean;
  doneAt: string | null;
  progress: number;
  overdue: boolean;
}

export interface TrainingMyTask {
  id: string;
  taskId: string;
  title: string;
  description: string;
  kind: string;
  kindLabel: string;
  targetId: string;
  targetTitle: string;
  required: boolean;
  dueDate: string | null;
  done: boolean;
  doneAt: string | null;
  progress: number;
  overdue: boolean;
  newbie: boolean;
}

export interface TrainingCertificateItem {
  id: string;
  userId: string;
  sourceType: 'course' | 'exam' | string;
  sourceId: string;
  sourceTitle: string;
  score: number | null;
  serialNo: string;
  issuedAt: string;
  userName?: string;
}

export interface TrainingCourseCommentItem {
  id: string;
  courseId: string;
  courseTitle?: string;
  userId: string;
  authorName: string;
  rating: number;
  body: string;
  reply: string | null;
  repliedAt: string | null;
  status: string;
  createdAt: string;
}

export interface TrainingSurveyQuestion {
  id: string;
  type: 'single' | 'multi' | 'text' | string;
  title: string;
  options?: string[];
  required?: boolean;
}

export interface TrainingAdminSurvey {
  id: string;
  title: string;
  description: string;
  questionCount: number;
  responseCount: number;
  status: string;
  createdAt: string;
}

export interface TrainingSurveyDetail {
  id: string;
  title: string;
  description: string;
  questions: TrainingSurveyQuestion[];
}

export interface TrainingSurveyResult {
  survey: TrainingSurveyDetail;
  stats: Array<{ id: string; title: string; options: Array<{ text: string; count: number }> }>;
  responses: Array<{
    id: string;
    userName: string;
    answers: Array<{ id: string; value: string | string[] }>;
    createdAt: string;
  }>;
}

export interface TrainingProjectOption {
  id: string;
  name: string;
  code: string;
  status: string;
}

export type TrainingReportRow = Record<string, string | number>;

export interface Paginated<T> {
  items: T[];
  pagination: { total: number; page: number; pageSize: number; totalPages: number };
}

// ──────────────────── 学习端 API ────────────────────

export const trainingApi = {
  overview: () => request<TrainingOverview>({ method: 'GET', url: '/training/overview' }),
  leaderboard: () => request<TrainingLeaderboardItem[]>({ method: 'GET', url: '/training/leaderboard' }),

  listCourses: () =>
    request<TrainingCourseListItem[]>({ method: 'GET', url: '/training/courses' }).then((list) =>
      list.map((item) => ({ ...item, skills: toSafeStringArray(item.skills) })),
    ),
  courseDetail: (id: string) =>
    request<TrainingCourseDetail>({ method: 'GET', url: `/training/courses/${id}` }).then((course) => ({
      ...course,
      skills: toSafeStringArray(course.skills),
      objectives: toSafeStringArray(course.objectives),
    })),
  /** 报名课程 */
  enrollCourse: (id: string, note?: string) =>
    request<{ status: string; message: string }>({
      method: 'POST',
      url: `/training/courses/${id}/enroll`,
      data: { note },
    }),
  /** 取消报名 */
  cancelEnrollment: (id: string) =>
    request<{ status: string }>({ method: 'POST', url: `/training/courses/${id}/cancel-enrollment` }),
  /** 培训学院首页横幅背景（学员可见） */
  homeBanner: () =>
    request<{
      attachmentId: string | null;
      crop: { scale?: number; offsetX?: number; offsetY?: number; fit?: 'cover' | 'width' } | null;
    }>({ method: 'GET', url: '/training/home-banner' }),
  /** 我的报名记录 */
  myEnrollments: () =>
    request<Array<{
      id: string; courseId: string; status: string; note: string;
      reviewNote: string | null; enrolledAt: string;
      course: { id: string; title: string; icon: string; color: string; category: string; level: number } | null;
    }>>({ method: 'GET', url: '/training/enrollments/mine' }),
  /** 解析课时播放地址：上传附件 / 直链 / m3u8 / 接口取址由后端统一处理 */
  lessonVideo: (lessonId: string) =>
    request<TrainingLessonPlayInfo>({ method: 'GET', url: `/training/lessons/${lessonId}/video` }),
  completeLesson: (lessonId: string, note?: string, durationSec?: number) =>
    request<{ alreadyDone: boolean; xpGained: number; newBadges: string[] }>({
      method: 'POST',
      url: `/training/lessons/${lessonId}/complete`,
      data: { note, durationSec },
    }),
  /** 学习时长心跳。失败静默：课时失效或断网时不弹全局提示，由页面自己决定怎么处理 */
  reportLessonTime: (lessonId: string, deltaSec: number) =>
    request<{ durationSec: number }>({
      method: 'POST',
      url: `/training/lessons/${lessonId}/time`,
      data: { deltaSec },
      headers: { 'X-Silent-Error': '1' },
    }),

  practiceQuestions: (params?: { courseId?: string; skillTag?: string; limit?: number; projectId?: string }) =>
    request<TrainingQuestionItem[]>({ method: 'GET', url: '/training/practice/questions', params }),
  submitPractice: (data: { title?: string; skillTags?: string[]; answers: Array<{ questionId: string; answer: string }> }) =>
    request<PracticeResult>({ method: 'POST', url: '/training/practice/submit', data }),

  listExams: (params?: { projectId?: string }) =>
    request<TrainingExamListItem[]>({ method: 'GET', url: '/training/exams', params }),
  examDetail: (id: string) => request<TrainingExamDetail>({ method: 'GET', url: `/training/exams/${id}` }),
  submitExam: (id: string, data: { answers: Array<{ questionId: string; answer: string }>; durationSec?: number }) =>
    request<ExamResult>({ method: 'POST', url: `/training/exams/${id}/submit`, data }),

  listScenarios: (params?: { projectId?: string }) =>
    request<TrainingScenarioListItem[]>({ method: 'GET', url: '/training/scenarios', params }),
  scenarioDetail: (id: string) => request<TrainingScenarioDetail>({ method: 'GET', url: `/training/scenarios/${id}` }),
  submitScenario: (id: string, data: { answers: Array<{ stageIndex: number; optionIndex: number }> }) =>
    request<ScenarioResult>({ method: 'POST', url: `/training/scenarios/${id}/submit`, data }),

  progress: () => request<TrainingProgress>({ method: 'GET', url: '/training/progress' }),
  savePref: (data: { goal?: string; level?: string; weakSkills?: string[]; weeklyHours?: number }) =>
    request<TrainingProgress>({ method: 'PUT', url: '/training/progress/pref', data }),

  badges: () => request<TrainingBadgeDef[]>({ method: 'GET', url: '/training/badges' }),
  listBadgeTemplates: () => request<TrainingBadgeAdmin[]>({ method: 'GET', url: '/training/badge-templates' }),

  listPosts: (topic?: string) =>
    request<TrainingPostItem[]>({ method: 'GET', url: '/training/community/posts', params: topic ? { topic } : undefined }),
  postDetail: (id: string) => request<TrainingPostDetail>({ method: 'GET', url: `/training/community/posts/${id}` }),
  createPost: (data: { topic?: string; title: string; body: string }) =>
    request<{ id: string; newBadges: string[] }>({ method: 'POST', url: '/training/community/posts', data }),
  likePost: (id: string) =>
    request<{ liked: boolean; likeCount: number }>({ method: 'POST', url: `/training/community/posts/${id}/like` }),
  commentPost: (id: string, body: string) =>
    request<{ id: string; authorName: string; body: string; createdAt: string }>({
      method: 'POST',
      url: `/training/community/posts/${id}/comments`,
      data: { body },
    }),

  // 我的培训任务 / 证书 / 课程评论 / 问卷
  myTasks: () => request<TrainingMyTask[]>({ method: 'GET', url: '/training/tasks' }),
  myCertificates: () => request<TrainingCertificateItem[]>({ method: 'GET', url: '/training/certificates' }),
  courseComments: (courseId: string) =>
    request<TrainingCourseCommentItem[]>({ method: 'GET', url: `/training/courses/${courseId}/comments` }),
  postCourseComment: (courseId: string, data: { rating?: number; body: string }) =>
    request<TrainingCourseCommentItem>({ method: 'POST', url: `/training/courses/${courseId}/comments`, data }),
  listSurveys: () => request<TrainingSurveyDetail[]>({ method: 'GET', url: '/training/surveys' }),
  submitSurvey: (id: string, answers: Array<{ id: string; value: string | string[] }>) =>
    request<{ success: boolean }>({ method: 'POST', url: `/training/surveys/${id}/submit`, data: { answers } }),
};

// ──────────────────── 管理端 API ────────────────────

export const trainingAdminApi = {
  dashboard: () => request<TrainingAdminDashboard>({ method: 'GET', url: '/training/admin/dashboard' }),

  listCourses: (params?: { projectId?: string }) =>
    request<TrainingAdminCourse[]>({ method: 'GET', url: '/training/admin/courses', params }),
  upsertCourse: (data: {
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
    /** 卡片背景图附件 ID */
    coverAttachmentId?: string | null;
    /** 报名模式：open=自由报名 approval=需审核 closed=不开放 */
    enrollmentMode?: string;
    /** 是否需要审核后才可学习 */
    requireApproval?: boolean;
    /** 人数上限 */
    maxEnrollments?: number | null;
  }) => request<TrainingAdminCourse>({ method: 'PUT', url: '/training/admin/courses', data }),
  deleteCourse: (id: string) => request<{ deleted: boolean }>({ method: 'DELETE', url: `/training/admin/courses/${id}` }),
  batchCourses: (data: { ids: string[]; action: 'publish' | 'hide' | 'delete' | 'update'; category?: string; level?: number }) =>
    request<{ affected: number }>({ method: 'POST', url: '/training/admin/courses/batch', data }),

  // ── 首页横幅背景 ──
  getHomeBanner: () =>
    request<{
      attachmentId: string | null;
      crop: { scale?: number; offsetX?: number; offsetY?: number; fit?: 'cover' | 'width' } | null;
    }>({ method: 'GET', url: '/training/admin/home-banner' }),
  saveHomeBanner: (data: {
    attachmentId?: string | null;
    crop?: { scale?: number; offsetX?: number; offsetY?: number; fit?: 'cover' | 'width' } | null;
  }) => request({ method: 'PUT', url: '/training/admin/home-banner', data }),

  // ── 实战演练场景管理 ──
  listScenarios: (params?: { projectId?: string }) =>
    request<TrainingAdminScenario[]>({ method: 'GET', url: '/training/admin/scenarios', params }),
  upsertScenario: (data: {
    id?: string; title: string; intro?: string; difficulty?: number;
    customerName?: string; customerRole?: string; customerMood?: string;
    skillFocus?: string[]; stages?: TrainingScenarioStage[]; sortOrder?: number;
    status?: string; projectId?: string | null;
  }) => request<TrainingAdminScenario>({ method: 'PUT', url: '/training/admin/scenarios', data }),
  /** AI 生成场景草稿（不落库，前端预览后再保存） */
  generateScenario: (data: AiScenarioGenerateInput) =>
    request<AiScenarioPreview>({
      method: 'POST', url: '/training/admin/scenarios/ai-generate', data, timeout: 180_000,
    }),
  deleteScenario: (id: string) =>
    request<{ deleted: boolean }>({ method: 'DELETE', url: `/training/admin/scenarios/${id}` }),

  // ── 报名管理 ──
  /** 某门课的报名名单 */
  listEnrollments: (courseId: string, status?: string) =>
    request<TrainingAdminEnrollment[]>({
      method: 'GET',
      url: `/training/admin/courses/${courseId}/enrollments`,
      params: status ? { status } : undefined,
    }),
  /** 审核报名：通过 / 拒绝 */
  reviewEnrollment: (id: string, action: 'approve' | 'reject', reviewNote?: string) =>
    request<{ id: string; status: string }>({
      method: 'PUT',
      url: `/training/admin/enrollments/${id}/review`,
      data: { action, reviewNote },
    }),
  /** 批量审核报名 */
  batchReviewEnrollments: (data: { ids: string[]; action: 'approve' | 'reject' }) =>
    request<{ affected: number }>({ method: 'POST', url: '/training/admin/enrollments/batch-review', data }),
  upsertLesson: (data: {
    id?: string;
    courseId: string;
    title: string;
    summary?: string;
    content?: string;
    kind?: string;
    videoSource?: TrainingVideoSource;
    videoUrl?: string | null;
    videoConfig?: TrainingVideoConfig;
    videoPoster?: string | null;
    durationMin?: number;
    status?: string;
  }) => request({ method: 'PUT', url: '/training/admin/lessons', data }),
  /** 保存前试解析视频配置（含接口取址） */
  testLessonVideo: (data: {
    lessonId?: string;
    videoSource?: TrainingVideoSource;
    videoUrl?: string | null;
    videoConfig?: TrainingVideoConfig;
    videoPoster?: string | null;
  }) => request<TrainingLessonPlayInfo>({ method: 'POST', url: '/training/admin/lessons/video/test', data }),
  deleteLesson: (id: string) => request<{ deleted: boolean }>({ method: 'DELETE', url: `/training/admin/lessons/${id}` }),
  createCourseFromDoc: (data: { docIds: string[]; title?: string; category?: string; level?: number }) =>
    request<TrainingAdminCourse>({ method: 'POST', url: '/training/admin/courses/from-doc', data }),

  quizgenPreview: (data: { docIds: string[]; skillTag?: string }) =>
    request<{ docCount: number; items: QuizgenPreviewItem[] }>({
      method: 'POST',
      url: '/training/admin/quizgen/preview',
      data,
    }),
  quizgenGenerate: (data: { docIds: string[]; skillTag?: string }) =>
    request<{ created: number; docCount: number }>({
      method: 'POST',
      url: '/training/admin/quizgen/generate',
      data,
    }),

  listQuestions: (params?: {
    status?: string;
    skillTag?: string;
    sourceType?: string;
    search?: string;
    projectId?: string;
    page?: number;
    pageSize?: number;
  }) => request<Paginated<TrainingAdminQuestion>>({ method: 'GET', url: '/training/admin/questions', params }),
  skillTags: () => request<string[]>({ method: 'GET', url: '/training/admin/questions/skill-tags' }),
  upsertQuestion: (data: {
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
  }) => request<TrainingAdminQuestion>({ method: 'PUT', url: '/training/admin/questions', data }),
  reviewQuestion: (id: string, action: 'approve' | 'reject') =>
    request<TrainingAdminQuestion>({ method: 'POST', url: `/training/admin/questions/${id}/review`, data: { action } }),
  batchApprove: (ids: string[]) =>
    request<{ approved: number }>({ method: 'POST', url: '/training/admin/questions/batch-approve', data: { ids } }),
  /** 批量编辑：只提交需要修改的字段，其余保持不变 */
  batchUpdateQuestions: (data: {
    ids: string[];
    difficulty?: number;
    skillTag?: string;
    status?: string;
    type?: string;
    /** shared 表示改为全体通用（清空项目归属） */
    projectId?: string | null;
  }) => request<{ updated: number }>({ method: 'POST', url: '/training/admin/questions/batch-update', data }),
  batchDeleteQuestions: (ids: string[]) =>
    request<{ deleted: number }>({ method: 'POST', url: '/training/admin/questions/batch-delete', data: { ids } }),
  deleteQuestion: (id: string) => request<{ deleted: boolean }>({ method: 'DELETE', url: `/training/admin/questions/${id}` }),

  exportQuestions: (params?: { status?: string; skillTag?: string; sourceType?: string; search?: string }) =>
    request<QuestionExportBundle>({ method: 'GET', url: '/training/admin/questions/export', params }),
  importQuestions: (data: { items: QuestionTransferItem[]; mode?: 'skip' | 'overwrite' | 'append'; sourceType?: string }) =>
    request<QuestionImportResult>({ method: 'POST', url: '/training/admin/questions/import', data }),

  llmConfig: () => request<LlmConfigView>({ method: 'GET', url: '/training/admin/llm/config' }),
  saveLlmConfig: (data: LlmConfigInput) =>
    request<LlmConfigView>({ method: 'PUT', url: '/training/admin/llm/config', data }),
  /** 传入未保存的配置可直接测当前这份表单，便于“先测通再保存” */
  testLlm: (data?: LlmConfigInput) =>
    request<LlmTestResult>({
      method: 'POST', url: '/training/admin/llm/test', data, timeout: 180_000,
    }),
  /** 各 AI 场景提示词模板（含默认值、当前值与是否已自定义） */
  llmPrompts: () => request<AiPromptListResult>({ method: 'GET', url: '/training/admin/llm/prompts' }),
  saveLlmPrompt: (key: AiPromptKey, prompt: string) =>
    request<AiPromptListResult>({ method: 'PUT', url: `/training/admin/llm/prompts/${key}`, data: { prompt } }),
  /** 恢复单个场景的默认提示词 */
  resetLlmPrompt: (key: AiPromptKey) =>
    request<AiPromptListResult>({ method: 'DELETE', url: `/training/admin/llm/prompts/${key}` }),
  /** 全部恢复默认提示词 */
  resetAllLlmPrompts: () =>
    request<AiPromptListResult>({ method: 'DELETE', url: '/training/admin/llm/prompts' }),
  aiPreview: (data: {
    docIds?: string[]; text?: string; count?: number; types?: string[]; difficulty?: number; skillTag?: string;
  }) => request<AiPreviewResult>({
    method: 'POST', url: '/training/admin/questions/ai-preview', data, timeout: 180_000,
  }),

  listExams: (params?: { projectId?: string }) =>
    request<TrainingAdminExam[]>({ method: 'GET', url: '/training/admin/exams', params }),
  upsertExam: (data: {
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
  }) => request<TrainingAdminExam>({ method: 'PUT', url: '/training/admin/exams', data }),
  deleteExam: (id: string) => request<{ deleted: boolean }>({ method: 'DELETE', url: `/training/admin/exams/${id}` }),

  learners: (params?: { page?: number; pageSize?: number; search?: string }) =>
    request<Paginated<TrainingAdminLearner>>({ method: 'GET', url: '/training/admin/learners', params }),

  listBadges: () => request<TrainingBadgeAdmin[]>({ method: 'GET', url: '/training/admin/badges' }),
  upsertBadge: (data: { id?: string; key?: string; name: string; description?: string; icon?: string; color?: string; status?: string; sortOrder?: number }) =>
    request<TrainingBadgeAdmin>({ method: 'PUT', url: '/training/admin/badges', data }),
  deleteBadge: (id: string) => request<{ deleted: boolean }>({ method: 'DELETE', url: `/training/admin/badges/${id}` }),

  listPosts: () => request<TrainingAdminPost[]>({ method: 'GET', url: '/training/admin/posts' }),
  upsertPost: (data: { id: string; title?: string; body?: string; topic?: string; pinned?: boolean }) =>
    request<TrainingAdminPost>({ method: 'PUT', url: '/training/admin/posts', data }),
  deletePost: (id: string) => request<{ deleted: boolean }>({ method: 'DELETE', url: `/training/admin/posts/${id}` }),
  batchPosts: (data: { ids: string[]; action: 'delete' | 'pin' | 'hide'; pinned?: boolean; topic?: string }) =>
    request<{ affected: number }>({ method: 'POST', url: '/training/admin/posts/batch', data }),

  // 项目 / 任务 / 证书 / 评论 / 问卷 / 报表
  listProjects: () => request<TrainingProjectOption[]>({ method: 'GET', url: '/training/admin/projects' }),

  listTasks: () => request<TrainingAdminTask[]>({ method: 'GET', url: '/training/admin/tasks' }),
  upsertTask: (data: {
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
  }) => request<{ id: string }>({ method: 'PUT', url: '/training/admin/tasks', data }),
  taskLearners: (id: string) =>
    request<TrainingAdminTaskLearner[]>({ method: 'GET', url: `/training/admin/tasks/${id}/learners` }),
  remindTask: (id: string) =>
    request<{ reminded: number }>({ method: 'POST', url: `/training/admin/tasks/${id}/remind` }),
  deleteTask: (id: string) => request<{ deleted: boolean }>({ method: 'DELETE', url: `/training/admin/tasks/${id}` }),

  listCertificates: (params?: { userId?: string; sourceType?: string }) =>
    request<TrainingCertificateItem[]>({ method: 'GET', url: '/training/admin/certificates', params }),

  listComments: (params?: { courseId?: string; status?: string }) =>
    request<TrainingCourseCommentItem[]>({ method: 'GET', url: '/training/admin/comments', params }),
  reviewComment: (id: string, data: { action: 'reply' | 'hide' | 'show'; reply?: string }) =>
    request<TrainingCourseCommentItem>({ method: 'POST', url: `/training/admin/comments/${id}/review`, data }),

  listSurveys: () => request<TrainingAdminSurvey[]>({ method: 'GET', url: '/training/admin/surveys' }),
  upsertSurvey: (data: {
    id?: string;
    title: string;
    description?: string;
    questions?: TrainingSurveyQuestion[];
    status?: string;
  }) => request<{ id: string }>({ method: 'PUT', url: '/training/admin/surveys', data }),
  surveyResponses: (id: string) =>
    request<TrainingSurveyResult>({ method: 'GET', url: `/training/admin/surveys/${id}/responses` }),
  deleteSurvey: (id: string) => request<{ deleted: boolean }>({ method: 'DELETE', url: `/training/admin/surveys/${id}` }),

  reportCourses: () => request<TrainingReportRow[]>({ method: 'GET', url: '/training/admin/reports/courses' }),
  reportExams: () => request<TrainingReportRow[]>({ method: 'GET', url: '/training/admin/reports/exams' }),
  reportLearners: () => request<TrainingReportRow[]>({ method: 'GET', url: '/training/admin/reports/learners' }),
};
