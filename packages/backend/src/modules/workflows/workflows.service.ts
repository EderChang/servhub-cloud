import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { evaluateCondition, toJsonString, fromJsonString, calculatePagination } from '../../common/utils';
import { CreateWorkflowDto, UpdateWorkflowDto } from './dto';
import { WorkflowCondition } from './dto/workflow-action.dto';
import { PaginationDto } from '../../common/dto/pagination.dto';

// 触发负载
export interface WorkflowTriggerPayload {
  entityName: string;
  entityId: string;
  recordId: string;
  recordData: Record<string, unknown>;
  triggerType:
    | 'recordCreated'
    | 'recordUpdated'
    | 'recordDeleted'
    | 'fieldChanged'
    | 'statusChanged';
  changes?: Record<string, { old: unknown; new: unknown }>;
}

// 执行上下文中的记录
interface ExecutionContextRecord {
  id: string;
  data: Record<string, unknown>;
  entityName: string;
}

@Injectable()
export class WorkflowsService {
  private readonly logger = new Logger(WorkflowsService.name);

  constructor(private readonly prisma: PrismaService) {}

  // ==================== 转换 ====================

  // 将 Prisma 返回的工作流转换为前端期望的结构
  // SQLite 下 triggerConditions / conditions / actions[].config 均为 JSON 字符串, 需解析回对象
  private transformWorkflow(workflow: any) {
    return {
      ...workflow,
      triggerConditions: fromJsonString(workflow.triggerConditions, []),
      conditions: fromJsonString(workflow.conditions, []),
      actions: (workflow.actions ?? []).map((a: any) => ({
        ...a,
        config: fromJsonString(a.config, {}),
      })),
    };
  }

  // ==================== CRUD ====================

  // 工作流列表 (可按 entityId 过滤, 支持分页/搜索)
  async findAll(entityId: string | undefined, query?: PaginationDto) {
    const page = query?.page ?? 1;
    const pageSize = query?.pageSize ?? 50;
    const search = query?.search?.trim();
    const where: Prisma.WorkflowWhereInput = {};
    if (entityId) where.entityId = entityId;
    if (search) {
      where.OR = [
        { name: { contains: search } },
        { description: { contains: search } },
      ];
    }
    const [total, items] = await Promise.all([
      this.prisma.workflow.count({ where }),
      this.prisma.workflow.findMany({
        where,
        include: {
          actions: { orderBy: { order: 'asc' } },
          entity: { select: { id: true, name: true, label: true } },
        },
        orderBy: [{ executionOrder: 'asc' }, { createdAt: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return {
      items: items.map((w) => this.transformWorkflow(w)),
      pagination: calculatePagination(total, page, pageSize),
    };
  }

  // 工作流详情 (含 actions)
  async findOne(id: string) {
    const workflow = await this.prisma.workflow.findUnique({
      where: { id },
      include: {
        actions: { orderBy: { order: 'asc' } },
        entity: { select: { id: true, name: true, label: true } },
      },
    });
    if (!workflow) {
      throw new NotFoundException('工作流不存在');
    }
    return this.transformWorkflow(workflow);
  }

  // 创建工作流
  async create(dto: CreateWorkflowDto) {
    // 校验实体存在
    const entity = await this.prisma.entityDef.findUnique({
      where: { id: dto.entityId },
    });
    if (!entity) {
      throw new BadRequestException('指定的实体不存在');
    }

    const { actions, ...rest } = dto;

    const created = await this.prisma.workflow.create({
      data: {
        name: rest.name,
        description: rest.description,
        entityId: rest.entityId,
        triggerType: rest.triggerType,
        triggerConditions:
          rest.triggerConditions !== undefined
            ? toJsonString(rest.triggerConditions)
            : undefined,
        conditions:
          rest.conditions !== undefined
            ? toJsonString(rest.conditions)
            : undefined,
        isActive: rest.isActive,
        executionOrder: rest.executionOrder,
        actions: actions?.length
          ? {
              create: actions.map((a, i) => ({
                type: a.type,
                config: toJsonString(a.config),
                order: a.order ?? i,
              })),
            }
          : undefined,
      },
      include: { actions: { orderBy: { order: 'asc' } }, entity: { select: { id: true, name: true, label: true } } },
    });
    return this.transformWorkflow(created);
  }

  // 更新工作流
  async update(id: string, dto: UpdateWorkflowDto) {
    await this.findOne(id);

    const { actions, ...rest } = dto;

    const updated = await this.prisma.workflow.update({
      where: { id },
      data: {
        name: rest.name,
        description: rest.description,
        entityId: rest.entityId,
        triggerType: rest.triggerType,
        triggerConditions:
          rest.triggerConditions !== undefined
            ? toJsonString(rest.triggerConditions)
            : undefined,
        conditions:
          rest.conditions !== undefined
            ? toJsonString(rest.conditions)
            : undefined,
        isActive: rest.isActive,
        executionOrder: rest.executionOrder,
        actions: actions
          ? {
              deleteMany: {},
              create: actions.map((a, i) => ({
                type: a.type,
                config: toJsonString(a.config),
                order: a.order ?? i,
              })),
            }
          : undefined,
      },
      include: { actions: { orderBy: { order: 'asc' } }, entity: { select: { id: true, name: true, label: true } } },
    });
    return this.transformWorkflow(updated);
  }

  // 删除工作流 (isSystem 不可删)
  async remove(id: string) {
    const workflow = await this.findOne(id);
    if (workflow.isSystem) {
      throw new ForbiddenException('系统工作流不可删除');
    }
    await this.prisma.workflow.delete({ where: { id } });
    return { success: true, message: '工作流已删除' };
  }

  // 启用 / 禁用
  async toggle(id: string) {
    const workflow = await this.findOne(id);
    return this.prisma.workflow.update({
      where: { id },
      data: { isActive: !workflow.isActive },
      select: { id: true, name: true, isActive: true },
    });
  }

  // 执行日志 (分页)
  async getLogs(id: string, page = 1, pageSize = 20) {
    await this.findOne(id);
    const skip = (page - 1) * pageSize;
    const [items, total] = await Promise.all([
      this.prisma.workflowLog.findMany({
        where: { workflowId: id },
        orderBy: { createdAt: 'desc' },
        skip,
        take: pageSize,
      }),
      this.prisma.workflowLog.count({ where: { workflowId: id } }),
    ]);
    return { items, pagination: calculatePagination(total, page, pageSize) };
  }

  // 手动执行工作流
  async manualExecute(id: string, recordId: string) {
    const workflow = await this.prisma.workflow.findUnique({
      where: { id },
      include: {
        actions: true,
        entity: { select: { name: true } },
      },
    });
    if (!workflow) {
      throw new NotFoundException('工作流不存在');
    }

    const record = await this.prisma.record.findUnique({
      where: { id: recordId },
    });
    if (!record) {
      throw new NotFoundException('记录不存在');
    }

    await this.executeWorkflow(workflow, {
      id: record.id,
      data: fromJsonString<Record<string, unknown>>(record.data as string | null, {}),
      entityName: workflow.entity.name,
    });

    return { success: true, message: '工作流已执行' };
  }

  // ==================== 触发与执行 ====================

  // 触发工作流 (由 records service 调用)
  async trigger(payload: WorkflowTriggerPayload): Promise<void> {
    try {
      const workflows = await this.prisma.workflow.findMany({
        where: {
          entity: { name: payload.entityName },
          triggerType: payload.triggerType,
          isActive: true,
        },
        include: { actions: true },
        orderBy: { executionOrder: 'asc' },
      });

      for (const workflow of workflows) {
        try {
          // 评估触发条件
          const triggerConditions = fromJsonString<WorkflowCondition[] | null>(
            workflow.triggerConditions as string | null,
            null,
          );
          if (triggerConditions && triggerConditions.length > 0) {
            if (!this.evaluateConditions(triggerConditions, payload.recordData)) {
              await this.logExecution(
                workflow.id,
                payload.recordId,
                payload.entityName,
                'skipped',
                '触发条件不满足',
                [],
                0,
              );
              continue;
            }
          }

          await this.executeWorkflow(workflow, {
            id: payload.recordId,
            data: payload.recordData,
            entityName: payload.entityName,
          });
        } catch (error) {
          this.logger.error(
            `工作流 ${workflow.id} 触发失败: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    } catch (error) {
      this.logger.error(
        `触发工作流失败 (entity=${payload.entityName}, triggerType=${payload.triggerType}): ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  // 执行单个工作流
  async executeWorkflow(
    workflow: Prisma.WorkflowGetPayload<{ include: { actions: true } }>,
    record: ExecutionContextRecord,
  ): Promise<void> {
    const start = Date.now();
    const executedActions: Array<Record<string, unknown>> = [];
    let status: 'success' | 'failed' | 'skipped' = 'success';
    let message: string | null = null;

    try {
      // 评估执行条件
      const conditions = fromJsonString<WorkflowCondition[] | null>(
        workflow.conditions as string | null,
        null,
      );
      if (conditions && conditions.length > 0) {
        if (!this.evaluateConditions(conditions, record.data)) {
          await this.logExecution(
            workflow.id,
            record.id,
            record.entityName,
            'skipped',
            '执行条件不满足',
            executedActions,
            Date.now() - start,
          );
          return;
        }
      }

      // 按 order 排序动作
      const actions = [...workflow.actions].sort((a, b) => a.order - b.order);
      for (const action of actions) {
        try {
          const result = await this.executeAction(action, record);
          executedActions.push({ type: action.type, success: true, result });
        } catch (err) {
          executedActions.push({
            type: action.type,
            success: false,
            error: err instanceof Error ? err.message : String(err),
          });
          status = 'failed';
          message = `动作 ${action.type} 执行失败: ${err instanceof Error ? err.message : String(err)}`;
          break;
        }
      }
    } catch (err) {
      status = 'failed';
      message = err instanceof Error ? err.message : String(err);
    }

    await this.logExecution(
      workflow.id,
      record.id,
      record.entityName,
      status,
      message,
      executedActions,
      Date.now() - start,
    );
  }

  // 评估条件 (AND/OR 组合)
  private evaluateConditions(
    conditions: WorkflowCondition[],
    recordData: Record<string, unknown>,
  ): boolean {
    if (!conditions || conditions.length === 0) return true;

    let result = true;
    for (let i = 0; i < conditions.length; i++) {
      const cond = conditions[i];
      const fieldValue = recordData[cond.field];
      const matched = evaluateCondition(fieldValue, cond.operator, cond.value);

      if (i === 0) {
        result = matched;
      } else {
        const logic = cond.logic ?? 'AND';
        result = logic === 'OR' ? result || matched : result && matched;
      }
    }
    return result;
  }

  // 执行动作
  private async executeAction(
    action: {
      id: string;
      type: string;
      config: string | null;
      order: number;
    },
    record: ExecutionContextRecord,
  ): Promise<unknown> {
    const config = fromJsonString<Record<string, unknown>>(action.config, {});

    switch (action.type) {
      // 更新 record.data 中指定字段
      case 'updateField': {
        const field = config.field as string;
        const value = config.value;
        const current = await this.prisma.record.findUnique({
          where: { id: record.id },
          select: { data: true },
        });
        const data = {
          ...fromJsonString<Record<string, unknown>>(current?.data as string | null, record.data),
          [field]: value,
        };
        await this.prisma.record.update({
          where: { id: record.id },
          data: { data: toJsonString(data) },
        });
        return { field, value };
      }

      // 分配给指定用户
      case 'assignTo': {
        const userId = config.userId as string;
        await this.prisma.record.update({
          where: { id: record.id },
          data: { assignedToId: userId },
        });
        return { assignedToId: userId };
      }

      // 分配给团队负责人
      case 'assignToTeam': {
        const teamId = config.teamId as string;
        const leader = await this.prisma.teamMember.findFirst({
          where: { teamId, role: 'leader' },
        });
        if (!leader) {
          throw new Error('团队中没有负责人 (leader)');
        }
        await this.prisma.record.update({
          where: { id: record.id },
          data: { assignedToId: leader.userId },
        });
        return { assignedToId: leader.userId };
      }

      // 发送邮件 (仅记录日志, 后续接入邮件服务)
      case 'sendEmail': {
        this.logger.log(
          `[sendEmail] 收件人=${config.to ?? ''}, 主题=${config.subject ?? ''} (邮件服务尚未接入)`,
        );
        return { sent: false, reason: '邮件服务尚未接入' };
      }

      // 创建新记录 (简化)
      case 'createRecord': {
        const entityId = config.entityId as string;
        const name = (config.name as string) ?? '由工作流创建';
        const data = (config.data ?? {}) as Record<string, unknown>;
        const created = await this.prisma.record.create({
          data: {
            entityId,
            name,
            data: toJsonString(data),
          },
        });
        return { recordId: created.id };
      }

      // 创建任务 (简化: 作为 createRecord 的别名, 创建一条记录)
      case 'createTask': {
        const entityId = config.entityId as string;
        const name = (config.name as string) ?? '由工作流创建的任务';
        const data = (config.data ?? {}) as Record<string, unknown>;
        const created = await this.prisma.record.create({
          data: {
            entityId,
            name,
            data: toJsonString(data),
          },
        });
        return { taskId: created.id };
      }

      // webhook: 调用外部 URL
      case 'webhook': {
        const url = config.url as string;
        const method = (config.method ?? 'POST') as string;
        const headers = (config.headers ?? {}) as Record<string, string>;
        const body = config.body ?? record.data;
        const response = await fetch(url, {
          method,
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify(body),
        });
        return { status: response.status };
      }

      // apiCall: 调用外部 API
      case 'apiCall': {
        const url = config.url as string;
        const method = (config.method ?? 'GET') as string;
        const headers = (config.headers ?? {}) as Record<string, string>;
        const body = config.body;
        const response = await fetch(url, {
          method,
          headers: { 'Content-Type': 'application/json', ...headers },
          body: body !== undefined ? JSON.stringify(body) : undefined,
        });
        const text = await response.text();
        let parsed: unknown = text;
        try {
          parsed = JSON.parse(text);
        } catch {
          // 非 JSON 响应, 保留原始文本
        }
        return { status: response.status, data: parsed };
      }

      // 修改状态
      case 'changeStatus': {
        const newStatus = config.status as string;
        const current = await this.prisma.record.findUnique({
          where: { id: record.id },
          select: { data: true },
        });
        const data = {
          ...fromJsonString<Record<string, unknown>>(current?.data as string | null, record.data),
          status: newStatus,
        };
        await this.prisma.record.update({
          where: { id: record.id },
          data: { data: toJsonString(data) },
        });
        return { status: newStatus };
      }

      // 添加评论
      case 'addComment': {
        const body = config.body as string;
        const isInternal = (config.isInternal ?? false) as boolean;
        const createdById = (config.userId as string | undefined) ?? null;
        const created = await this.prisma.comment.create({
          data: {
            entityType: record.entityName,
            entityId: record.id,
            body,
            isInternal,
            createdById,
          },
        });
        return { commentId: created.id };
      }

      // 发送通知
      case 'notify': {
        const userId = config.userId as string;
        const type = (config.type ?? 'info') as string;
        const title = config.title as string;
        const message = config.message as string;
        const data = config.data;
        const created = await this.prisma.notification.create({
          data: {
            userId,
            type,
            title,
            message,
            data: data !== undefined ? toJsonString(data) : undefined,
          },
        });
        return { notificationId: created.id };
      }

      default: {
        throw new Error(`不支持的动作类型: ${action.type}`);
      }
    }
  }

  // 记录执行日志
  private async logExecution(
    workflowId: string,
    recordId: string,
    entityName: string,
    status: 'success' | 'failed' | 'skipped',
    message: string | null,
    actions: Array<Record<string, unknown>>,
    duration: number,
  ): Promise<void> {
    try {
      await this.prisma.workflowLog.create({
        data: {
          workflowId,
          recordId,
          entityName,
          status,
          message,
          actions: toJsonString(actions),
          duration,
        },
      });
    } catch (error) {
      this.logger.error(
        `记录工作流日志失败: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
