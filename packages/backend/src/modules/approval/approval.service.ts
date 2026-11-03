import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { currentTenantId } from '../../common/tenant';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { fromJsonString, toJsonString } from '../../common/utils';
import { ApprovalEffectsService } from './approval-effects.service';

export interface ApprovalLevel {
  level: number;
  name?: string;
  approverType: 'user' | 'team';
  approverIds: string[];
}

export interface ApprovalFlow {
  id: string;
  name: string;
  description?: string;
  levels: ApprovalLevel[];
  createdAt: string;
  updatedAt: string;
}

export interface ApprovalStep {
  level: number;
  action: 'submit' | 'approve' | 'reject' | 'rollback' | 'cancel';
  userId: string;
  userName: string;
  comment?: string;
  at: string;
}

export interface ApprovalInstanceData {
  flowId: string;
  flowName: string;
  title: string;
  content?: string;
  entityId?: string;
  entityName?: string;
  currentLevel: number;
  totalLevels: number;
  status: 'pending' | 'approved' | 'rejected' | 'rolled_back' | 'cancelled';
  levels: ApprovalLevel[];
  steps: ApprovalStep[];
  submittedById: string;
  submittedByName: string;
  submittedAt: string;
  /** 业务来源，审批结束后回写业务实体 */
  bizType?: string;
  bizId?: string;
}

export interface ApprovalInstance extends ApprovalInstanceData {
  id: string;
  createdAt: Date;
  updatedAt: Date;
}

function displayName(user: AuthenticatedUser): string {
  const name = `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim();
  return name || user.username;
}

@Injectable()
export class ApprovalService {
  private readonly logger = new Logger(ApprovalService.name);
  private migrated = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly effects: ApprovalEffectsService,
  ) {}

  /**
   * 一次性数据迁移：将旧的 Setting/Record 表中的审批数据
   * 迁移到新的 ApprovalFlow/ApprovalInstance 独立表。
   */
  private async migrateFromLegacy(): Promise<void> {
    if (this.migrated) return;
    this.migrated = true;

    // 1. 迁移流程定义 (从 Setting 表)
    const flowSetting = await this.prisma.setting.findFirst({
      where: { key: 'approval.flow' },
    });
    if (flowSetting) {
      const oldFlows = fromJsonString<ApprovalFlow[]>(flowSetting.value, []);
      for (const flow of oldFlows) {
        const exists = await this.prisma.approvalFlow.findFirst({
          where: { code: flow.id },
        });
        if (!exists) {
          await this.prisma.approvalFlow.create({
            data: {
              name: flow.name,
              code: flow.id,
              description: flow.description || null,
              config: toJsonString(flow.levels),
              isActive: true,
              createdAt: flow.createdAt ? new Date(flow.createdAt) : new Date(),
              updatedAt: flow.updatedAt ? new Date(flow.updatedAt) : new Date(),
            },
          });
        }
      }
      await this.prisma.setting.deleteMany({
        where: { key: 'approval.flow' },
      }).catch(() => {});
      this.logger.log(`审批流程迁移完成: ${oldFlows.length} 条`);
    }

    // 2. 迁移审批实例 (从 Record 表, entity='Approval')
    const oldEntity = await this.prisma.entityDef.findFirst({
      where: { name: 'Approval' },
    });
    if (oldEntity) {
      const oldRecords = await this.prisma.record.findMany({
        where: { entityId: oldEntity.id, deletedAt: null },
      });
      for (const record of oldRecords) {
        const data = fromJsonString<ApprovalInstanceData>(
          record.data,
          {} as ApprovalInstanceData,
        );
        const levels = data.levels || [];
        const steps = data.steps || [];
        const exists = await this.prisma.approvalInstance.findUnique({
          where: { id: record.id },
        });
        if (!exists) {
          await this.prisma.approvalInstance.create({
            data: {
              id: record.id,
              flowId: data.flowId || '',
              title: data.title || record.name,
              status: data.status || 'pending',
              currentLevel: data.currentLevel || 1,
              totalLevels: levels.length || 1,
              levels: toJsonString(levels),
              applicantId: data.submittedById || record.createdById || '',
              applicantName: data.submittedByName || null,
              submittedAt: data.submittedAt ? new Date(data.submittedAt) : record.createdAt,
              currentComment: toJsonString(steps),
              createdAt: record.createdAt,
              updatedAt: record.updatedAt,
            },
          });
        }
      }
      // 软删除旧 Record
      await this.prisma.record.updateMany({
        where: { entityId: oldEntity.id },
        data: { deletedAt: new Date() },
      });
      // 删除旧实体
      await this.prisma.entityDef.delete({
        where: { id: oldEntity.id },
      }).catch(() => {});
      this.logger.log(`审批实例迁移完成: ${oldRecords.length} 条`);
    }
  }

  // ---------- 流程定义 (独立 ApprovalFlow 表) ----------

  private flowTransform(row: any): ApprovalFlow {
    return {
      id: row.code,
      name: row.name,
      description: row.description || undefined,
      levels: fromJsonString<ApprovalLevel[]>(row.config, []),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async getFlows(): Promise<ApprovalFlow[]> {
    await this.migrateFromLegacy();
    const rows = await this.prisma.approvalFlow.findMany({
      where: { deletedAt: null, isActive: true },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((r) => this.flowTransform(r));
  }

  async createFlow(
    data: Partial<ApprovalFlow> & { name: string; levels: ApprovalLevel[] },
  ): Promise<ApprovalFlow> {
    await this.migrateFromLegacy();
    const levels = data.levels ?? [];
    if (!levels.length) {
      throw new BadRequestException('审批流程至少需要 1 个级别');
    }
    if (levels.length > 5) {
      throw new BadRequestException('审批流程最多 5 个级别');
    }
    for (const lv of levels) {
      if (lv.level < 1 || lv.level > 5) {
        throw new BadRequestException('审批级别必须在 1-5 之间');
      }
      if (lv.approverType !== 'user' && lv.approverType !== 'team') {
        throw new BadRequestException('审批人类型必须为 user 或 team');
      }
      if (!lv.approverIds || lv.approverIds.length === 0) {
        throw new BadRequestException('每个级别必须配置至少 1 个审批人');
      }
    }
    const sortedLevels = levels
      .map((lv, idx) => ({ ...lv, level: idx + 1 }))
      .sort((a, b) => a.level - b.level);
    const code = data.id || `flow_${Date.now()}`;

    await this.prisma.approvalFlow.upsert({
      where: { tenantId_code: { tenantId: currentTenantId(), code } },
      create: {
        name: data.name,
        code,
        description: data.description || null,
        config: toJsonString(sortedLevels),
        isActive: true,
      },
      update: {
        name: data.name,
        description: data.description || null,
        config: toJsonString(sortedLevels),
        isActive: true,
      },
    });

    const flow = await this.prisma.approvalFlow.findFirst({ where: { code } });
    return this.flowTransform(flow!);
  }

  async deleteFlow(id: string): Promise<{ success: true }> {
    await this.migrateFromLegacy();
    const flow = await this.prisma.approvalFlow.findFirst({
      where: { code: id },
    });
    if (!flow || flow.deletedAt) {
      throw new NotFoundException(`审批流程 '${id}' 不存在`);
    }
    await this.prisma.approvalFlow.updateMany({
      where: { code: id },
      data: { deletedAt: new Date(), isActive: false },
    });
    return { success: true };
  }

  // ---------- 审批实例 (独立 ApprovalInstance 表) ----------

  private instanceTransform(row: any): ApprovalInstance {
    const levels = fromJsonString<ApprovalLevel[]>(row.levels, []);
    const steps = fromJsonString<ApprovalStep[]>(row.currentComment || '[]', []);
    const data: ApprovalInstanceData = {
      flowId: row.flowId,
      flowName: '',
      title: row.title,
      content: row.content || undefined,
      currentLevel: row.currentLevel,
      totalLevels: row.totalLevels,
      status: row.status as ApprovalInstanceData['status'],
      levels,
      steps,
      submittedById: row.applicantId,
      submittedByName: row.applicantName || undefined,
      submittedAt: row.submittedAt.toISOString(),
      bizType: row.bizType || undefined,
      bizId: row.bizId || undefined,
    };
    return {
      id: row.id,
      ...data,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  private async getInstanceRow(id: string) {
    const row = await this.prisma.approvalInstance.findFirst({
      where: { id, deletedAt: null },
    });
    if (!row) {
      throw new NotFoundException('审批实例不存在');
    }
    return row;
  }

  private async isApprover(
    user: AuthenticatedUser,
    level: ApprovalLevel,
  ): Promise<boolean> {
    if (!level?.approverIds?.length) return false;
    if (level.approverType === 'user') {
      return level.approverIds.includes(user.id);
    }
    const memberships = await this.prisma.teamMember.findMany({
      where: { userId: user.id, teamId: { in: level.approverIds } },
      select: { teamId: true },
    });
    return memberships.length > 0;
  }

  async submitApproval(
    dto: {
      flowId: string;
      title: string;
      content?: string;
      entityId?: string;
      entityName?: string;
      bizType?: string;
      bizId?: string;
    },
    user: AuthenticatedUser,
  ): Promise<ApprovalInstance> {
    await this.migrateFromLegacy();
    if (!dto?.flowId) throw new BadRequestException('flowId 不能为空');
    if (!dto?.title?.trim()) throw new BadRequestException('审批标题不能为空');
    const flow = await this.prisma.approvalFlow.findFirst({
      where: { code: dto.flowId },
    });
    if (!flow) throw new NotFoundException(`审批流程 '${dto.flowId}' 不存在`);
    const levels = fromJsonString<ApprovalLevel[]>(flow.config, []);
    if (!levels.length) {
      throw new BadRequestException('审批流程未配置级别');
    }
    const now = new Date();
    const nowStr = now.toISOString();
    const firstLevel = levels[0];
    const steps: ApprovalStep[] = [
      {
        level: firstLevel.level,
        action: 'submit',
        userId: user.id,
        userName: displayName(user),
        at: nowStr,
      },
    ];
    const row = await this.prisma.approvalInstance.create({
      data: {
        flowId: flow.code,
        title: dto.title.trim(),
        content: dto.content?.trim() || null,
        status: 'pending',
        currentLevel: firstLevel.level,
        totalLevels: levels.length,
        levels: toJsonString(levels),
        applicantId: user.id,
        applicantName: displayName(user),
        bizType: dto.bizType || null,
        bizId: dto.bizId || null,
        submittedAt: now,
        currentComment: toJsonString(steps),
      },
    });
    return this.instanceTransform(row);
  }

  private async saveInstance(
    id: string,
    data: {
      status: string;
      currentLevel: number;
      steps: ApprovalStep[];
      finishedAt?: Date;
    },
  ): Promise<ApprovalInstance> {
    const row = await this.prisma.approvalInstance.update({
      where: { id },
      data: {
        status: data.status,
        currentLevel: data.currentLevel,
        currentComment: toJsonString(data.steps),
        finishedAt: data.finishedAt || null,
      },
    });
    return this.instanceTransform(row);
  }

  async approve(
    id: string,
    comment: string | undefined,
    user: AuthenticatedUser,
  ): Promise<ApprovalInstance> {
    await this.migrateFromLegacy();
    const row = await this.getInstanceRow(id);
    if (row.status !== 'pending') {
      throw new BadRequestException('该审批已结束');
    }
    const levels = fromJsonString<ApprovalLevel[]>(row.levels, []);
    const currentLevel = levels.find((l) => l.level === row.currentLevel);
    if (!currentLevel) {
      throw new BadRequestException('当前审批级别配置异常');
    }
    if (!(await this.isApprover(user, currentLevel))) {
      throw new ForbiddenException('您不是当前级别的审批人');
    }
    const steps = fromJsonString<ApprovalStep[]>(row.currentComment || '[]', []);
    steps.push({
      level: row.currentLevel,
      action: 'approve',
      userId: user.id,
      userName: displayName(user),
      comment,
      at: new Date().toISOString(),
    });
    const nextLevels = levels
      .filter((l) => l.level > row.currentLevel)
      .sort((a, b) => a.level - b.level);
    const isFinished = nextLevels.length === 0;
    const result = await this.saveInstance(id, {
      status: isFinished ? 'approved' : 'pending',
      currentLevel: isFinished ? row.currentLevel : nextLevels[0].level,
      steps,
      finishedAt: isFinished ? new Date() : undefined,
    });
    // 最后一关通过：把结果回写业务实体（如请假单 + 班表）
    if (isFinished) {
      await this.effects.sync(row.bizType, row.bizId, 'approved', {
        id: user.id,
        name: displayName(user),
      });
    }
    return result;
  }

  async reject(
    id: string,
    comment: string | undefined,
    user: AuthenticatedUser,
  ): Promise<ApprovalInstance> {
    await this.migrateFromLegacy();
    const row = await this.getInstanceRow(id);
    if (row.status !== 'pending') {
      throw new BadRequestException('该审批已结束');
    }
    const levels = fromJsonString<ApprovalLevel[]>(row.levels, []);
    const currentLevel = levels.find((l) => l.level === row.currentLevel);
    if (!currentLevel) {
      throw new BadRequestException('当前审批级别配置异常');
    }
    if (!(await this.isApprover(user, currentLevel))) {
      throw new ForbiddenException('您不是当前级别的审批人');
    }
    const steps = fromJsonString<ApprovalStep[]>(row.currentComment || '[]', []);
    steps.push({
      level: row.currentLevel,
      action: 'reject',
      userId: user.id,
      userName: displayName(user),
      comment,
      at: new Date().toISOString(),
    });
    const result = await this.saveInstance(id, {
      status: 'rejected',
      currentLevel: row.currentLevel,
      steps,
      finishedAt: new Date(),
    });
    await this.effects.sync(row.bizType, row.bizId, 'rejected', {
      id: user.id,
      name: displayName(user),
    });
    return result;
  }

  /**
   * 管理员代处理：人事管理里直接「通过 / 拒绝」时使用，跳过「当前审批人」校验，
   * 直接终结实例并回写业务实体，保证审批中心与业务侧状态一致。
   */
  async decideAsAdmin(
    id: string,
    status: 'approved' | 'rejected',
    comment: string | undefined,
    user: AuthenticatedUser,
  ): Promise<ApprovalInstance> {
    await this.migrateFromLegacy();
    const row = await this.getInstanceRow(id);
    if (row.status !== 'pending') {
      throw new BadRequestException('该审批已结束');
    }
    const steps = fromJsonString<ApprovalStep[]>(row.currentComment || '[]', []);
    steps.push({
      level: row.currentLevel,
      action: status === 'approved' ? 'approve' : 'reject',
      userId: user.id,
      userName: displayName(user),
      comment: comment || '人事管理直接处理',
      at: new Date().toISOString(),
    });
    const result = await this.saveInstance(id, {
      status,
      currentLevel: row.currentLevel,
      steps,
      finishedAt: new Date(),
    });
    await this.effects.sync(row.bizType, row.bizId, status, {
      id: user.id,
      name: displayName(user),
    });
    return result;
  }

  async rollback(
    id: string,
    comment: string | undefined,
    user: AuthenticatedUser,
  ): Promise<ApprovalInstance> {
    await this.migrateFromLegacy();
    const row = await this.getInstanceRow(id);
    if (row.status !== 'pending') {
      throw new BadRequestException('该审批已结束');
    }
    const levels = fromJsonString<ApprovalLevel[]>(row.levels, []);
    const currentLevel = levels.find((l) => l.level === row.currentLevel);
    if (!currentLevel) {
      throw new BadRequestException('当前审批级别配置异常');
    }
    if (!(await this.isApprover(user, currentLevel))) {
      throw new ForbiddenException('您不是当前级别的审批人');
    }
    const prevLevels = levels
      .filter((l) => l.level < row.currentLevel)
      .sort((a, b) => b.level - a.level);
    if (prevLevels.length === 0) {
      throw new BadRequestException('已是第一级，无法退回');
    }
    const steps = fromJsonString<ApprovalStep[]>(row.currentComment || '[]', []);
    steps.push({
      level: row.currentLevel,
      action: 'rollback',
      userId: user.id,
      userName: displayName(user),
      comment,
      at: new Date().toISOString(),
    });
    return this.saveInstance(id, {
      status: 'pending',
      currentLevel: prevLevels[0].level,
      steps,
    });
  }

  /** 申请人撤回：只有本人（或管理员）可以撤回仍在流转中的申请 */
  async cancel(id: string, user: AuthenticatedUser): Promise<ApprovalInstance> {
    await this.migrateFromLegacy();
    const row = await this.getInstanceRow(id);
    if (row.status !== 'pending') {
      throw new BadRequestException('该审批已结束');
    }
    const isApplicant = row.applicantId === user.id;
    const isAdmin =
      (user as any).roles?.includes?.('admin') || (user as any).role === 'admin';
    if (!isApplicant && !isAdmin) {
      throw new ForbiddenException('只有申请人可以撤回该申请');
    }
    const steps = fromJsonString<ApprovalStep[]>(row.currentComment || '[]', []);
    steps.push({
      level: row.currentLevel,
      action: 'cancel',
      userId: user.id,
      userName: displayName(user),
      comment: '申请人撤回',
      at: new Date().toISOString(),
    });
    return this.saveInstance(id, {
      status: 'cancelled',
      currentLevel: row.currentLevel,
      steps,
      finishedAt: new Date(),
    });
  }

  async getMyPending(user: AuthenticatedUser): Promise<ApprovalInstance[]> {
    await this.migrateFromLegacy();
    const rows = await this.prisma.approvalInstance.findMany({
      where: { deletedAt: null, status: 'pending' },
      orderBy: { createdAt: 'desc' },
    });
    const result: ApprovalInstance[] = [];
    const isAdmin = (user as any).roles?.includes?.('admin') || (user as any).role === 'admin';
    for (const row of rows) {
      const inst = this.instanceTransform(row);
      if (isAdmin) {
        result.push(inst);
        continue;
      }
      const levels = fromJsonString<ApprovalLevel[]>(row.levels, []);
      const currentLevel = levels.find((l) => l.level === row.currentLevel);
      if (!currentLevel) continue;
      if (await this.isApprover(user, currentLevel)) {
        result.push(inst);
      }
    }
    return result;
  }

  async getMySubmitted(user: AuthenticatedUser): Promise<ApprovalInstance[]> {
    await this.migrateFromLegacy();
    const rows = await this.prisma.approvalInstance.findMany({
      where: { deletedAt: null, applicantId: user.id },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((r) => this.instanceTransform(r));
  }
}
