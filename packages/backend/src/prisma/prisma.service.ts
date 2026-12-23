import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
// 直接引具体文件，不走 ../common/tenant 桶文件：
// 桶文件会 re-export tenant.middleware，而中间件又 import 本服务，
// 形成 prisma.service → index → tenant.middleware → prisma.service 的循环。
// 循环会让装饰器元数据拿到 undefined，Nest 启动即报
// "Nest can't resolve dependencies of the TenantMiddleware (?)"。
import { currentTenantStore, runAsPlatform } from '../common/tenant/tenant-context';
import {
  DEFAULT_TENANT_ID,
  getDeployMode,
  isMultiTenant,
  PLATFORM_MODELS,
} from '../common/tenant/tenant.types';

/**
 * 支持 where 条件的 Prisma 操作白名单。
 * 不能对所有 action 一律注入：create / createMany 没有 where，凭空添加会报 unknown arg。
 */
const WHERE_ACTIONS: ReadonlySet<string> = new Set([
  'findUnique',
  'findUniqueOrThrow',
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'count',
  'aggregate',
  'groupBy',
  'update',
  'updateMany',
  'upsert',
  'delete',
  'deleteMany',
]);

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  constructor() {
    super({
      log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
    });
    this.installTenantMiddleware();
  }

  /**
   * 双模式租户隔离的唯一收口点。
   *
   * 用 $use 而非 $extends：全仓 47 个 service 注入的都是 PrismaService 实例本身，
   * $extends 会返回一个新 client，需要改所有注入点；$use 直接作用于当前实例，
   * 且对 $transaction 回调里的 tx 同样生效。
   *
   * 隔离字段由 DMMF 自动发现：schema 里带 tenantId 的业务表自动纳入，
   * 新增一张租户化表无需改这里。Tenant / TenantSubscription 是平台级元数据，显式排除。
   *
   * single 模式：只给写入打租户标记（为回填做准备），不注入查询过滤 —— 历史数据
   *   tenantId 为 null 时仍可正常读取，保证私有化实例零回归。
   * multi 模式：同时注入 where，强制按租户过滤。
   *
   * 已知边界（后续批次处理）：
   *   - $queryRaw / $executeRaw 不经过中间件，必须显式带 tenantId；
   *   - 嵌套写入（connectOrCreate / nested create）不递归注入，需调用方显式传；
   *   - 进程内缓存（AnalysisService.analysisCache 等）不在数据库层，key 需单独加租户前缀。
   */
  private installTenantMiddleware(): void {
    const tenantAwareModels = new Set(
      Prisma.dmmf.datamodel.models
        .filter(
          (model) =>
            !PLATFORM_MODELS.has(model.name) &&
            model.fields.some((field) => field.name === 'tenantId'),
        )
        .map((model) => model.name),
    );

    this.logger.log(
      `[tenant] mode=${getDeployMode()}, tenant-aware models=${tenantAwareModels.size}`,
    );

    this.$use(async (params, next) => {
      if (!params.model || !tenantAwareModels.has(params.model)) {
        return next(params);
      }
      const store = currentTenantStore();
      if (store.bypass) return next(params);

      const args: Record<string, unknown> = (params.args as Record<string, unknown>) ?? {};
      const tenantId = store.tenantId;

      // 1) 写入：两种模式都标记归属，从上线这一刻起的新数据自带租户，
      //    后续回填只需处理历史行。调用方显式传的 tenantId 优先保留。
      if (params.action === 'create' || params.action === 'createMany') {
        const stamp = (data: unknown): unknown => {
          if (data && typeof data === 'object' && !Array.isArray(data)) {
            const row = data as Record<string, unknown>;
            return row.tenantId === undefined ? { ...row, tenantId } : row;
          }
          return data;
        };
        if (Array.isArray(args.data)) {
          args.data = args.data.map(stamp);
        } else if (args.data) {
          args.data = stamp(args.data);
        }
      } else if (params.action === 'upsert' && args.create) {
        const create = args.create as Record<string, unknown>;
        if (create.tenantId === undefined) {
          args.create = { ...create, tenantId };
        }
      }

      // 2) 读取 / 更新 / 删除：仅 multi 模式强制按租户过滤。
      //    Prisma 5 的 extendedWhereUnique 允许在 findUnique/update/delete 的
      //    where 里附加非唯一字段作为过滤条件。
      if (isMultiTenant() && WHERE_ACTIONS.has(params.action)) {
        const where = (args.where ?? {}) as Record<string, unknown>;
        args.where = { ...where, tenantId };
      }

      (params as { args?: unknown }).args = args;
      return next(params);
    });
  }

  async onModuleInit() {
    await this.$connect();
    this.logger.log('数据库连接已建立');

    // SQLite 启用 WAL 模式提升并发
    if (process.env.DATABASE_URL?.startsWith('file:')) {
      try {
        await this.$queryRawUnsafe('PRAGMA journal_mode = WAL;');
        await this.$queryRawUnsafe('PRAGMA foreign_keys = ON;');
      } catch (err) {
        this.logger.warn(`SQLite PRAGMA 设置失败: ${err}`);
      }
    }

    // multi 模式启动自检：历史数据未回填时明确告警，避免「查不到数据」被误判为功能故障。
    if (isMultiTenant()) {
      const pending = await runAsPlatform(() =>
        this.user.count({ where: { tenantId: null } }),
      );
      if (pending > 0) {
        this.logger.error(
          `[tenant] 检测到 ${pending} 个账号尚未回填 tenantId，multi 模式下这些历史数据不可见；请先执行回填脚本。`,
        );
      }
    } else {
      // single 模式自检：库里若残留 multi 时期的其他租户账号 / 租户，虽然认证查询已
      // 通过 tenantUserScope() 限定在 _default，仍提示管理员清理，避免数据混在一起。
      const [residualTenants, residualUsers] = await Promise.all([
        runAsPlatform(() => this.tenant.count()),
        runAsPlatform(() =>
          this.user.count({
            where: {
              deletedAt: null,
              AND: [{ tenantId: { not: null } }, { tenantId: { not: DEFAULT_TENANT_ID } }],
            },
          }),
        ),
      ]);
      if (residualTenants > 0 || residualUsers > 0) {
        this.logger.warn(
          `[tenant] single 模式检测到其他租户残留数据：租户 ${residualTenants} 个、账号 ${residualUsers} 个；` +
            '按用户名 / 邮箱登录已限定 _default，建议归档或清理残留租户数据。',
        );
      }
    }
  }

  async onModuleDestroy() {
    await this.$disconnect();
    this.logger.log('数据库连接已关闭');
  }
}
