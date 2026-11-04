import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import {
  isMultiTenant,
  runAsPlatform,
  runWithTenant,
} from '../../common/tenant';
import {
  ADMIN_PERMISSION_ACTIONS,
  ADMIN_PERMISSION_ENTITIES,
} from '../seeds/seeds.service';
import * as argon2 from 'argon2';
import { randomBytes } from 'crypto';
import {
  CreateTenantDto,
  RESERVED_TENANT_CODES,
  ResetTenantAdminPasswordDto,
  UpdateTenantDto,
  UpdateTenantSubscriptionDto,
} from './dto/tenants.dto';

const TENANT_STATUSES = new Set(['active', 'suspended', 'archived']);
const SUBSCRIPTION_STATUSES = new Set(['active', 'expired', 'suspended']);
const PLANS = new Set(['trial', 'standard', 'enterprise']);

export interface TenantSummary {
  id: string;
  code: string;
  name: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  subscription: {
    plan: string;
    seatsLimit: number;
    modules: string[];
    status: string;
    expiresAt: string | null;
  } | null;
  activeUsers: number;
}

function randomPassword(): string {
  // 12 位、无易混淆字符的随机初始密码；仅创建/重置时明文返回一次
  const raw = randomBytes(9).toString('base64url');
  return raw.replace(/[+/=]/g, '').padEnd(12, 'a') || raw;
}

@Injectable()
export class TenantsService {
  private readonly logger = new Logger(TenantsService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** 租户列表 + 订阅 + 席位用量。Tenant/TenantSubscription 是平台表，天然不被租户过滤。 */
  async list(): Promise<TenantSummary[]> {
    const [tenants, subscriptions, seatCounts] = await Promise.all([
      this.prisma.tenant.findMany({ orderBy: { createdAt: 'desc' } }),
      this.prisma.tenantSubscription.findMany(),
      runAsPlatform(() =>
        this.prisma.user.groupBy({
          by: ['tenantId'],
          where: {
            tenantId: { not: null },
            deletedAt: null,
            status: 'active',
          },
          _count: { _all: true },
        }),
      ),
    ]);

    const subByTenant = new Map(subscriptions.map((s) => [s.tenantId, s]));
    const seatsByTenant = new Map(
      seatCounts.map((row) => [row.tenantId as string, row._count._all]),
    );

    return tenants.map((t) => {
      const sub = subByTenant.get(t.id);
      return {
        id: t.id,
        code: t.code,
        name: t.name,
        status: t.status,
        createdAt: t.createdAt,
        updatedAt: t.updatedAt,
        subscription: sub
          ? {
              plan: sub.plan,
              seatsLimit: sub.seatsLimit,
              modules: this.parseModules(sub.modules),
              status: sub.status,
              expiresAt: sub.expiresAt ? sub.expiresAt.toISOString() : null,
            }
          : null,
        activeUsers: seatsByTenant.get(t.id) ?? 0,
      };
    });
  }

  /**
   * 开通租户：建租户 + 订阅 + 播种基础数据（角色/权限/管理员）。
   *
   * 返回的管理员密码只在本次响应里明文出现一次；
   * 平台不保存明文，忘记密码只能重置。
   */
  async create(dto: CreateTenantDto) {
    // 单租户实例里开新租户没有意义：先让平台管理员在「运行模式」里切换，
    // 这样不会出现「有租户数据但隔离没开」的静默错误。
    if (!isMultiTenant()) {
      throw new BadRequestException(
        '当前为单租户模式，请先在「运行模式」切换到多租户并重启后端，再开通租户',
      );
    }
    const code = dto.code.trim().toLowerCase();
    if (RESERVED_TENANT_CODES.has(code)) {
      throw new BadRequestException('该短码为平台保留字，请换一个');
    }
    const exists = await this.prisma.tenant.findFirst({ where: { code } });
    if (exists) {
      throw new ConflictException('租户短码已被占用');
    }

    const plan = this.normalizePlan(dto.plan);
    const adminUsername = (dto.adminUsername ?? 'admin').trim();
    if (!/^[a-zA-Z0-9_.-]{2,50}$/.test(adminUsername)) {
      throw new BadRequestException('管理员用户名格式不合法');
    }
    const adminPassword = dto.adminPassword?.trim() || randomPassword();
    const adminEmail =
      dto.adminEmail?.trim() || `${adminUsername}@${code}.tenant.local`;

    const tenant = await this.prisma.$transaction(async (tx) => {
      const created = await tx.tenant.create({
        data: { code, name: dto.name.trim() },
      });
      await tx.tenantSubscription.create({
        data: {
          tenantId: created.id,
          plan,
          seatsLimit: dto.seatsLimit ?? 10,
          expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
          status: 'active',
        },
      });
      return created;
    });

    try {
      await runWithTenant(tenant.id, () =>
        this.provisionTenant(tenant.id, {
          name: dto.name.trim(),
          adminUsername,
          adminPassword,
          adminEmail,
        }),
      );
    } catch (error) {
      // 播种失败时回滚租户记录，避免留下「开通了一半」的僵尸租户
      await this.prisma.tenant.delete({ where: { id: tenant.id } }).catch(() => undefined);
      this.logger.error(`租户 ${code} 初始化失败：${error instanceof Error ? error.message : error}`);
      throw error;
    }

    this.logger.log(`租户开通完成：${code}（${dto.name.trim()}），管理员 ${adminUsername}`);

    return {
      id: tenant.id,
      code: tenant.code,
      name: tenant.name,
      status: tenant.status,
      createdAt: tenant.createdAt,
      subscription: {
        plan,
        seatsLimit: dto.seatsLimit ?? 10,
        expiresAt: dto.expiresAt ?? null,
      },
      admin: {
        username: adminUsername,
        password: adminPassword,
        /** 密码是系统生成的还是平台指定的 */
        generated: !dto.adminPassword?.trim(),
      },
    };
  }

  async update(id: string, dto: UpdateTenantDto) {
    const tenant = await this.prisma.tenant.findUnique({ where: { id } });
    if (!tenant) throw new NotFoundException('租户不存在');

    if (dto.status !== undefined) {
      if (!TENANT_STATUSES.has(dto.status)) {
        throw new BadRequestException('非法的租户状态');
      }
      if (tenant.code === '_default' && dto.status !== 'active') {
        throw new BadRequestException('内置平台租户不可停用');
      }
      // 租户状态与订阅状态保持联动：暂停租户时同步暂停订阅，
      // 这样 TenantSubscriptionGuard 在每个请求上都能拦住该租户的访问。
      await this.prisma.tenantSubscription.updateMany({
        where: { tenantId: id },
        data: { status: dto.status === 'active' ? 'active' : dto.status },
      });
    }

    return this.prisma.tenant.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
      },
    });
  }

  async updateSubscription(id: string, dto: UpdateTenantSubscriptionDto) {
    const tenant = await this.prisma.tenant.findUnique({ where: { id } });
    if (!tenant) throw new NotFoundException('租户不存在');

    if (dto.plan !== undefined) this.normalizePlan(dto.plan);
    if (dto.status !== undefined && !SUBSCRIPTION_STATUSES.has(dto.status)) {
      throw new BadRequestException('非法的订阅状态');
    }
    if (dto.modules !== undefined) this.parseModules(dto.modules);

    const data: Record<string, unknown> = {};
    if (dto.plan !== undefined) data.plan = dto.plan;
    if (dto.seatsLimit !== undefined) data.seatsLimit = dto.seatsLimit;
    if (dto.modules !== undefined) data.modules = dto.modules;
    if (dto.status !== undefined) data.status = dto.status;
    if (dto.expiresAt !== undefined) {
      // 空字符串 = 改为长期有效
      data.expiresAt = dto.expiresAt.trim() ? new Date(dto.expiresAt) : null;
    }

    return this.prisma.tenantSubscription.upsert({
      where: { tenantId: id },
      create: { tenantId: id, ...data },
      update: data,
    });
  }

  /** 平台侧重置租户管理员密码（并清除 2FA 绑定，避免管理员锁死自己） */
  async resetAdminPassword(id: string, dto: ResetTenantAdminPasswordDto) {
    const tenant = await this.prisma.tenant.findUnique({ where: { id } });
    if (!tenant) throw new NotFoundException('租户不存在');

    const admins = await runAsPlatform(() =>
      this.prisma.user.findMany({
        where: {
          tenantId: id,
          deletedAt: null,
          roles: { some: { role: { name: 'admin' } } },
        },
        orderBy: { createdAt: 'asc' },
        select: { id: true, username: true },
      }),
    );
    if (admins.length === 0) {
      throw new NotFoundException('该租户尚未初始化管理员账号');
    }

    const target = admins[0];
    const password = dto.newPassword?.trim() || randomPassword();
    const passwordHash = await argon2.hash(password);

    await runAsPlatform(() =>
      this.prisma.user.update({
        where: { id: target.id },
        data: {
          passwordHash,
          status: 'active',
          // 丢失 2FA 设备是重置密码最常见的动因，一并解绑
          twoFactorEnabled: false,
          twoFactorSecret: null,
          twoFactorPendingSecret: null,
          twoFactorConfirmedAt: null,
          twoFactorRecoveryCodes: null,
        },
      }),
    );

    this.logger.log(`已重置租户 ${tenant.code} 管理员 ${target.username} 的密码`);

    return {
      username: target.username,
      password,
      generated: !dto.newPassword?.trim(),
    };
  }

  // ─────────────── 租户详情 / 账号 ───────────────

  /** 租户详情：订阅、席位用量、数据规模、管理员账号。 */
  async detail(id: string) {
    const tenant = await runAsPlatform(() =>
      this.prisma.tenant.findFirst({ where: { id } }),
    );
    if (!tenant) throw new NotFoundException('租户不存在');

    const subscription = await runAsPlatform(() =>
      this.prisma.tenantSubscription.findFirst({ where: { tenantId: id } }),
    );

    const [users, activeUsers, records, tickets, shops, roleCount, adminRows] =
      await runAsPlatform(async () => {
        const where = { tenantId: id, deletedAt: null };
        return Promise.all([
          this.prisma.user.count({ where }),
          this.prisma.user.count({ where: { ...where, status: 'active' } }),
          this.prisma.biDataRecord.count({ where: { tenantId: id } }),
          this.prisma.record.count({ where: { tenantId: id, deletedAt: null } }),
          this.prisma.biShop.count({ where: { tenantId: id } }),
          this.prisma.role.count({ where: { tenantId: id } }),
          this.prisma.user.findMany({
            where: {
              tenantId: id,
              deletedAt: null,
              roles: { some: { role: { name: 'admin' } } },
            },
            orderBy: { createdAt: 'asc' },
            select: { id: true, username: true, email: true, status: true },
          }),
        ]);
      });

    return {
      id: tenant.id,
      code: tenant.code,
      name: tenant.name,
      status: tenant.status,
      createdAt: tenant.createdAt.toISOString(),
      updatedAt: tenant.updatedAt.toISOString(),
      subscription: subscription
        ? {
            plan: subscription.plan,
            seatsLimit: subscription.seatsLimit,
            modules: this.parseModules(subscription.modules),
            status: subscription.status,
            expiresAt: subscription.expiresAt?.toISOString() ?? null,
          }
        : null,
      stats: { users, activeUsers, biRecords: records, bizRecords: tickets, shops, roles: roleCount },
      admins: adminRows,
    };
  }

  /** 租户内账号列表（平台运维排查用）。 */
  async users(id: string, keyword?: string) {
    const tenant = await runAsPlatform(() =>
      this.prisma.tenant.findFirst({ where: { id }, select: { id: true } }),
    );
    if (!tenant) throw new NotFoundException('租户不存在');

    const kw = keyword?.trim();
    const rows = await runAsPlatform(() =>
      this.prisma.user.findMany({
        where: {
          tenantId: id,
          deletedAt: null,
          ...(kw
            ? {
                OR: [
                  { username: { contains: kw } },
                  { email: { contains: kw } },
                  { firstName: { contains: kw } },
                  { lastName: { contains: kw } },
                ],
              }
            : {}),
        },
        orderBy: [{ createdAt: 'asc' }],
        take: 300,
        select: {
          id: true,
          username: true,
          email: true,
          firstName: true,
          lastName: true,
          status: true,
          lastLoginAt: true,
          createdAt: true,
          twoFactorEnabled: true,
          roles: { select: { role: { select: { name: true, label: true } } } },
        },
      }),
    );

    return rows.map((row) => ({
      id: row.id,
      username: row.username,
      email: row.email,
      name: `${row.firstName ?? ''}${row.lastName ?? ''}`.trim(),
      status: row.status,
      lastLoginAt: row.lastLoginAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      twoFactorEnabled: row.twoFactorEnabled,
      roles: row.roles.map((item) => item.role.label || item.role.name),
    }));
  }

  /** 启用 / 停用租户内账号。停用最后一个管理员会被拒绝，避免租户锁死。 */
  async setUserStatus(id: string, userId: string, status: string) {
    if (!['active', 'inactive', 'suspended'].includes(status)) {
      throw new BadRequestException('非法的账号状态');
    }
    const user = await runAsPlatform(() =>
      this.prisma.user.findFirst({
        where: { id: userId, tenantId: id, deletedAt: null },
        select: {
          id: true,
          username: true,
          roles: { select: { role: { select: { name: true } } } },
        },
      }),
    );
    if (!user) throw new NotFoundException('账号不存在或不属于该租户');

    const isAdmin = user.roles.some((item) => item.role.name === 'admin');
    if (isAdmin && status !== 'active') {
      const otherAdmins = await runAsPlatform(() =>
        this.prisma.user.count({
          where: {
            tenantId: id,
            deletedAt: null,
            status: 'active',
            id: { not: userId },
            roles: { some: { role: { name: 'admin' } } },
          },
        }),
      );
      if (otherAdmins === 0) {
        throw new BadRequestException('该账号是本租户唯一可用管理员，停用会导致租户无法登录');
      }
    }

    await runAsPlatform(() =>
      this.prisma.user.update({ where: { id: userId }, data: { status } }),
    );
    this.logger.log(`租户 ${id} 账号 ${user.username} 状态改为 ${status}`);
    return { id: userId, status };
  }

  /**
   * 席位校验：multi 模式下新建账号不得超过订阅席位。
   * single 模式不限制 —— 私有化部署的席位由实例授权（LicenseService）负责。
   */
  async assertSeatAvailable(tenantId: string): Promise<void> {
    if (!isMultiTenant()) return;
    const subscription = await runAsPlatform(() =>
      this.prisma.tenantSubscription.findFirst({
        where: { tenantId },
        select: { seatsLimit: true, plan: true },
      }),
    );
    if (!subscription || subscription.seatsLimit <= 0) return;

    const used = await runAsPlatform(() =>
      this.prisma.user.count({
        where: { tenantId, deletedAt: null, status: 'active' },
      }),
    );
    if (used >= subscription.seatsLimit) {
      throw new BadRequestException(
        `席位已用完（${used}/${subscription.seatsLimit}），请在「平台管理 → 租户详情」调整席位上限`,
      );
    }
  }

  // ─────────────── 内部 ───────────────

  private normalizePlan(plan?: string): string {
    const value = plan?.trim() || 'trial';
    if (!PLANS.has(value)) {
      throw new BadRequestException('非法的套餐：trial | standard | enterprise');
    }
    return value;
  }

  private parseModules(raw: string | null | undefined): string[] {
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      throw new BadRequestException('modules 必须是 JSON 数组字符串');
    }
  }

  /**
   * 新租户基础数据播种：与首次启动种子（SeedsService）同构 ——
   * admin/manager/agent 三个系统角色、admin 全量权限、管理员账号。
   * 必须在 runWithTenant(tenantId) 上下文里执行，让 Prisma 中间件
   * 自动把所有新建行打上该租户标记。
   */
  private async provisionTenant(
    tenantId: string,
    input: { name: string; adminUsername: string; adminPassword: string; adminEmail: string },
  ): Promise<void> {
    const roleDefs = [
      { name: 'admin', label: '系统管理员', description: '拥有全部权限', dataScope: 'all', isSystem: true },
      { name: 'manager', label: '主管', description: '管理团队工单', dataScope: 'team', isSystem: true },
      { name: 'agent', label: '客服', description: '处理分配给自己的工单', dataScope: 'self', isSystem: true },
    ];

    const roleIdByName = new Map<string, string>();
    for (const def of roleDefs) {
      const role = await this.prisma.role.create({ data: def });
      roleIdByName.set(def.name, role.id);
    }

    // admin：全部实体 × 全部动作，与主租户种子保持一致
    const adminRoleId = roleIdByName.get('admin')!;
    const adminPerms = ADMIN_PERMISSION_ENTITIES.flatMap((entity) =>
      ADMIN_PERMISSION_ACTIONS.map((action) => ({
        roleId: adminRoleId,
        entity,
        action,
        scope: 'all',
      })),
    );
    // manager / agent：与主租户种子一致的基线权限
    const managerRoleId = roleIdByName.get('manager')!;
    const agentRoleId = roleIdByName.get('agent')!;
    const baselinePerms = [
      ...['create', 'read', 'update', 'delete', 'export', 'assign'].flatMap((action) => [
        { roleId: managerRoleId, entity: 'Ticket', action, scope: 'team' },
        { roleId: managerRoleId, entity: 'Customer', action, scope: 'team' },
      ]),
      ...['create', 'read', 'update', 'assign'].map((action) => ({
        roleId: agentRoleId,
        entity: 'Ticket',
        action,
        scope: 'self',
      })),
      { roleId: agentRoleId, entity: 'Customer', action: 'read', scope: 'self' },
    ];
    await this.prisma.rolePermission.createMany({
      data: [...adminPerms, ...baselinePerms],
    });

    // 管理员账号（密码哈希后入库，明文不落库）
    const passwordHash = await argon2.hash(input.adminPassword);
    const adminUser = await this.prisma.user.create({
      data: {
        username: input.adminUsername,
        email: input.adminEmail,
        passwordHash,
        firstName: '管理员',
        lastName: input.name,
        status: 'active',
      },
    });
    await this.prisma.userRole.create({
      data: { userId: adminUser.id, roleId: adminRoleId },
    });

    // 写入种子完成标记：单例配置表（BiSetting 等）由各服务按
    // tenantSingletonId() 懒创建，无需在这里预置
    await this.prisma.setting.create({
      data: { key: 'seed.completed', value: '1', type: 'string' },
    });

    void tenantId;
  }
}
