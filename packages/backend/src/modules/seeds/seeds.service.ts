import { currentTenantId, tenantSingletonId } from '../../common/tenant';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { toJsonString } from '../../common/utils';
import * as argon2 from 'argon2';

// admin 角色拥有的全部权限实体（新增模块时在此补充，增量同步逻辑会自动补权）
// 导出供租户开通（tenants.service）复用，保证新租户的管理员权限与主租户一致
export const ADMIN_PERMISSION_ENTITIES = [
  'Ticket', 'Customer', 'User', 'Role', 'Team', 'Entity', 'Workflow',
  'ApiUser', 'Activity', 'Attachment', 'Notification', 'Comment', 'Setting',
  'BiDashboard', 'BiDashboardLayout', 'BiConfig',
  'Analysis',
  'HrmsPrediction', 'HrmsAttendance', 'HrmsAudit', 'HrmsDataSource',
  'HrmsManagement',
  'CostComparison',
  'CustomerOperationsDashboard', 'QualityInspection', 'ProjectContract',
  'PerformanceSettlement', 'RiskControl',
  'Approval', 'KnowledgeBase', 'Training', 'Announcement',
];
export const ADMIN_PERMISSION_ACTIONS = ['create', 'read', 'update', 'delete', 'export', 'assign', 'share'];

@Injectable()
export class SeedsService implements OnModuleInit {
  private readonly logger = new Logger(SeedsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async onModuleInit() {
    await this.run();
    await this.runBiV2Seed();
    // 无论是否首次启动，都增量同步 admin 权限 + 必需基准数据，确保新增模块不会被遗漏
    await this.syncAdminPermissions();
    await this.ensureWorkHoursSetting();
    await this.ensureNavigationDefaults();
  }

  async run(): Promise<void> {
    const flag = await this.prisma.setting.findFirst({
      where: { key: 'seed.completed' },
    });
    if (flag?.value === '1') {
      return;
    }

    this.logger.log('🌱 首次启动, 开始初始化种子数据...');

    try {
      await this.prisma.$transaction(async (tx) => {
        await this.seedRoles(tx);
        await this.seedAdminUser(tx);
        await this.seedTeams(tx);
        await this.seedTicketEntity(tx);
        await this.seedCustomerEntity(tx);
        await tx.setting.upsert({
          where: { tenantId_key: { tenantId: currentTenantId(), key: 'seed.completed' } },
          create: { key: 'seed.completed', value: '1', type: 'string' },
          update: { value: '1' },
        });
      });
      const finalUsername = this.config.get<string>('ADMIN_USERNAME', 'admin');
      const finalPassword = this.config.get<string>('ADMIN_PASSWORD', 'admin@123456');
      this.logger.log('✅ 种子数据初始化完成');
      this.logger.log(`   默认管理员: ${finalUsername} / ${finalPassword}`);
    } catch (err) {
      this.logger.error(`种子数据初始化失败: ${err}`);
      throw err;
    }
  }
private async seedRoles(tx: any) {
    const roles = [
      {
        name: 'admin',
        label: '系统管理员',
        description: '拥有全部权限',
        dataScope: 'all',
        isSystem: true,
      },
      {
        name: 'manager',
        label: '主管',
        description: '管理团队工单',
        dataScope: 'team',
        isSystem: true,
      },
      {
        name: 'agent',
        label: '客服',
        description: '处理分配给自己的工单',
        dataScope: 'self',
        isSystem: true,
      },
    ];

    for (const r of roles) {
      // 业务唯一键已改为 [tenantId, name] 复合唯一，upsert 需带租户；
      // 这里用 findFirst + 按 id 更新，避免依赖当前租户是否已回填。
      const existing = await tx.role.findFirst({ where: { name: r.name } });
      if (existing) {
        await tx.role.update({
          where: { id: existing.id },
          data: { label: r.label, description: r.description },
        });
      } else {
        await tx.role.create({ data: r });
      }
    }

    // 管理员拥有所有系统实体的全部权限
    const adminRole = await tx.role.findFirst({ where: { name: 'admin' } });
    if (!adminRole) return;

    const entities = ADMIN_PERMISSION_ENTITIES;
    const actions = ADMIN_PERMISSION_ACTIONS;

    for (const entity of entities) {
      for (const action of actions) {
        await tx.rolePermission.upsert({
          where: {
            roleId_entity_action: { roleId: adminRole.id, entity, action },
          },
          create: { roleId: adminRole.id, entity, action, scope: 'all' },
          update: { scope: 'all' },
        });
      }
    }
    const managerRole = await tx.role.findFirst({ where: { name: 'manager' } });
    if (managerRole) {
      for (const action of ['create', 'read', 'update', 'delete', 'export', 'assign']) {
        await tx.rolePermission.upsert({
          where: {
            roleId_entity_action: { roleId: managerRole.id, entity: 'Ticket', action },
          },
          create: { roleId: managerRole.id, entity: 'Ticket', action, scope: 'team' },
          update: { scope: 'team' },
        });
        await tx.rolePermission.upsert({
          where: {
            roleId_entity_action: { roleId: managerRole.id, entity: 'Customer', action },
          },
          create: { roleId: managerRole.id, entity: 'Customer', action, scope: 'team' },
          update: { scope: 'team' },
        });
      }
    }
    const agentRole = await tx.role.findFirst({ where: { name: 'agent' } });
    if (agentRole) {
      for (const action of ['create', 'read', 'update', 'assign']) {
        await tx.rolePermission.upsert({
          where: {
            roleId_entity_action: { roleId: agentRole.id, entity: 'Ticket', action },
          },
          create: { roleId: agentRole.id, entity: 'Ticket', action, scope: 'self' },
          update: { scope: 'self' },
        });
      }
      await tx.rolePermission.upsert({
        where: {
          roleId_entity_action: { roleId: agentRole.id, entity: 'Customer', action: 'read' },
        },
        create: { roleId: agentRole.id, entity: 'Customer', action: 'read', scope: 'self' },
        update: { scope: 'self' },
      });
    }
  }
private async seedAdminUser(tx: any) {
    const username = this.config.get<string>('ADMIN_USERNAME', 'admin');
    const password = this.config.get<string>('ADMIN_PASSWORD', 'admin@123456');
    const email = this.config.get<string>('ADMIN_EMAIL', 'admin@example.com');
    const fullName = this.config.get<string>('ADMIN_NAME', '超级管理员');

    // 唯一键已是 [tenantId, username]，这里按租户内查找（middleware 已限租户）
    const existing = await tx.user.findFirst({ where: { username } });
    if (existing) return;

    const passwordHash = await argon2.hash(password);
    const adminRole = await tx.role.findFirst({ where: { name: 'admin' } });

    // 拆分姓名
    const parts = fullName.split(/\s+/);
    const firstName = parts[0] ?? '管理员';
    const lastName = parts.slice(1).join(' ') || '管理员';

    const user = await tx.user.create({
      data: {
        username,
        email,
        passwordHash,
        firstName,
        lastName,
        status: 'active',
      },
    });

    if (adminRole) {
      await tx.userRole.create({
        data: { userId: user.id, roleId: adminRole.id },
      });
    }
  }
private async seedTeams(tx: any) {
    const teams = [
      { name: 'support', description: '客服支持团队' },
      { name: 'dev', description: '开发团队' },
    ];
    for (const t of teams) {
      const existing = await tx.team.findFirst({ where: { name: t.name } });
      if (existing) {
        await tx.team.update({
          where: { id: existing.id },
          data: { description: t.description },
        });
      } else {
        await tx.team.create({ data: t });
      }
    }
  }
private async seedTicketEntity(tx: any) {
    const existing = await tx.entityDef.findFirst({ where: { name: 'Ticket' } });
    if (existing) return;

    const entity = await tx.entityDef.create({
      data: {
        name: 'Ticket',
        label: '工单',
        labelSingular: '工单',
        labelPlural: '工单',
        description: '客户服务工单',
        icon: 'ticket',
        color: '#1890ff',
        isSystem: true,
        isActive: true,
      },
    });

    const fields = [
      { name: 'subject', label: '主题', type: 'varchar', isRequired: true, isSearchable: true, maxLength: 200, order: 0, options: { isSystem: true } },
      { name: 'status', label: '状态', type: 'enum', isRequired: true, isSearchable: true, isAudited: true, order: 1, options: { isSystem: true, enumOptions: [
        { value: 'open', label: '待处理', color: '#faad14' },
        { value: 'inProgress', label: '处理中', color: '#1890ff' },
        { value: 'pending', label: '挂起', color: '#8c8c8c' },
        { value: 'resolved', label: '已解决', color: '#52c41a' },
        { value: 'closed', label: '已关闭', color: '#d9d9d9' },
        { value: 'reopened', label: '已重开', color: '#fa8c16' },
      ] }, defaultValue: 'open' },
      { name: 'priority', label: '优先级', type: 'enum', isRequired: true, isSearchable: true, isAudited: true, order: 2, options: { isSystem: true, enumOptions: [
        { value: 'low', label: '低', color: '#52c41a' },
        { value: 'medium', label: '中', color: '#faad14' },
        { value: 'high', label: '高', color: '#fa541c' },
        { value: 'urgent', label: '紧急', color: '#f5222d' },
      ] }, defaultValue: 'medium' },
      { name: 'type', label: '类型', type: 'enum', isRequired: false, isSearchable: true, order: 3, options: { isSystem: true, enumOptions: [
        { value: 'question', label: '咨询' },
        { value: 'incident', label: '故障' },
        { value: 'problem', label: '问题' },
        { value: 'change', label: '变更' },
        { value: 'complaint', label: '投诉' },
      ] } },
      { name: 'description', label: '描述', type: 'text', isRequired: false, order: 4, options: { isSystem: true } },
      { name: 'dueDate', label: '截止时间', type: 'datetime', isRequired: false, isAudited: true, order: 6, options: { isSystem: true } },
      { name: 'ticketNumber', label: '工单编号', type: 'autoNumber', isUnique: true, isSearchable: true, order: 7, options: { isSystem: true, autoNumberPrefix: 'TKT', autoNumberPadding: 6 } },
      { name: 'source', label: '来源', type: 'enum', isRequired: false, isSearchable: true, order: 8, options: { isSystem: true, enumOptions: [
        { value: 'web', label: '网页' },
        { value: 'email', label: '邮件' },
        { value: 'phone', label: '电话' },
        { value: 'wechat', label: '微信' },
        { value: 'api', label: 'API' },
      ] }, defaultValue: 'web' },
      { name: 'customerId', label: '客户', type: 'link', isRequired: false, order: 9, options: { isSystem: true, linkEntity: 'Customer' } },
      { name: 'tags', label: '标签', type: 'multiEnum', isRequired: false, isSearchable: true, order: 10, options: { isSystem: true, enumOptions: [] } },
    ];

    for (const f of fields) {
      const { options, defaultValue, ...rest } = f as any;
      await tx.fieldDef.create({
        data: {
          ...rest,
          entityId: entity.id,
          defaultValue: defaultValue !== undefined ? toJsonString(defaultValue) : null,
          options: options !== undefined ? toJsonString(options) : null,
        },
      });
    }

    // 默认列表布局
    await tx.layoutDef.create({
      data: {
        entityId: entity.id,
        type: 'list',
        name: '默认列表',
        panels: toJsonString({
          columns: [
            { field: 'ticketNumber', label: '工单号', width: 120, isLink: true },
            { field: 'subject', label: '主题', isLink: true },
            { field: 'status', label: '状态', width: 100 },
            { field: 'priority', label: '优先级', width: 100 },
            { field: 'assignedTeam', label: '负责团队', width: 140 },
            { field: 'assignedTo', label: '指派人员', width: 140 },
            { field: 'createdAt', label: '创建时间', width: 160, isSortable: true },
          ],
        }),
        isDefault: true,
      },
    });

    // 默认详情布局
    await tx.layoutDef.create({
      data: {
        entityId: entity.id,
        type: 'detail',
        name: '默认详情',
        panels: toJsonString([
          {
            label: '基本信息',
            columns: 2,
            rows: [
              { cells: [{ field: 'subject', colspan: 2 }] },
              { cells: [{ field: 'ticketNumber' }, { field: 'status' }] },
              { cells: [{ field: 'priority' }, { field: 'type' }] },
              { cells: [{ field: 'source' }, { field: 'dueDate' }] },
              { cells: [{ field: 'customerId', colspan: 2 }] },
            ],
          },
          {
            label: '描述',
            columns: 1,
            rows: [{ cells: [{ field: 'description' }] }],
          },
          {
            label: '附件',
            columns: 1,
            rows: [{ cells: [{ field: '__ticket_attachments' }] }],
          },
          {
            label: '处理动态',
            columns: 1,
            rows: [{ cells: [{ field: '__ticket_activity_feed' }] }],
          },
        ]),
        isDefault: true,
      },
    });

    // 默认编辑布局
    await tx.layoutDef.create({
      data: {
        entityId: entity.id,
        type: 'edit',
        name: '默认编辑',
        panels: toJsonString([
          {
            label: '基本信息',
            columns: 2,
            rows: [
              { cells: [{ field: 'subject', colspan: 2 }] },
              { cells: [{ field: 'status' }, { field: 'priority' }] },
              { cells: [{ field: 'type' }, { field: 'source' }] },
              { cells: [{ field: 'dueDate' }, { field: 'customerId' }] },
              { cells: [{ field: 'description', colspan: 2 }] },
            ],
          },
        ]),
        isDefault: true,
      },
    });
  }
private async seedCustomerEntity(tx: any) {
    const existing = await tx.entityDef.findFirst({ where: { name: 'Customer' } });
    if (existing) return;

    const entity = await tx.entityDef.create({
      data: {
        name: 'Customer',
        label: '客户',
        labelSingular: '客户',
        labelPlural: '客户',
        description: '客户信息',
        icon: 'user',
        color: '#52c41a',
        isSystem: true,
        isActive: true,
      },
    });

    const fields = [
      { name: 'customerName', label: '客户名称', type: 'varchar', isRequired: true, isSearchable: true, isUnique: true, maxLength: 100, order: 0, options: { isSystem: true } },
      { name: 'email', label: '邮箱', type: 'email', isRequired: false, isSearchable: true, order: 1, options: { isSystem: true } },
      { name: 'phone', label: '电话', type: 'phone', isRequired: false, isSearchable: true, order: 2, options: { isSystem: true } },
      { name: 'company', label: '公司', type: 'varchar', isRequired: false, isSearchable: true, maxLength: 200, order: 3, options: { isSystem: true } },
      { name: 'address', label: '地址', type: 'text', isRequired: false, order: 4, options: { isSystem: true } },
      { name: 'customerType', label: '客户类型', type: 'enum', isRequired: false, isSearchable: true, order: 5, options: { isSystem: true, enumOptions: [
        { value: 'individual', label: '个人' },
        { value: 'enterprise', label: '企业' },
        { value: 'vip', label: 'VIP' },
      ] }, defaultValue: 'individual' },
      { name: 'customerNumber', label: '客户编号', type: 'autoNumber', isUnique: true, isSearchable: true, order: 6, options: { isSystem: true, autoNumberPrefix: 'CUS', autoNumberPadding: 6 } },
      { name: 'notes', label: '备注', type: 'text', isRequired: false, order: 7, options: { isSystem: true } },
    ];

    for (const f of fields) {
      const { options, defaultValue, ...rest } = f as any;
      await tx.fieldDef.create({
        data: {
          ...rest,
          entityId: entity.id,
          defaultValue: defaultValue !== undefined ? toJsonString(defaultValue) : null,
          options: options !== undefined ? toJsonString(options) : null,
        },
      });
    }

    // 默认列表布局
    await tx.layoutDef.create({
      data: {
        entityId: entity.id,
        type: 'list',
        name: '默认列表',
        panels: toJsonString({
          columns: [
            { field: 'customerNumber', label: '客户编号', width: 120, isLink: true },
            { field: 'customerName', label: '客户名称', isLink: true },
            { field: 'company', label: '公司' },
            { field: 'phone', label: '电话', width: 120 },
            { field: 'email', label: '邮箱', width: 200 },
            { field: 'customerType', label: '类型', width: 100 },
          ],
        }),
        isDefault: true,
      },
    });

    // 默认详情布局
    await tx.layoutDef.create({
      data: {
        entityId: entity.id,
        type: 'detail',
        name: '默认详情',
        panels: toJsonString([
          {
            label: '基本信息',
            columns: 2,
            rows: [
              { cells: [{ field: 'customerName', colspan: 2 }] },
              { cells: [{ field: 'customerNumber' }, { field: 'customerType' }] },
              { cells: [{ field: 'phone' }, { field: 'email' }] },
              { cells: [{ field: 'company', colspan: 2 }] },
              { cells: [{ field: 'address', colspan: 2 }] },
              { cells: [{ field: 'notes', colspan: 2 }] },
            ],
          },
        ]),
        isDefault: true,
      },
    });

    // 默认编辑布局
    await tx.layoutDef.create({
      data: {
        entityId: entity.id,
        type: 'edit',
        name: '默认编辑',
        panels: toJsonString([
          {
            label: '基本信息',
            columns: 2,
            rows: [
              { cells: [{ field: 'customerName', colspan: 2 }] },
              { cells: [{ field: 'customerType' }, { field: 'company' }] },
              { cells: [{ field: 'phone' }, { field: 'email' }] },
              { cells: [{ field: 'address', colspan: 2 }] },
              { cells: [{ field: 'notes', colspan: 2 }] },
            ],
          },
        ]),
        isDefault: true,
      },
    });
  }
/**
   * 增量同步 admin 权限：每次启动时检查 admin 角色是否拥有所有内置实体的权限，
   * 缺失的自动补充。解决新增模块后老库 admin 缺权限导致导航菜单不显示的问题。
   */
  private async syncAdminPermissions(): Promise<void> {
    try {
      const adminRole = await this.prisma.role.findFirst({ where: { name: 'admin' } });
      if (!adminRole) return;

      // 查询 admin 已有的权限实体
      const existing = await this.prisma.rolePermission.findMany({
        where: { roleId: adminRole.id },
        select: { entity: true, action: true },
      });
      const existingSet = new Set(existing.map((p) => `${p.entity}\u0000${p.action}`));

      // 找出缺失的权限
      const missing: Array<{ entity: string; action: string }> = [];
      for (const entity of ADMIN_PERMISSION_ENTITIES) {
        for (const action of ADMIN_PERMISSION_ACTIONS) {
          if (!existingSet.has(`${entity}\u0000${action}`)) {
            missing.push({ entity, action });
          }
        }
      }

      if (missing.length === 0) return;

      this.logger.log(`🔧 增量同步 admin 权限: 补充 ${missing.length} 条缺失权限 (${[...new Set(missing.map((m) => m.entity))].join(', ')})`);

      for (const { entity, action } of missing) {
        await this.prisma.rolePermission.upsert({
          where: {
            roleId_entity_action: { roleId: adminRole.id, entity, action },
          },
          create: { roleId: adminRole.id, entity, action, scope: 'all' },
          update: { scope: 'all' },
        });
      }
      this.logger.log('✅ admin 权限增量同步完成');
    } catch (err) {
      this.logger.error(`admin 权限增量同步失败: ${err}`);
    }
  }

  async runBiV2Seed(): Promise<void> {
    const flag = await this.prisma.setting.findFirst({
      where: { key: 'seed.bi.v2.completed' },
    });
    if (flag?.value === '1') {
      return;
    }

    this.logger.log('🌱 开始初始化 BI V2 种子数据（店铺/字段映射/数据集/数据记录）...');

    try {
      await this.prisma.$transaction(async (tx) => {
        await this.seedBiV2Data(tx);
        await tx.setting.upsert({
          where: { tenantId_key: { tenantId: currentTenantId(), key: 'seed.bi.v2.completed' } },
          create: { key: 'seed.bi.v2.completed', value: '1', type: 'string' },
          update: { value: '1' },
        });
      });
      this.logger.log('✅ BI V2 种子数据初始化完成');
    } catch (err) {
      this.logger.error(`BI V2 种子数据初始化失败: ${err}`);
    }
  }

  private async seedBiV2Data(tx: any) {
    // 1. 创建店铺
    const shops = [
      { name: '天猫旗舰店', shopKey: 'tmall_flagship', platform: 'tmall' },
      { name: '京东自营店', shopKey: 'jd_self', platform: 'jd' },
    ];

    const createdShops: Array<{ id: string; name: string; shopKey: string }> = [];
    for (const shop of shops) {
      const existing = await tx.biShop.findFirst({ where: { shopKey: shop.shopKey } });
      if (existing) {
        createdShops.push({ id: existing.id, name: existing.name, shopKey: existing.shopKey });
        continue;
      }
      const created = await tx.biShop.create({
        data: {
          name: shop.name,
          shopKey: shop.shopKey,
          platform: shop.platform,
          status: 'active',
        },
      });
      createdShops.push({ id: created.id, name: created.name, shopKey: created.shopKey });
    }

    // 2. 创建字段映射（每个店铺 × 2 个看板类型）
    const dashboardTypes = ['operation', 'service'];
    const fieldMappings = [
      { sourceField: '日期', targetField: 'date', fieldType: 'date', formatHint: 'YYYY-MM-DD', isRequired: true },
      { sourceField: '展现量', targetField: 'impressions', fieldType: 'number' },
      { sourceField: '点击量', targetField: 'clicks', fieldType: 'number' },
      { sourceField: '成交金额', targetField: 'gmv', fieldType: 'number' },
      { sourceField: '成交订单数', targetField: 'orders', fieldType: 'number' },
      { sourceField: '转化数', targetField: 'conversions', fieldType: 'number' },
    ];

    for (const shop of createdShops) {
      for (const dt of dashboardTypes) {
        for (let i = 0; i < fieldMappings.length; i++) {
          const fm = fieldMappings[i];
          await tx.biFieldMapping.upsert({
            where: {
              shopId_dashboardType_sourceField: {
                shopId: shop.id,
                dashboardType: dt,
                sourceField: fm.sourceField,
              },
            },
            create: {
              shopId: shop.id,
              dashboardType: dt,
              sourceField: fm.sourceField,
              targetField: fm.targetField,
              fieldType: fm.fieldType,
              formatHint: fm.formatHint ?? null,
              isRequired: fm.isRequired ?? false,
              sortOrder: i,
            },
            update: {},
          });
        }
      }
    }

    // 3. 创建天猫旗舰店的运营和客服示例数据
    const tmallShop = createdShops.find((s) => s.shopKey === 'tmall_flagship');
    if (!tmallShop) return;

    const subjects = [
      { subjectKey: 'product_001', subjectName: '主推商品' },
      { subjectKey: 'product_002', subjectName: '新品商品' },
      { subjectKey: 'product_003', subjectName: '常销商品' },
    ];

    for (const dt of dashboardTypes) {
      const existingDataset = await tx.biDataset.findFirst({
        where: { shopId: tmallShop.id, dashboardType: dt, name: `${dt}_demo_dataset` },
      });
      if (existingDataset) continue;

      const dataset = await tx.biDataset.create({
        data: {
          shopId: tmallShop.id,
          dashboardType: dt,
          name: `${dt}_demo_dataset`,
          sourceType: 'excel',
          sourceName: `${dt}_demo.xlsx`,
          rowCount: subjects.length * 7,
          status: 'completed',
        },
      });

      // 生成最近 7 天的数据
      const now = new Date();
      for (let dayOffset = 6; dayOffset >= 0; dayOffset--) {
        const date = new Date(now);
        date.setDate(date.getDate() - dayOffset);
        date.setHours(0, 0, 0, 0);

        for (const subject of subjects) {
          // 生成有波动但合理的随机数据
          const baseImpressions = 7500 + Math.random() * 30000;
          const baseClicks = baseImpressions * (0.02 + Math.random() * 0.03);
          const baseOrders = Math.floor(baseClicks * (0.03 + Math.random() * 0.04));
          const baseConversions = Math.floor(baseOrders * 0.8);
          const baseGmv = baseOrders * (80 + Math.random() * 240);

          await tx.biDataRecord.create({
            data: {
              shopId: tmallShop.id,
              datasetId: dataset.id,
              recordDate: date,
              subjectKey: subject.subjectKey,
              subjectName: subject.subjectName,
              groupKey: dt,
              data: JSON.stringify({
                impressions: Math.round(baseImpressions),
                clicks: Math.round(baseClicks),
                gmv: Math.round(baseGmv * 100) / 100,
                orders: baseOrders,
                conversions: baseConversions,
              }),
            },
          });
        }
      }
    }
  }

  /**
   * 确保 WorkHoursSetting 基准行存在（SLA 工作时间计算的基础）。
   * Prisma 模型里的 @default("default") 只在 create 时作为字段默认值生效，
   * 数据库层不会自动插入 id='default' 的那一行，所以必须手动 upsert。
   * 老库升级场景也会在此处被一次性修复。
   */
  private async ensureWorkHoursSetting(): Promise<void> {
    try {
      const defaultRow = {
        id: tenantSingletonId(),
        workdays: '[1,2,3,4,5]',
        dailyStartTime: '09:00',
        dailyEndTime: '18:00',
        breakMinutes: 0,
        holidays: '[]',
        extraWorkdays: '[]',
        timezone: 'Asia/Shanghai',
      };
      const existed = await this.prisma.workHoursSetting.findUnique({ where: { id: tenantSingletonId() } });
      if (!existed) {
        await this.prisma.workHoursSetting.create({ data: defaultRow as any });
        this.logger.log('🔧 已初始化 SLA 工作时间默认配置 (WorkHoursSetting id=default)');
      }
    } catch (err) {
      // 缺表等错误不影响主流程启动，记录日志供用户排查
      this.logger.warn(`初始化 SLA 工作时间配置失败（通常是数据库尚未执行 schema sync，后续会自动恢复）: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /**
   * 确保导航菜单项不丢失：若用户保存过导航配置，可能把后续新增的"效能分析/系统设置"等
   * 菜单项漏掉，导致 admin 明明有权限但找不到入口，误以为"功能没了"。
   * 这里每次启动都做一次并集：把 DEFAULT 导航项中存在但用户配置里缺的 key 自动补齐到末尾。
   */
  private async ensureNavigationDefaults(): Promise<void> {
    try {
      const NAV_KEY = 'navigation.layout';
      const saved = await this.prisma.setting.findFirst({ where: { key: NAV_KEY } });
      if (!saved) return; // 没自定义就用前端默认，无需补齐

      let parsed: any = null;
      try {
        parsed = typeof saved.value === 'string' ? JSON.parse(saved.value) : saved.value;
      } catch {
        return;
      }
      if (!parsed || !Array.isArray(parsed.items)) return;

      const removedKeys = new Set([
        '/dashboard',
        '/dashboards',
        '/bi',
        '/bi/overview',
        '/bi/ad',
        '/hrms-prediction',
        '/hrms-data-sources',
        '/hrms-attendance',
        '/hrms-schedule',
        'group-operations',
        '/operations/overview',
        '/operations/quality',
        '/operations/projects',
        '/operations/performance',
        '/operations/risk',
      ]);
      const cleanedItems = parsed.items.filter((item: any) => !removedKeys.has(item.key));
      const removedCount = parsed.items.length - cleanedItems.length;

      // 当前内置标准菜单项 key（与 navigation/config.ts 保持一致；只列关键不重复项）
      const requiredItems = [
        { key: '/operations', label: '运营总览', sortOrder: 0 },
        { key: '/operations/manage', label: '运营管理', sortOrder: 10 },
        { key: 'group-entities', label: '实体', sortOrder: 100 },
        { key: '/entities', label: '实体管理', sortOrder: 0 },
        { key: 'group-collab', label: '工作协作', sortOrder: 150 },
        { key: 'group-bi', label: '数据看板', sortOrder: 200 },
        { key: '/bi/commerce', label: 'BI 中心', sortOrder: 0 },
        { key: '/bi/analysis', label: '自助分析', sortOrder: 100 },
        { key: '/bi/config', label: '数据配置', sortOrder: 900 },
        { key: 'group-analysis', label: '效能分析', sortOrder: 220 },
        { key: '/analysis', label: '客服效能看板', sortOrder: 0 },
        { key: 'group-hrms', label: 'HRMS', sortOrder: 250 },
        { key: '/hrms/prediction', label: '人力测算', sortOrder: 0 },
        { key: '/hrms/attendance', label: '考勤排班', sortOrder: 5 },
        { key: '/hrms/audits', label: '员工操作日志', sortOrder: 8 },
        { key: '/hrms/data-sources', label: '数据接入', sortOrder: 10 },
        { key: '/cost-comparison', label: '成本测算中心', sortOrder: 12 },
        { key: '/cost-comparison/trend', label: '月份成本对比', sortOrder: 13 },
        { key: 'group-admin', label: '管理', sortOrder: 300 },
        { key: '/workflows', label: '工作流', sortOrder: 0 },
        { key: '/users', label: '用户管理', sortOrder: 10 },
        { key: '/roles', label: '角色权限', sortOrder: 20 },
        { key: '/teams', label: '团队', sortOrder: 30 },
        { key: '/api-users', label: 'API 用户', sortOrder: 40 },
        { key: '/settings', label: '系统设置', sortOrder: 900 },
      ];

      const existingKeys = new Set(cleanedItems.map((it: any) => it.key));
      let patchList: any[] = [];
      // 用一个占位性的 label/sortOrder；前端 navigation config 会 merge 默认 item 的其他字段
      for (const requiredItem of requiredItems) {
        const k = requiredItem.key;
        if (existingKeys.has(k)) continue;
        patchList.push({
          key: k,
          label: requiredItem.label,
          visible: true,
          sortOrder: requiredItem.sortOrder,
        });
      }

      const operationsItem = cleanedItems.find((item: any) => item.key === '/operations');
      let renamedOperations = false;
      if (operationsItem && operationsItem.label === '客服运营工作台') {
        operationsItem.label = '运营总览';
        renamedOperations = true;
      }

      const costComparisonItem = cleanedItems.find((item: any) => item.key === '/cost-comparison');
      let renamedCostComparison = false;
      if (costComparisonItem && ['成本对比', '月份成本对比'].includes(costComparisonItem.label)) {
        costComparisonItem.label = '成本测算中心';
        costComparisonItem.sortOrder = 12;
        renamedCostComparison = true;
      }

      if (patchList.length === 0 && removedCount === 0 && !renamedOperations && !renamedCostComparison) return;

      this.logger.log(`🔧 更新导航菜单项: 补充 ${patchList.length} 个，移除旧入口 ${removedCount} 个`);
      const mergedItems = [...cleanedItems, ...patchList];
      const newValue = JSON.stringify({ ...parsed, items: mergedItems });
      await this.prisma.setting.updateMany({
        where: { key: NAV_KEY },
        data: { value: newValue, type: saved.type || 'json' },
      });
      this.logger.log('✅ 导航菜单项补齐完成');
    } catch (err) {
      this.logger.warn(`导航菜单项补齐失败（不影响主流程）: ${err instanceof Error ? err.message : String(err)}`);
    }

    // ── 培训学院：初始化 12 个内置成就徽章 ──
    try {
      const badgeSeeds = [
        { key: 'lesson1',     name: '初窥门径',  description: '完成第 1 个课时',     color: '#1677ff', icon: 'MedalOutlined',    sortOrder: 0  },
        { key: 'lesson10',    name: '学而不倦',  description: '累计完成 10 个课时',  color: '#13c2c2', icon: 'BookOutlined',     sortOrder: 10 },
        { key: 'course1',     name: '毕业首证',  description: '完整学完 1 门课程',   color: '#722ed1', icon: 'TrophyOutlined',    sortOrder: 20 },
        { key: 'practice50',  name: '百炼成钢',  description: '累计练习答题 50 道',  color: '#fa8c16', icon: 'EditOutlined',      sortOrder: 30 },
        { key: 'perfect',     name: '完美答卷',  description: '练习中拿过一次全对',  color: '#f5222d', icon: 'CheckCircleOutlined', sortOrder: 40 },
        { key: 'exam',        name: '持证上岗',  description: '首次通过一场认证考试', color: '#52c41a', icon: 'AuditOutlined',    sortOrder: 50 },
        { key: 'exam90',      name: '状元及第',  description: '考试取得 90 分以上',  color: '#faad14', icon: 'StarFilled',        sortOrder: 60 },
        { key: 'train3',      name: '实战精英',  description: '实战训练获得 3 星评价', color: '#1677ff', icon: 'CustomerServiceOutlined', sortOrder: 70 },
        { key: 'trainall',    name: '全能战士',  description: '全部实战训练达到 2 星', color: '#722ed1', icon: 'ThunderboltOutlined', sortOrder: 80 },
        { key: 'xp500',       name: '经验丰富',  description: '累计经验值达到 500',   color: '#fa8c16', icon: 'RiseOutlined',      sortOrder: 90 },
        { key: 'post',        name: '乐于分享',  description: '在社区发布第一个帖子', color: '#13c2c2', icon: 'MessageOutlined',  sortOrder: 100 },
        { key: 'popular',     name: '人气之星',  description: '帖子获得 10 个以上点赞', color: '#eb2f96', icon: 'LikeOutlined',   sortOrder: 110 },
      ];
      let upserted = 0;
      for (const b of badgeSeeds) {
        await this.prisma.trainingBadge.upsert({
          where: { tenantId_key: { tenantId: currentTenantId(), key: b.key } },
          create: { ...b, status: 'published' },
          update: b,
        });
        upserted++;
      }
      if (upserted > 0) this.logger.log(`🎖️ 培训徽章初始化完成: ${upserted} 个内置徽章已就绪`);
    } catch (err) {
      this.logger.warn(`培训徽章初始化失败（不影响主流程）: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
