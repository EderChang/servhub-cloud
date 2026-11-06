import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { fromJsonString, toJsonString } from '../../common/utils';
import ExcelJS from 'exceljs';

export interface GuideStepInput {
  id?: string;
  title: string;
  content?: string;
  route?: string;
  target?: string;
  externalUrl?: string;
  advanceOn?: 'next' | 'click';
  placement?: string;
}

export interface GuideFlowInput {
  name: string;
  description?: string;
  category?: string;
  tags?: string[];
  icon?: string;
  targetAll?: boolean;
  targetRoles?: string[];
  targetTeams?: string[];
  steps?: GuideStepInput[];
}

/**
 * 流程编排：管理端下发「一条流程 = 多个步骤」，客服端按步骤执行。
 *
 * 与原来写死的剧本不同：
 * - 流程是数据，管理端可控（增删步骤、改文案、发布/下架）
 * - 步骤可以指定系统内页面与控件锚点，也可以完全是系统外动作（只需点"已完成"）
 * - 下发按 全员 / 角色 / 团队 三个维度匹配
 * - 执行过程写 GuideFlowRun，能看到谁走到第几步、卡在哪
 */
@Injectable()
export class GuideService {
  private readonly logger = new Logger(GuideService.name);

  constructor(private readonly prisma: PrismaService) {}

  // ────────────────────── 管理端 ──────────────────────

  async listFlows(params: { status?: string; search?: string } = {}) {
    const where: Record<string, unknown> = { deletedAt: null };
    if (params.status && params.status !== 'all') where.status = params.status;
    if (params.search?.trim()) where.name = { contains: params.search.trim() };

    const flows = await this.prisma.guideFlow.findMany({
      where,
      orderBy: [{ updatedAt: 'desc' }],
      include: { steps: { orderBy: { sortOrder: 'asc' } } },
    });

    const ids = flows.map((flow) => flow.id);
    const groups = ids.length
      ? await this.prisma.guideFlowRun.groupBy({
          by: ['flowId', 'status'],
          where: { flowId: { in: ids } },
          _count: { _all: true },
        })
      : [];

    const statOf = (flowId: string) => {
      const pick = (status: string) =>
        groups.find((g) => g.flowId === flowId && g.status === status)?._count._all ?? 0;
      const completed = pick('completed');
      const active = pick('active');
      const abandoned = pick('abandoned');
      const total = completed + active + abandoned;
      return {
        total,
        completed,
        active,
        abandoned,
        completionRate: total === 0 ? 0 : Math.round((completed / total) * 100),
      };
    };

    return flows.map((flow) => ({
      ...this.transformFlow(flow),
      steps: flow.steps.map((step) => this.transformStep(step)),
      stats: statOf(flow.id),
    }));
  }

  async getFlow(id: string) {
    const flow = await this.prisma.guideFlow.findFirst({
      where: { id, deletedAt: null },
      include: { steps: { orderBy: { sortOrder: 'asc' } } },
    });
    if (!flow) throw new NotFoundException('流程不存在');
    return {
      ...this.transformFlow(flow),
      steps: flow.steps.map((step) => this.transformStep(step)),
    };
  }

  async createFlow(data: GuideFlowInput, user: AuthenticatedUser) {
    this.validate(data);
    const flow = await this.prisma.guideFlow.create({
      data: {
        name: data.name.trim(),
        description: data.description ?? '',
        category: data.category ?? '',
        tags: toJsonString(data.tags ?? []),
        icon: data.icon ?? '',
        targetAll: data.targetAll ?? true,
        targetRoles: toJsonString(data.targetRoles ?? []),
        targetTeams: toJsonString(data.targetTeams ?? []),
        createdById: user?.id ?? null,
        updatedById: user?.id ?? null,
        steps: {
          create: (data.steps ?? []).map((step, index) => ({
            sortOrder: index,
            title: step.title.trim(),
            content: step.content ?? '',
            route: step.route ?? '',
            target: step.target ?? '',
            externalUrl: step.externalUrl ?? '',
            advanceOn: step.advanceOn ?? 'next',
            placement: step.placement ?? '',
          })),
        },
      },
      include: { steps: { orderBy: { sortOrder: 'asc' } } },
    });
    return this.getFlow(flow.id);
  }

  async updateFlow(id: string, data: GuideFlowInput, user: AuthenticatedUser) {
    const existing = await this.prisma.guideFlow.findFirst({ where: { id, deletedAt: null } });
    if (!existing) throw new NotFoundException('流程不存在');
    this.validate(data);

    await this.prisma.$transaction([
      this.prisma.guideFlow.update({
        where: { id },
        data: {
          name: data.name.trim(),
          description: data.description ?? '',
          category: data.category ?? '',
          tags: toJsonString(data.tags ?? []),
          icon: data.icon ?? '',
          targetAll: data.targetAll ?? true,
          targetRoles: toJsonString(data.targetRoles ?? []),
          targetTeams: toJsonString(data.targetTeams ?? []),
          updatedById: user?.id ?? null,
          version: { increment: 1 },
        },
      }),
      this.prisma.guideFlowStep.deleteMany({ where: { flowId: id } }),
      this.prisma.guideFlowStep.createMany({
        data: (data.steps ?? []).map((step, index) => ({
          flowId: id,
          sortOrder: index,
          title: step.title.trim(),
          content: step.content ?? '',
          route: step.route ?? '',
          target: step.target ?? '',
          externalUrl: step.externalUrl ?? '',
          advanceOn: step.advanceOn ?? 'next',
          placement: step.placement ?? '',
        })),
      }),
    ]);

    return this.getFlow(id);
  }

  async removeFlow(id: string) {
    const existing = await this.prisma.guideFlow.findFirst({ where: { id, deletedAt: null } });
    if (!existing) throw new NotFoundException('流程不存在');
    await this.prisma.guideFlow.update({
      where: { id },
      data: { deletedAt: new Date(), status: 'archived' },
    });
    return { success: true };
  }

  async publish(id: string, published: boolean) {
    const existing = await this.prisma.guideFlow.findFirst({
      where: { id, deletedAt: null },
      include: { _count: { select: { steps: true } } },
    });
    if (!existing) throw new NotFoundException('流程不存在');
    if (published && existing._count.steps === 0) {
      throw new BadRequestException('至少配一个步骤才能发布');
    }
    await this.prisma.guideFlow.update({
      where: { id },
      data: { status: published ? 'published' : 'draft' },
    });
    return { success: true, status: published ? 'published' : 'draft' };
  }

  /** 批量发布 / 下架：没配步骤的流程不发布，计入 skipped */
  async batchPublish(ids: string[], published: boolean) {
    const unique = [...new Set((ids ?? []).filter(Boolean))].slice(0, 200);
    if (!unique.length) throw new BadRequestException('请选择要操作的流程');
    const rows = await this.prisma.guideFlow.findMany({
      where: { id: { in: unique }, deletedAt: null },
      select: { id: true, _count: { select: { steps: true } } },
    });
    const ready = rows
      .filter((row) => !published || row._count.steps > 0)
      .map((row) => row.id);
    if (ready.length) {
      await this.prisma.guideFlow.updateMany({
        where: { id: { in: ready } },
        data: { status: published ? 'published' : 'draft' },
      });
    }
    return {
      total: unique.length,
      updated: ready.length,
      skipped: unique.length - ready.length,
      status: published ? 'published' : 'draft',
    };
  }

  /** 批量删除：与单条一致，只做软删 + 归档 */
  async batchRemove(ids: string[]) {
    const unique = [...new Set((ids ?? []).filter(Boolean))].slice(0, 200);
    if (!unique.length) throw new BadRequestException('请选择要删除的流程');
    const result = await this.prisma.guideFlow.updateMany({
      where: { id: { in: unique }, deletedAt: null },
      data: { deletedAt: new Date(), status: 'archived' },
    });
    return {
      total: unique.length,
      updated: result.count,
      skipped: unique.length - result.count,
    };
  }

  /** 卡点分析：走到哪一步放弃的人最多 */
  async stats(id: string) {
    const flow = await this.prisma.guideFlow.findFirst({
      where: { id, deletedAt: null },
      include: { steps: { orderBy: { sortOrder: 'asc' } } },
    });
    if (!flow) throw new NotFoundException('流程不存在');

    const runs = await this.prisma.guideFlowRun.findMany({
      where: { flowId: id },
      select: {
        status: true,
        currentIndex: true,
        farthestIndex: true,
        startedAt: true,
        finishedAt: true,
      },
    });

    const count = (status: string) => runs.filter((run) => run.status === status).length;
    const completed = count('completed');
    const abandoned = count('abandoned');
    const active = count('active');
    const total = runs.length;

    const dropCounter = new Map<number, number>();
    for (const run of runs) {
      if (run.status !== 'abandoned') continue;
      const index = Math.max(0, Math.min(run.currentIndex, flow.steps.length - 1));
      dropCounter.set(index, (dropCounter.get(index) ?? 0) + 1);
    }
    const dropOff = [...dropCounter.entries()]
      .map(([index, value]) => ({
        index,
        stepTitle: flow.steps[index]?.title ?? `第 ${index + 1} 步`,
        count: value,
      }))
      .sort((left, right) => right.count - left.count);

    const finished = runs.filter((run) => run.status === 'completed' && run.finishedAt);
    const avgSeconds =
      finished.length === 0
        ? 0
        : Math.round(
            finished.reduce(
              (sum, run) => sum + (run.finishedAt!.getTime() - run.startedAt.getTime()) / 1000,
              0,
            ) / finished.length,
          );

    return {
      total,
      completed,
      active,
      abandoned,
      completionRate: total === 0 ? 0 : Math.round((completed / total) * 100),
      avgSeconds,
      steps: flow.steps.map((step, index) => ({
        index,
        title: step.title,
        reached: runs.filter((run) => run.farthestIndex >= index).length,
        dropped: dropCounter.get(index) ?? 0,
      })),
      dropOff,
    };
  }

  // ────────────────────── Excel 模板 / 导入 ──────────────────────

  /** 模板列：一行一个步骤，同一「流程名称」的行会合并成一条流程 */
  private readonly TEMPLATE_HEADERS = [
    '流程名称',
    '流程说明',
    '分类',
    '标签',
    '全员可见',
    '指定角色',
    '指定团队',
    '步骤序号',
    '步骤标题',
    '步骤说明',
    '页面',
    '控件锚点',
    '外部链接',
    '推进方式',
  ];

  /** 生成导入模板（带示例与填写说明） */
  async buildTemplate(): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'ServHub';
    workbook.created = new Date();

    const sheet = workbook.addWorksheet('流程导入');
    sheet.addRow(this.TEMPLATE_HEADERS);
    const header = sheet.getRow(1);
    header.font = { bold: true };
    header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6F0FF' } };
    header.alignment = { vertical: 'middle' };
    header.height = 24;

    const samples: Array<Array<string | number>> = [
      ['退款工单标准处理', '收到退款类工单后的固定动作', '售后', '退款,时效', '是', '', '', 1, '确认工单信息', '看清退款金额、订单号、客户诉求，别急着回复', '/tickets/:id', 'ticket-status', '', '点已完成继续'],
      ['退款工单标准处理', '', '', '', '', '', '', 2, '查知识库口径', '用知识速查确认退款时效口径', '/tickets/:id', 'ticket-knowledge', '', '必须点中控件'],
      ['退款工单标准处理', '', '', '', '', '', '', 3, '去支付后台核实', '到支付后台查这笔订单的实际退款状态', '', '', 'https://pay.example.com', '点已完成继续'],
      ['退款工单标准处理', '', '', '', '', '', '', 4, '回复客户', '按核实结果回复，写清到账时间', '/tickets/:id', 'ticket-comment-input', '', '点已完成继续'],
    ];
    samples.forEach((row) => sheet.addRow(row));

    sheet.columns.forEach((column, index) => {
      const widths = [26, 30, 12, 18, 10, 16, 16, 10, 24, 42, 22, 20, 28, 16];
      column.width = widths[index] ?? 18;
    });
    sheet.eachRow((row, index) => {
      if (index === 1) return;
      row.alignment = { vertical: 'top', wrapText: true };
    });

    const help = workbook.addWorksheet('填写说明');
    const lines = [
      ['字段', '说明'],
      ['流程名称', '必填。相同名称的行会合并成一条流程；不同名称就是多条流程，可以一次导入多条。'],
      ['流程说明', '选填。客服在流程助手里看到的说明，写“什么情况下用这条流程”。同一条流程只在第一行填写即可。'],
      ['分类', '选填。一级归组，如 售后 / 工单 / 新人。同一条流程取第一行的值。'],
      ['标签', '选填。多个用逗号分隔，如 退款,时效。用于横向筛选，可以跨分类。'],
      ['全员可见', '填 是 或 否。填“否”时，按“指定角色/指定团队”下发。'],
      ['指定角色', '选填。角色名称，多个用逗号分隔，如 admin,agent。'],
      ['指定团队', '选填。团队名称，多个用逗号分隔。'],
      ['步骤序号', '必填。同一流程内从 1 开始，按序号排序。'],
      ['步骤标题', '必填。一句话说明这一步做什么。'],
      ['步骤说明', '选填。给客服的提示，写清楚看什么、注意什么。'],
      ['页面', '选填。系统内页面，如 /tickets/:id、/knowledge。留空表示不跳页。'],
      ['控件锚点', '选填。要点击的控件标识，如 ticket-knowledge。留空表示客服点“已完成”即可继续。'],
      ['外部链接', '选填。这一步要在别的系统完成时给出入口。'],
      ['推进方式', '填“必须点中控件”或“点已完成继续”。默认点已完成继续。'],
    ];
    lines.forEach((line) => help.addRow(line));
    help.getRow(1).font = { bold: true };
    help.getColumn(1).width = 16;
    help.getColumn(2).width = 90;
    help.eachRow((row, index) => {
      if (index === 1) return;
      row.alignment = { vertical: 'top', wrapText: true };
    });

    const buffer = await workbook.xlsx.writeBuffer();
    return Buffer.from(buffer);
  }

  /** 导入流程：同一「流程名称」合并为一条，导入后为草稿，需在管理端确认后发布 */
  async importFlows(buffer: Buffer, user: AuthenticatedUser) {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    const sheet = workbook.worksheets[0];
    if (!sheet) throw new BadRequestException('Excel 里没有工作表');

    const headerRow = sheet.getRow(1);
    const columnIndex = new Map<string, number>();
    headerRow.eachCell((cell, col) => {
      const text = String(cell.text ?? '').trim();
      if (text) columnIndex.set(text, col);
    });
    const missing = ['流程名称', '步骤标题'].filter((name) => !columnIndex.has(name));
    if (missing.length > 0) {
      throw new BadRequestException(`表头缺少：${missing.join('、')}。请下载系统模板后填写`);
    }

    const cellText = (row: ExcelJS.Row, name: string): string => {
      const col = columnIndex.get(name);
      if (!col) return '';
      return String(row.getCell(col).text ?? '').trim();
    };

    const groups = new Map<string, GuideFlowInput & { rows: number }>();
    const errors: Array<{ row: number; message: string }> = [];

    sheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      const name = cellText(row, '流程名称');
      const stepTitle = cellText(row, '步骤标题');
      if (!name && !stepTitle) return; // 空行
      if (!name) {
        errors.push({ row: rowNumber, message: '缺少流程名称' });
        return;
      }
      if (!stepTitle) {
        errors.push({ row: rowNumber, message: '缺少步骤标题' });
        return;
      }

      if (!groups.has(name)) {
        const targetAll = !/^(否|no|n|false|0)$/i.test(cellText(row, '全员可见')) ;
        groups.set(name, {
          name,
          description: cellText(row, '流程说明'),
          category: cellText(row, '分类'),
          tags: cellText(row, '标签')
            .split(/[,，、\s]+/)
            .map((tag) => tag.trim())
            .filter(Boolean),
          targetAll,
          targetRoles: cellText(row, '指定角色')
            .split(/[,，、\s]+/)
            .map((role) => role.trim())
            .filter(Boolean),
          targetTeams: [],
          steps: [],
          rows: rowNumber,
        });
      }

      const group = groups.get(name)!;
      if (!group.description) group.description = cellText(row, '流程说明');
      if (!group.category) group.category = cellText(row, '分类');
      if ((group.tags ?? []).length === 0) {
        group.tags = cellText(row, '标签')
          .split(/[,，、\s]+/)
          .map((tag) => tag.trim())
          .filter(Boolean);
      }
      const teamText = cellText(row, '指定团队');
      if (teamText && (group.targetTeams ?? []).length === 0) {
        group.targetTeams = teamText
          .split(/[,，、\s]+/)
          .map((team) => team.trim())
          .filter(Boolean);
      }

      const advanceRaw = cellText(row, '推进方式');
      const anchor = cellText(row, '控件锚点');
      group.steps!.push({
        title: stepTitle,
        content: cellText(row, '步骤说明'),
        route: cellText(row, '页面'),
        target: anchor,
        externalUrl: cellText(row, '外部链接'),
        advanceOn: /必须|点击|click/i.test(advanceRaw) || Boolean(anchor) && /必须/.test(advanceRaw)
          ? 'click'
          : 'next',
      });
    });

    if (groups.size === 0) {
      throw new BadRequestException('没有读到有效行：请确认第一张工作表里填了流程名称与步骤标题');
    }

    // 团队按名称解析成 id，找不到的忽略并记录
    const teams = await this.prisma.team.findMany({ select: { id: true, name: true } });
    const teamByName = new Map(teams.map((team) => [team.name, team.id]));

    const created: Array<{ id: string; name: string; steps: number }> = [];
    for (const group of groups.values()) {
      const { rows, ...input } = group;
      void rows;
      const teamIds = (input.targetTeams ?? [])
        .map((name) => teamByName.get(name))
        .filter((id): id is string => Boolean(id));
      const resolved: GuideFlowInput = {
        ...input,
        targetTeams: teamIds,
        targetAll: input.targetAll ?? true,
      };
      const flow = await this.createFlow(resolved, user);
      created.push({ id: flow.id, name: flow.name, steps: flow.steps.length });
    }

    return {
      created: created.length,
      flows: created,
      errors,
      hint:
        created.length > 0
          ? '导入的是草稿，确认步骤和下发范围后再点发布'
          : '没有创建任何流程',
    };
  }

  /** 管理端表单用：可选角色与团队 */
  async options() {
    const [roles, teams, flows] = await Promise.all([
      this.prisma.role.findMany({ select: { id: true, name: true, description: true } }),
      this.prisma.team.findMany({ select: { id: true, name: true } }),
      this.prisma.guideFlow.findMany({
        where: { deletedAt: null },
        select: { category: true, tags: true },
      }),
    ]);

    // 分类与标签做成建议项：运营复用已有叫法，避免「售后」「售后处理」并存
    const categories = [...new Set(flows.map((flow) => flow.category.trim()).filter(Boolean))];
    const tags = [
      ...new Set(
        flows.flatMap((flow) =>
          fromJsonString<string[]>(flow.tags, [])
            .map((tag) => tag.trim())
            .filter(Boolean),
        ),
      ),
    ];

    return {
      roles: roles.map((role) => ({ value: role.name, label: role.name })),
      teams: teams.map((team) => ({ value: team.id, label: team.name })),
      categories: categories.map((value) => ({ value, label: value })),
      tags: tags.map((value) => ({ value, label: value })),
    };
  }

  // ────────────────────── 客服端 ──────────────────────

  /** 当前用户可见的已发布流程 + 我的执行进度 */
  async available(user: AuthenticatedUser) {
    const flows = await this.matchFlows(user);
    if (flows.length === 0) return [];

    const runs = await this.prisma.guideFlowRun.findMany({
      where: { userId: user.id, flowId: { in: flows.map((flow) => flow.id) } },
      orderBy: { updatedAt: 'desc' },
    });
    const latest = new Map<string, (typeof runs)[number]>();
    for (const run of runs) {
      if (!latest.has(run.flowId)) latest.set(run.flowId, run);
    }

    return flows.map((flow) => {
      const run = latest.get(flow.id);
      return {
        ...this.transformFlow(flow),
        steps: flow.steps.map((step) => this.transformStep(step)),
        progress: run
          ? {
              runId: run.id,
              status: run.status,
              currentIndex: run.currentIndex,
              totalSteps: run.totalSteps,
            }
          : null,
      };
    });
  }

  async startRun(flowId: string, user: AuthenticatedUser) {
    const flow = await this.prisma.guideFlow.findFirst({
      where: { id: flowId, deletedAt: null, status: 'published' },
      include: { steps: { orderBy: { sortOrder: 'asc' } } },
    });
    if (!flow) throw new NotFoundException('流程不存在或未发布');

    const existing = await this.prisma.guideFlowRun.findFirst({
      where: { flowId, userId: user.id, status: 'active' },
      orderBy: { updatedAt: 'desc' },
    });
    const totalSteps = flow.steps.length;
    if (existing) {
      // 流程改过步骤数就重开，避免进度错位
      if (existing.totalSteps === totalSteps) {
        await this.prisma.guideFlowRun.update({
          where: { id: existing.id },
          data: { updatedAt: new Date() },
        });
        return { ...existing, totalSteps };
      }
      await this.prisma.guideFlowRun.update({
        where: { id: existing.id },
        data: { status: 'abandoned', finishedAt: new Date() },
      });
    }

    return this.prisma.guideFlowRun.create({
      data: {
        flowId,
        userId: user.id,
        totalSteps,
        currentIndex: 0,
        farthestIndex: 0,
        status: 'active',
      },
    });
  }

  async advanceRun(runId: string, index: number, user: AuthenticatedUser) {
    const run = await this.prisma.guideFlowRun.findFirst({ where: { id: runId, userId: user.id } });
    if (!run) throw new NotFoundException('执行记录不存在');
    const safe = Math.max(0, Math.min(Number(index) || 0, Math.max(run.totalSteps - 1, 0)));
    const finished = safe + 1 >= run.totalSteps;
    return this.prisma.guideFlowRun.update({
      where: { id: runId },
      data: {
        currentIndex: safe,
        farthestIndex: Math.max(run.farthestIndex, safe),
        ...(finished ? { status: 'completed', finishedAt: new Date() } : {}),
      },
    });
  }

  async finishRun(runId: string, status: 'completed' | 'abandoned', user: AuthenticatedUser) {
    const run = await this.prisma.guideFlowRun.findFirst({ where: { id: runId, userId: user.id } });
    if (!run) throw new NotFoundException('执行记录不存在');
    return this.prisma.guideFlowRun.update({
      where: { id: runId },
      data: { status, finishedAt: new Date() },
    });
  }

  // ────────────────────── 内部 ──────────────────────

  private async matchFlows(user: AuthenticatedUser) {
    const teamIds = (
      await this.prisma.teamMember.findMany({
        where: { userId: user.id },
        select: { teamId: true },
      })
    ).map((member) => member.teamId);

    const flows = await this.prisma.guideFlow.findMany({
      where: { deletedAt: null, status: 'published' },
      include: { steps: { orderBy: { sortOrder: 'asc' } } },
      orderBy: [{ category: 'asc' }, { updatedAt: 'desc' }],
    });

    return flows.filter((flow) => {
      if (flow.targetAll) return true;
      const roles = fromJsonString<string[]>(flow.targetRoles, []);
      const teams = fromJsonString<string[]>(flow.targetTeams, []);
      const roleHit = roles.some((role) => (user.roles ?? []).includes(role));
      const teamHit = teams.some((team) => teamIds.includes(team));
      return roleHit || teamHit;
    });
  }

  private validate(data: GuideFlowInput) {
    if (!data?.name?.trim()) throw new BadRequestException('流程名称不能为空');
    const steps = data.steps ?? [];
    if (steps.length > 50) throw new BadRequestException('一条流程最多 50 步');
    steps.forEach((step, index) => {
      if (!step.title?.trim()) {
        throw new BadRequestException(`第 ${index + 1} 步缺少标题`);
      }
    });
  }

  private transformFlow(flow: {
    id: string;
    name: string;
    description: string;
    category: string;
    tags: string;
    icon: string;
    status: string;
    version: number;
    targetAll: boolean;
    targetRoles: string;
    targetTeams: string;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: flow.id,
      name: flow.name,
      description: flow.description,
      category: flow.category,
      tags: fromJsonString<string[]>(flow.tags, []),
      icon: flow.icon,
      status: flow.status,
      version: flow.version,
      targetAll: flow.targetAll,
      targetRoles: fromJsonString<string[]>(flow.targetRoles, []),
      targetTeams: fromJsonString<string[]>(flow.targetTeams, []),
      createdAt: flow.createdAt,
      updatedAt: flow.updatedAt,
    };
  }

  private transformStep(step: {
    id: string;
    sortOrder: number;
    title: string;
    content: string;
    route: string;
    target: string;
    externalUrl: string;
    advanceOn: string;
    placement: string;
  }) {
    return {
      id: step.id,
      sortOrder: step.sortOrder,
      title: step.title,
      content: step.content,
      route: step.route,
      target: step.target,
      externalUrl: step.externalUrl,
      advanceOn: step.advanceOn === 'click' ? 'click' : 'next',
      placement: step.placement,
    };
  }
}
