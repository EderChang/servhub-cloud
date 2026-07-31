import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { fromJsonString, toJsonString } from '../../common/utils';

const FLOW_SETTING_KEY = 'approval.flow';
const APPROVAL_ENTITY_NAME = 'Approval';

export interface ApprovalLevel {
  level: number; // 1-5
  name?: string;
  approverType: 'user' | 'team';
  approverIds: string[]; // 用户 ID 或团队 ID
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
  action: 'submit' | 'approve' | 'reject' | 'rollback';
  userId: string;
  userName: string;
  comment?: string;
  at: string;
}

export interface ApprovalInstanceData {
  flowId: string;
  flowName: string;
  title: string;
  entityId?: string;
  entityName?: string;
  currentLevel: number;
  status: 'pending' | 'approved' | 'rejected';
  levels: ApprovalLevel[];
  steps: ApprovalStep[];
  submittedById: string;
  submittedByName: string;
  submittedAt: string;
}

export interface ApprovalInstance extends ApprovalInstanceData {
  id: string;
  createdAt: Date;
  updatedAt: Date;
}

// 本地 Record 行类型 (避免 Prisma stub 类型问题)
interface RecordRow {
  id: string;
  entityId: string;
  name: string;
  data: string;
  createdById: string | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

function displayName(user: AuthenticatedUser): string {
  const name = `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim();
  return name || user.username;
}

@Injectable()
export class ApprovalService {
  private readonly logger = new Logger(ApprovalService.name);

  constructor(private readonly prisma: PrismaService) {}

  // ---------- 流程定义 (存 Setting 表) ----------
  private async readFlows(): Promise<ApprovalFlow[]> {
    const setting = await this.prisma.setting.findUnique({
      where: { key: FLOW_SETTING_KEY },
    });
    if (!setting) return [];
    const flows = fromJsonString<ApprovalFlow[]>(setting.value, []);
    return Array.isArray(flows) ? flows : [];
  }

  private async writeFlows(flows: ApprovalFlow[]): Promise<void> {
    const value = toJsonString(flows);
    await this.prisma.setting.upsert({
      where: { key: FLOW_SETTING_KEY },
      create: { key: FLOW_SETTING_KEY, value, type: 'json' },
      update: { value, type: 'json' },
    });
  }

  async getFlows(): Promise<ApprovalFlow[]> {
    return this.readFlows();
  }

  async createFlow(
    data: Partial<ApprovalFlow> & { name: string; levels: ApprovalLevel[] },
  ): Promise<ApprovalFlow> {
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
    const flows = await this.readFlows();
    const now = new Date().toISOString();
    const sortedLevels = levels
      .map((lv, idx) => ({ ...lv, level: idx + 1 }))
      .sort((a, b) => a.level - b.level);
    const flow: ApprovalFlow = {
      id: data.id || `flow_${Date.now()}`,
      name: data.name,
      description: data.description,
      levels: sortedLevels,
      createdAt: now,
      updatedAt: now,
    };
    const idx = flows.findIndex((f) => f.id === flow.id);
    if (idx >= 0) {
      flow.createdAt = flows[idx].createdAt;
      flows[idx] = flow;
    } else {
      flows.push(flow);
    }
    await this.writeFlows(flows);
    return flow;
  }

  async deleteFlow(id: string): Promise<{ success: true }> {
    const flows = await this.readFlows();
    const idx = flows.findIndex((f) => f.id === id);
    if (idx < 0) throw new NotFoundException(`审批流程 '${id}' 不存在`);
    flows.splice(idx, 1);
    await this.writeFlows(flows);
    return { success: true };
  }

  // ---------- 审批实例 (存 Record 表, entity='Approval') ----------
  private async getApprovalEntityId(): Promise<string> {
    const entity = await this.prisma.entityDef.findUnique({
      where: { name: APPROVAL_ENTITY_NAME },
    });
    if (entity) return entity.id;
    const created = await this.prisma.entityDef.create({
      data: {
        name: APPROVAL_ENTITY_NAME,
        label: '审批',
        labelSingular: '审批',
        labelPlural: '审批',
        description: '分级审批实例',
      },
    });
    return created.id;
  }

  private buildInstance(record: RecordRow): ApprovalInstance {
    const data = fromJsonString<ApprovalInstanceData>(
      record.data,
      {} as ApprovalInstanceData,
    );
    return {
      id: record.id,
      ...data,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }

  private async getInstanceRow(id: string): Promise<RecordRow> {
    const record = (await this.prisma.record.findUnique({
      where: { id },
    })) as RecordRow | null;
    if (!record || record.deletedAt) {
      throw new NotFoundException('审批实例不存在');
    }
    return record;
  }

  async submitApproval(
    dto: { flowId: string; title: string; entityId?: string; entityName?: string },
    user: AuthenticatedUser,
  ): Promise<ApprovalInstance> {
    if (!dto?.flowId) throw new BadRequestException('flowId 不能为空');
    if (!dto?.title?.trim()) throw new BadRequestException('审批标题不能为空');
    const flows = await this.readFlows();
    const flow = flows.find((f) => f.id === dto.flowId);
    if (!flow) throw new NotFoundException(`审批流程 '${dto.flowId}' 不存在`);
    if (!flow.levels.length) {
      throw new BadRequestException('审批流程未配置级别');
    }
    const entityId = await this.getApprovalEntityId();
    const now = new Date().toISOString();
    const data: ApprovalInstanceData = {
      flowId: flow.id,
      flowName: flow.name,
      title: dto.title.trim(),
      entityId: dto.entityId,
      entityName: dto.entityName,
      currentLevel: flow.levels[0].level,
      status: 'pending',
      levels: flow.levels,
      steps: [
        {
          level: flow.levels[0].level,
          action: 'submit',
          userId: user.id,
          userName: displayName(user),
          at: now,
        },
      ],
      submittedById: user.id,
      submittedByName: displayName(user),
      submittedAt: now,
    };
    const record = (await this.prisma.record.create({
      data: {
        entityId,
        name: data.title,
        data: toJsonString(data),
        createdById: user.id,
      },
    })) as RecordRow;
    return this.buildInstance(record);
  }

  private async isApprover(
    user: AuthenticatedUser,
    level: ApprovalLevel,
  ): Promise<boolean> {
    if (!level?.approverIds?.length) return false;
    if (level.approverType === 'user') {
      return level.approverIds.includes(user.id);
    }
    // team: 校验用户是否属于配置的任意团队
    const memberships = await this.prisma.teamMember.findMany({
      where: { userId: user.id, teamId: { in: level.approverIds } },
      select: { teamId: true },
    });
    return memberships.length > 0;
  }

  private async saveInstance(
    record: RecordRow,
    data: ApprovalInstanceData,
  ): Promise<ApprovalInstance> {
    const updated = (await this.prisma.record.update({
      where: { id: record.id },
      data: { data: toJsonString(data) },
    })) as RecordRow;
    return this.buildInstance(updated);
  }

  async approve(
    id: string,
    comment: string | undefined,
    user: AuthenticatedUser,
  ): Promise<ApprovalInstance> {
    const record = await this.getInstanceRow(id);
    const data = fromJsonString<ApprovalInstanceData>(
      record.data,
      {} as ApprovalInstanceData,
    );
    if (data.status !== 'pending') {
      throw new BadRequestException('该审批已结束');
    }
    const currentLevel = data.levels.find((l) => l.level === data.currentLevel);
    if (!currentLevel) {
      throw new BadRequestException('当前审批级别配置异常');
    }
    if (!(await this.isApprover(user, currentLevel))) {
      throw new ForbiddenException('您不是当前级别的审批人');
    }
    data.steps.push({
      level: data.currentLevel,
      action: 'approve',
      userId: user.id,
      userName: displayName(user),
      comment,
      at: new Date().toISOString(),
    });
    const nextLevels = data.levels
      .filter((l) => l.level > data.currentLevel)
      .sort((a, b) => a.level - b.level);
    if (nextLevels.length === 0) {
      data.status = 'approved';
    } else {
      data.currentLevel = nextLevels[0].level;
    }
    return this.saveInstance(record, data);
  }

  async reject(
    id: string,
    comment: string | undefined,
    user: AuthenticatedUser,
  ): Promise<ApprovalInstance> {
    const record = await this.getInstanceRow(id);
    const data = fromJsonString<ApprovalInstanceData>(
      record.data,
      {} as ApprovalInstanceData,
    );
    if (data.status !== 'pending') {
      throw new BadRequestException('该审批已结束');
    }
    const currentLevel = data.levels.find((l) => l.level === data.currentLevel);
    if (!currentLevel) {
      throw new BadRequestException('当前审批级别配置异常');
    }
    if (!(await this.isApprover(user, currentLevel))) {
      throw new ForbiddenException('您不是当前级别的审批人');
    }
    data.steps.push({
      level: data.currentLevel,
      action: 'reject',
      userId: user.id,
      userName: displayName(user),
      comment,
      at: new Date().toISOString(),
    });
    data.status = 'rejected';
    return this.saveInstance(record, data);
  }

  async rollback(
    id: string,
    comment: string | undefined,
    user: AuthenticatedUser,
  ): Promise<ApprovalInstance> {
    const record = await this.getInstanceRow(id);
    const data = fromJsonString<ApprovalInstanceData>(
      record.data,
      {} as ApprovalInstanceData,
    );
    if (data.status !== 'pending') {
      throw new BadRequestException('该审批已结束');
    }
    const currentLevel = data.levels.find((l) => l.level === data.currentLevel);
    if (!currentLevel) {
      throw new BadRequestException('当前审批级别配置异常');
    }
    if (!(await this.isApprover(user, currentLevel))) {
      throw new ForbiddenException('您不是当前级别的审批人');
    }
    const prevLevels = data.levels
      .filter((l) => l.level < data.currentLevel)
      .sort((a, b) => b.level - a.level);
    if (prevLevels.length === 0) {
      throw new BadRequestException('已是第一级，无法退回');
    }
    data.steps.push({
      level: data.currentLevel,
      action: 'rollback',
      userId: user.id,
      userName: displayName(user),
      comment,
      at: new Date().toISOString(),
    });
    data.currentLevel = prevLevels[0].level;
    return this.saveInstance(record, data);
  }

  async getMyPending(user: AuthenticatedUser): Promise<ApprovalInstance[]> {
    const entityId = await this.getApprovalEntityId();
    const records = (await this.prisma.record.findMany({
      where: { entityId, deletedAt: null },
      orderBy: { createdAt: 'desc' },
    })) as RecordRow[];
    const result: ApprovalInstance[] = [];
    // admin 可查看全部待审批，普通用户仅看到自己是审批人的
    const isAdmin = (user as any).roles?.includes?.('admin') || (user as any).role === 'admin';
    for (const record of records) {
      const inst = this.buildInstance(record);
      if (inst.status !== 'pending') continue;
      if (isAdmin) {
        result.push(inst);
        continue;
      }
      const currentLevel = inst.levels.find((l) => l.level === inst.currentLevel);
      if (!currentLevel) continue;
      if (await this.isApprover(user, currentLevel)) {
        result.push(inst);
      }
    }
    return result;
  }

  async getMySubmitted(user: AuthenticatedUser): Promise<ApprovalInstance[]> {
    const entityId = await this.getApprovalEntityId();
    const records = (await this.prisma.record.findMany({
      where: { entityId, deletedAt: null, createdById: user.id },
      orderBy: { createdAt: 'desc' },
    })) as RecordRow[];
    return records.map((r) => this.buildInstance(r));
  }
}
