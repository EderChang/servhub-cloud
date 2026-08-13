import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { toJsonString } from '../../common/utils';
import * as argon2 from 'argon2';

// admin 角色拥有的全部权限实体（新增模块时在此补充，增量同步逻辑会自动补权）
const ADMIN_PERMISSION_ENTITIES = [
  'Ticket', 'Customer', 'User', 'Role', 'Team', 'Entity', 'Workflow',
  'ApiUser', 'Activity', 'Attachment', 'Notification', 'Comment', 'Setting',
  'Dashboard',
  'BiDashboard', 'BiDashboardLayout', 'BiConfig',
  'Analysis',
  'HrmsPrediction', 'HrmsAttendance', 'HrmsAudit', 'HrmsDataSource', 'HrmsSchedule',
  'CostComparison',
  'Approval', 'KnowledgeBase',
];
const ADMIN_PERMISSION_ACTIONS = ['create', 'read', 'update', 'delete', 'export', 'assign', 'share'];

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
    // 无论是否首次启动，都增量同步 admin 权限，确保新增模块不会被遗漏
    await this.syncAdminPermissions();
  }

  async run(): Promise<void> {
    const flag = await this.prisma.setting.findUnique({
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
          where: { key: 'seed.completed' },
          create: { key: 'seed.completed', value: '1', type: 'string' },
          update: { value: '1' },
        });
      });
      this.logger.log('✅ 种子数据初始化完成');
      this.logger.log('   默认管理员: admin / admin@123456');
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
      await tx.role.upsert({
        where: { name: r.name },
        create: r,
        update: { label: r.label, description: r.description },
      });
    }

    // 管理员拥有所有系统实体的全部权限
    const adminRole = await tx.role.findUnique({ where: { name: 'admin' } });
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
    const managerRole = await tx.role.findUnique({ where: { name: 'manager' } });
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
    const agentRole = await tx.role.findUnique({ where: { name: 'agent' } });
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

    const existing = await tx.user.findUnique({ where: { username } });
    if (existing) return;

    const passwordHash = await argon2.hash(password);
    const adminRole = await tx.role.findUnique({ where: { name: 'admin' } });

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
      await tx.team.upsert({
        where: { name: t.name },
        create: t,
        update: { description: t.description },
      });
    }
  }
private async seedTicketEntity(tx: any) {
    const existing = await tx.entityDef.findUnique({ where: { name: 'Ticket' } });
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
    const existing = await tx.entityDef.findUnique({ where: { name: 'Customer' } });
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
      const adminRole = await this.prisma.role.findUnique({ where: { name: 'admin' } });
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
    const flag = await this.prisma.setting.findUnique({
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
          where: { key: 'seed.bi.v2.completed' },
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
      const existing = await tx.biShop.findUnique({ where: { shopKey: shop.shopKey } });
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
}
