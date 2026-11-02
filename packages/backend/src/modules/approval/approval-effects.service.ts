import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * 审批结果回写：审批中心只负责流转，业务状态由这里同步到对应实体。
 * 目前接入的业务：hrms_leave（请假单 + 班表）。
 * 约定：审批实例通过 bizType/bizId 指向业务记录，审批结束（通过/拒绝）时回调本服务。
 */
@Injectable()
export class ApprovalEffectsService {
  private readonly logger = new Logger(ApprovalEffectsService.name);

  constructor(private readonly prisma: PrismaService) {}

  async sync(
    bizType: string | null | undefined,
    bizId: string | null | undefined,
    status: 'approved' | 'rejected',
    operator?: { id?: string; name?: string },
  ): Promise<void> {
    if (!bizType || !bizId) return;
    try {
      if (bizType === 'hrms_leave') {
        await this.syncLeave(bizId, status, operator);
      }
    } catch (error) {
      // 业务回写失败不回滚审批流转，但要留下可排查日志
      this.logger.error(
        `审批结果回写失败 bizType=${bizType} bizId=${bizId} status=${status}: ${(error as Error).message}`,
      );
    }
  }

  /**
   * 请假单：通过后写状态并同步班表（请假日期的排班标记为 cancelled，避免重复计工时/算缺勤）；
   * 拒绝只写状态。
   */
  private async syncLeave(
    leaveId: string,
    status: 'approved' | 'rejected',
    operator?: { id?: string; name?: string },
  ): Promise<void> {
    const leave = await this.prisma.hrmsLeave.findUnique({ where: { id: leaveId } });
    if (!leave) return;
    // 已取消（申请人撤回）的不再回写
    if (leave.status === 'cancelled') return;

    await this.prisma.hrmsLeave.update({
      where: { id: leave.id },
      data: {
        status,
        approverId: operator?.id ?? leave.approverId ?? null,
        approvedAt: status === 'approved' ? new Date() : leave.approvedAt,
      },
    });

    if (status !== 'approved') return;

    // 同步班表：区间内「已排班」的记录改为取消，并标注请假类型
    const label = leave.typeName || '请假';
    await this.prisma.hrmsSchedule.updateMany({
      where: {
        employeeId: leave.employeeId,
        workDate: { gte: leave.startDate, lte: leave.endDate },
        status: 'scheduled',
      },
      data: { status: 'cancelled', note: `${label}（已审批）` },
    });
  }
}
