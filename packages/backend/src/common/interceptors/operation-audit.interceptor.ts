import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import type { Request } from 'express';
import { createHash } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import type { GlobalAuditAction } from '../../modules/audit/operation-audit.constants';
import {
  auditChangeStore,
  sanitizeAuditPayload,
  type AuditChangeContext,
  type AuditChangeEntry,
} from '../audit/audit-change-context';
import { getClientIp } from '../security/client-ip';

/**
 * 全局操作审计拦截器（完整审计）
 * ------------------------------------------------------------------
 * 自动记录所有业务接口请求与登录/登出，写入 HrmsOperationAudit，
 * 与页面访问 / 签到签退记录一起展示在「员工操作日志」中。
 *
 * 记录范围：
 *  - 写操作：POST / PUT / PATCH / DELETE（新增 / 修改 / 删除 / 其它业务动作）；
 *  - 导出下载：路径含 export / download / template-download 的 GET；
 *  - 读取查看：其余业务 GET（api_read），已排除心跳、轮询、下拉选项等高频噪声；
 *  - 登录 / 两步验证 / 退出登录。
 *
 * 详情完整度：
 *  - 请求元信息：模块 / 对象 / 方法 / 路径 / 查询参数（脱敏）/ 提交内容（脱敏）；
 *  - 结果信息：成功或失败、状态码、耗时、新建或关联记录 ID、失败原因；
 *  - 变更对比：修改 / 删除类操作通过 Prisma 中间件抓取字段级变更前后（见 audit-change-context）；
 *  - 安全约束：密码 / 令牌 / 验证码等敏感字段一律打码，不落库；
 *  - 写入异常静默吞掉，绝不阻断主业务流程。
 */
@Injectable()
export class OperationAuditInterceptor implements NestInterceptor {
  constructor(private readonly prisma: PrismaService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const http = context.switchToHttp();
    const req = http.getRequest<Request & { user?: any }>();
    const method = String(req.method || '').toUpperCase();
    const rawPath = String(req.originalUrl || req.url || '').split('?')[0] || '/';
    const path = rawPath.startsWith('/api/')
      ? rawPath.slice(4)
      : rawPath === '/api'
        ? '/'
        : rawPath;

    const actionType = resolveGlobalAuditAction(method, path);
    if (!actionType) return next.handle();

    const startedAt = Date.now();
    const res = http.getResponse<{ statusCode?: number }>();
    const changeCtx: AuditChangeContext = { entries: [] };

    // 创建独立 Observable，把「订阅 → 业务处理」整体包进审计异步上下文，
    // 保证处理器内部 Prisma 写操作能拿到同一份变更收集容器。
    return new Observable((subscriber) => {
      auditChangeStore.run(changeCtx, () => {
        next
          .handle()
          .pipe(
            tap({
              next: (data) => {
                void this.persist(req, {
                  method,
                  path,
                  actionType,
                  status: 'success',
                  statusCode: res?.statusCode ?? 200,
                  durationMs: Date.now() - startedAt,
                  data,
                  changeCtx,
                });
              },
              error: (err: unknown) => {
                const errObj = err as { getStatus?: () => number; status?: number };
                const statusCode =
                  typeof errObj?.getStatus === 'function'
                    ? errObj.getStatus()
                    : errObj?.status ?? 500;
                void this.persist(req, {
                  method,
                  path,
                  actionType,
                  status: 'failed',
                  statusCode,
                  durationMs: Date.now() - startedAt,
                  error: err,
                  changeCtx,
                });
              },
            }),
          )
          .subscribe({
            next: (value) => subscriber.next(value),
            error: (err) => subscriber.error(err),
            complete: () => subscriber.complete(),
          });
      });
    });
  }

  private async persist(
    req: Request & { user?: any },
    info: {
      method: string;
      path: string;
      actionType: GlobalAuditAction;
      status: 'success' | 'failed';
      statusCode: number;
      durationMs: number;
      data?: unknown;
      error?: unknown;
      changeCtx?: AuditChangeContext;
    },
  ): Promise<void> {
    try {
      const actor = await this.resolveActor(req, info.actionType, info.status, info.data);
      const { moduleLabel, objectLabel } = describeOperation(info.path);
      const targetParts = [moduleLabel, objectLabel].filter(Boolean);
      if (info.actionType === 'login') {
        targetParts.length = 0;
        targetParts.push('账号认证', info.status === 'success' ? '登录成功' : '登录失败');
      } else if (info.actionType === 'logout') {
        targetParts.length = 0;
        targetParts.push('账号认证', '退出登录');
      }
      const resultId = extractResultId(info.data);
      const isRead = info.actionType === 'api_read';
      const query = sanitizeAuditPayload(
        req.query && Object.keys(req.query).length ? req.query : undefined,
      );
      // 读取类请求没有请求体；写请求保留脱敏后的提交内容（密码/令牌等已打码）
      const body = isRead ? undefined : sanitizeAuditPayload(req.body);
      const errorMessage = info.error ? extractErrorMessage(info.error) : undefined;
      const metadata = buildMetadata(
        {
          module: moduleLabel || undefined,
          object: objectLabel || undefined,
          method: info.method,
          path: info.path,
          query,
          body,
          status: info.status,
          statusCode: info.statusCode,
          durationMs: info.durationMs,
          resultId: resultId || undefined,
          account: actor.accountHint || undefined,
          error: errorMessage || undefined,
        },
        info.changeCtx?.entries,
      );

      await this.writeChainedAudit({
        userId: actor.userId ?? null,
        actionType: info.actionType,
        route: `${info.method} ${info.path}`.slice(0, 300),
        target: targetParts.join(' · ').slice(0, 200) || null,
        metadata,
        ipAddress: getClientIp(req) || null,
        userAgent: String(req.get?.('user-agent') || '').slice(0,500) || null,
      });
    } catch {
      // 审计写入失败不影响主流程
    }
  }

  /**
   * 等保二级审计防篡改：哈希链写入。
   * recordHash = sha256(prevHash + 本条记录核心字段 + createdAt)，prevHash 取上一条记录哈希。
   * 任何一条记录被事后修改或删除，后续记录校验都会失配。
   */
  private writeChainedAudit(input: {
    userId: string | null;
    actionType: string;
    route: string | null;
    target: string | null;
    metadata: string | null;
    ipAddress: string | null;
    userAgent: string | null;
  }): Promise<void> {
    const run = auditWriteQueue.then(async () => {
      const last = await this.prisma.hrmsOperationAudit.findFirst({
        where: { chainSeq: { not: null } },
        orderBy: { chainSeq: 'desc' },
        select: { recordHash: true, chainSeq: true },
      });
      const prevHash = last?.recordHash ?? 'GENESIS';
      const chainSeq = (last?.chainSeq ?? 0) + 1;
      const createdAt = new Date();
      const recordHash = computeAuditRecordHash(prevHash, input, createdAt);
      await this.prisma.hrmsOperationAudit.create({
        data: { ...input, prevHash, recordHash, chainSeq, createdAt },
      });
    });
    auditWriteQueue = run.catch(() => undefined);
    return run;
  }

  private async resolveActor(
    req: Request & { user?: any },
    actionType: GlobalAuditAction,
    status: 'success' | 'failed',
    data: unknown,
  ): Promise<{ userId?: string | null; accountHint?: string }> {
    // 系统账号（JWT 会话）；API Token 调用的 user 不对应 User 表，仅记录文字账号
    const reqUser = req.user;
    if (reqUser && reqUser.type !== 'api' && typeof reqUser.id === 'string') {
      return { userId: reqUser.id };
    }
    if (reqUser && reqUser.type === 'api') {
      return {
        userId: null,
        accountHint: String(reqUser.name || reqUser.username || 'API 调用'),
      };
    }

    // 登录 / 两步验证：请求经过 @Public，req.user 为空，从返回体或用户名反查
    if (actionType === 'login') {
      const payload = unwrapData(data) as Record<string, any> | undefined;
      const resultUserId =
        typeof payload?.user?.id === 'string'
          ? payload.user.id
          : typeof payload?.id === 'string' && payload?.username
            ? payload.id
            : null;
      const account = String(
        payload?.user?.username || payload?.account || req.body?.username || '',
      ).trim();
      if (resultUserId) return { userId: resultUserId, accountHint: account || undefined };
      if (status === 'failed' && account) {
        // 登录失败：按登录名关联到具体员工，便于审计「谁在尝试登录」
        const user = await this.prisma.user
          .findFirst({ where: { username: account }, select: { id: true } })
          .catch(() => null);
        return { userId: user?.id ?? null, accountHint: account.slice(0, 60) };
      }
      // 两步验证 challenge 阶段：账号在返回体 account 字段，暂不关联 userId
      if (account) return { userId: null, accountHint: account.slice(0, 60) };
    }
    return { userId: null };
  }
}

/** metadata 最大长度（超出时逐级裁剪变更 / 提交内容，保证仍是合法 JSON） */
const MAX_METADATA_LENGTH = 16000;

function buildMetadata(base: Record<string, unknown>, changes?: AuditChangeEntry[]): string {
  const clean = (value: Record<string, unknown>) => {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      if (val !== undefined) out[key] = val;
    }
    return out;
  };
  const withChanges = changes?.length ? { ...base, changes } : base;
  const candidates: Array<Record<string, unknown>> = [withChanges];
  if (changes?.length) {
    candidates.push({
      ...base,
      changes: changes.slice(0, 2).map((entry) => ({
        ...entry,
        changes: entry.changes?.slice(0, 8),
      })),
    });
  }
  const { body: _body, query: _query, changes: _changes, ...core } = withChanges;
  candidates.push(core);
  for (const candidate of candidates) {
    const json = JSON.stringify(clean(candidate));
    if (json.length <= MAX_METADATA_LENGTH) return json;
  }
  return JSON.stringify(clean(core)).slice(0, MAX_METADATA_LENGTH);
}

/** 从异常中提取对用户有意义的失败原因（不落堆栈） */
function extractErrorMessage(err: unknown): string | undefined {
  if (!err) return undefined;
  const errObj = err as { getResponse?: () => unknown; message?: unknown };
  let payload: unknown;
  try {
    payload = typeof errObj.getResponse === 'function' ? errObj.getResponse() : undefined;
  } catch {
    payload = undefined;
  }
  if (payload && typeof payload === 'object') {
    const message = (payload as { message?: unknown }).message;
    if (Array.isArray(message)) return message.join('；').slice(0, 300);
    if (typeof message === 'string') return message.slice(0, 300);
  }
  if (typeof payload === 'string') return payload.slice(0, 300);
  if (typeof errObj.message === 'string') return errObj.message.slice(0, 300);
  return undefined;
}

/** 任何方法都忽略的高频 / 无业务意义端点（心跳、刷新令牌、站内通知、健康检查等） */
const IGNORED_ANY_METHOD_PATHS: RegExp[] = [
  /^\/hrms\/attendance\/(activity|heartbeat|check-in|check-out|status)(\/|$)/,
  /^\/auth\/(refresh|activity)(\/|$)/,
  /^\/notifications(\/|$)/,
  /^\/health(\/|$)/,
  /^\/auth\/me(\/|$)/,
];

/** 仅忽略 GET 的轮询 / 启动引导 / 下拉选项 / 审计页自查询端点（对应写操作仍会审计） */
const IGNORED_GET_PATHS: RegExp[] = [
  /^\/hrms\/attendance\/(me|online|employees|inactivity-settings)(\/|$)/,
  /^\/hrms\/attendance\/audits\/?$/, // 查询审计日志本身不重复记入审计；/audits/export 仍按导出记录
  /^\/announcements\/(pending|active)(\/|$)/,
  /^\/workbench(\/|$)/, // 工作台进入首页自动加载的待办 / 日程 / 笔记等引导数据
  /^\/todos\/my(\/|$)/,
  /^\/license\/status(\/|$)/,
  /^\/entities\/catalog(\/|$)/,
  // 启动引导类配置读取：导航 / 主题 / 品牌 / 会话策略 / 多租户模式 / 使用指南，进入页面即重复触发
  /^\/settings\/(navigation\/layout|theme|branding)(\/|$)/,
  /^\/auth\/(session-policy|tenant-mode)(\/|$)/,
  /^\/guide\/available(\/|$)/,
];

const ACTION_VERBS = new Set([
  'evaluate', 'sync', 'generate', 'execute', 'run', 'test', 'download', 'export', 'import',
  'approve', 'reject', 'submit', 'cancel', 'upload', 'enable', 'disable', 'reset', 'retry',
  'activate', 'bind', 'unbind', 'close', 'reopen', 'toggle', 'refresh', 'publish', 'unpublish',
  'duplicate', 'restore', 'revoke', 'assign', 'confirm', 'verify', 'send', 'copy', 'share',
  'preview', 'query', 'validate', 'clear', 'clean', 'read', 'acknowledge',
]);

/** 将 HTTP 方法与路径归类为审计动作；返回 null 表示不记录 */
export function resolveGlobalAuditAction(method: string, path: string): GlobalAuditAction | null {
  if (IGNORED_ANY_METHOD_PATHS.some((re) => re.test(path))) return null;
  const upper = method.toUpperCase();
  const isRead = upper === 'GET' || upper === 'HEAD' || upper === 'OPTIONS';
  if (isRead) {
    if (IGNORED_GET_PATHS.some((re) => re.test(path))) return null;
    // 导出 / 下载类 GET 单独归类；其余业务读取记为查询查看
    if (/\/(export|download|template-download)(\/|$)/i.test(path)) return 'api_export';
    return upper === 'GET' ? 'api_read' : null;
  }
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(upper)) return null;
  if (/^\/auth\/(login|2fa\/verify)(\/|$)/.test(path)) return 'login';
  if (/^\/auth\/logout(\/|$)/.test(path)) return 'logout';
  if (/\/(export|download)(\/|$)/i.test(path)) return 'api_export';
  if (path.startsWith('/embed/')) return null;
  if (upper === 'DELETE') return 'api_delete';
  if (upper === 'PUT' || upper === 'PATCH') return 'api_update';
  const segs = path.split('/').filter(Boolean);
  const last = (segs[segs.length - 1] || '').toLowerCase();
  const secondLast = (segs[segs.length - 2] || '').toLowerCase();
  if (ACTION_VERBS.has(last) || ACTION_VERBS.has(secondLast) || /password|2fa|two-factor/.test(path)) {
    return 'api_action';
  }
  return 'api_create';
}

/** 业务模块中文名（按路由第一段） */
const MODULE_LABELS: Record<string, string> = {
  auth: '账号认证',
  users: '用户管理',
  roles: '角色权限',
  teams: '团队管理',
  tenants: '租户管理',
  settings: '系统设置',
  entities: '业务实体',
  records: '数据记录',
  workflows: '工作流',
  approval: '审批中心',
  'api-users': 'API 用户',
  activities: '动态',
  attachments: '附件',
  comments: '评论',
  notifications: '消息通知',
  dashboard: '工作台',
  workbench: '工作台',
  bi: '数据看板',
  'bi-center': '数据看板',
  hrms: 'HRMS 人力',
  tickets: '工单',
  todos: '待办',
  'customer-operations': '运营管理',
  analysis: '效能分析',
  'cost-comparison': '成本测算',
  knowledge: '知识库',
  guide: '使用指南',
  training: '培训学院',
  mail: '邮件服务',
  embed: '嵌入页面',
  platform: '平台管理',
  system: '系统存储',
  seats: '席位管理',
  announcements: '公告',
  cleanup: '数据清理',
  license: '授权管理',
};

/** 业务对象中文名（按路由中的静态名词段，取最后一个命中项） */
const OBJECT_LABELS: Record<string, string> = {
  projects: '项目',
  milestones: '项目里程碑',
  tasks: '项目任务',
  members: '项目成员',
  timesheets: '项目工时',
  acceptances: '交付验收',
  contracts: '项目合同',
  quality: '项目质检',
  inspections: '质检记录',
  templates: '质检模板',
  analysis: '考核分析',
  performance: '绩效',
  plans: '绩效方案',
  settlements: '绩效结算',
  rules: '规则',
  risk: '数据风控',
  events: '风险事件',
  users: '用户',
  roles: '角色',
  teams: '团队',
  tenants: '租户',
  settings: '设置',
  theme: '主题外观',
  navigation: '导航配置',
  personnel: '人事设置',
  'two-factor': '两步验证',
  security: '安全策略',
  session: '登录会话',
  entities: '业务实体',
  records: '数据记录',
  fields: '字段',
  workflows: '工作流',
  approvals: '审批',
  tickets: '工单',
  todos: '待办',
  boards: 'BI 看板',
  tables: 'BI 数据集',
  charts: '图表',
  shares: '分享链接',
  connectors: '数据连接',
  'bi-center': '数据看板',
  bindings: '数据绑定',
  leave: '请假',
  portal: '门户',
  employees: '员工档案',
  attendance: '考勤',
  'check-in': '签到',
  'check-out': '签退',
  'api-users': 'API 用户',
  tokens: 'API 令牌',
  attachments: '附件',
  comments: '评论',
  notifications: '通知',
  knowledge: '知识库',
  docs: '文档',
  courses: '课程',
  exams: '考试',
  training: '培训',
  mail: '邮件',
  config: '配置',
  'cost-comparison': '成本测算',
  workbench: '工作台',
  profile: '个人资料',
  password: '密码',
  permissions: '权限',
  license: '授权',
  seats: '席位',
  announcements: '公告',
  storage: '存储',
};

function isIdLike(segment: string): boolean {
  return (
    /^\d+$/.test(segment) ||
    /^[0-9a-f]{8}-[0-9a-f]{4}/i.test(segment) ||
    /^[a-z0-9]{20,}$/i.test(segment) ||
    /^[A-Z]{2,}-[A-Za-z0-9-]+$/.test(segment)
  );
}

/** 依据请求路径推导「模块 / 对象」中文名 */
export function describeOperation(path: string): { moduleLabel: string; objectLabel: string } {
  const segs = path.split('/').filter(Boolean);
  const first = (segs[0] || '').toLowerCase();
  const moduleLabel = MODULE_LABELS[first] ?? '';
  let objectLabel = '';
  for (const raw of segs.slice(1)) {
    const seg = raw.toLowerCase();
    if (isIdLike(raw)) continue;
    const label = OBJECT_LABELS[seg];
    if (label) objectLabel = label;
  }
  return { moduleLabel: moduleLabel || '系统', objectLabel };
}

function unwrapData(data: unknown): unknown {
  if (data && typeof data === 'object' && 'success' in (data as object) && 'data' in (data as object)) {
    return (data as { data: unknown }).data;
  }
  return data;
}

function extractResultId(data: unknown): string | undefined {
  const payload = unwrapData(data) as Record<string, any> | undefined;
  if (!payload || typeof payload !== 'object') return undefined;
  if (typeof payload.id === 'string') return payload.id;
  if (typeof payload.data?.id === 'string') return payload.data.id;
  return undefined;
}


/** 串行化审计链写入，避免并发请求读取到相同的上一条哈希导致分叉 */
let auditWriteQueue: Promise<void> = Promise.resolve();

export function computeAuditRecordHash(
  prevHash: string,
  record: {
    userId: string | null;
    actionType: string;
    route: string | null;
    target: string | null;
    metadata: string | null;
    ipAddress: string | null;
    userAgent: string | null;
  },
  createdAt: Date | string,
): string {
  const created = createdAt instanceof Date ? createdAt.toISOString() : String(createdAt);
  const payload = JSON.stringify([
    prevHash,
    record.userId,
    record.actionType,
    record.route,
    record.target,
    record.metadata,
    record.ipAddress,
    record.userAgent,
    created,
  ]);
  return createHash('sha256').update(payload).digest('hex');
}
