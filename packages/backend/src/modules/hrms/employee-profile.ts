// 系统用户 ↔ 人事档案 对齐
//
// 之前只有「员工 → 账号」单向同步：在用户管理里建的账号不会出现在人事管理，
// 导致组织架构、排班、考勤、绩效里选不到人。这里提供反向补齐，
// 并在账号新建/修改/停用时同步姓名与在职状态。
import type { Prisma } from '@prisma/client';

export interface ProfileUser {
  id: string;
  username: string;
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  status?: string | null;
}

/** 中文姓名按「姓+名」，英文按「名 姓」，与前端 fullName 保持一致 */
export function buildEmployeeName(user: ProfileUser): string {
  const first = (user.firstName ?? '').trim();
  const last = (user.lastName ?? '').trim();
  if (!first && !last) return user.username;
  if (/[\u4e00-\u9fa5]/.test(first + last)) return `${last}${first}`.trim() || user.username;
  return `${first} ${last}`.trim() || user.username;
}

export interface EnsureProfileResult {
  employeeId: string;
  created: boolean;
  linked: boolean;
  /** 工号已被其他账号占用，未能绑定 */
  conflict?: boolean;
}

/**
 * 为账号补齐/对齐人事档案。
 * 只更新姓名、邮箱、在职状态与工号，**不动** 部门、项目、岗位等业务字段。
 */
export async function ensureEmployeeProfile(
  tx: Prisma.TransactionClient,
  user: ProfileUser,
): Promise<EnsureProfileResult> {
  const name = buildEmployeeName(user);
  const active = (user.status ?? 'active') === 'active';

  const byUser = await tx.hrmsEmployee.findFirst({
    where: { userId: user.id },
    select: { id: true, employeeNo: true },
  });

  if (byUser) {
    await tx.hrmsEmployee.update({
      where: { id: byUser.id },
      data: {
        name,
        ...(user.email ? { email: user.email } : {}),
        isActive: active,
        // 老档案没有工号时用账号名补齐，保证「同步账号」能按工号建号
        ...(!byUser.employeeNo ? { employeeNo: user.username } : {}),
      },
    });
    return { employeeId: byUser.id, created: false, linked: false };
  }

  const byNo = await tx.hrmsEmployee.findFirst({
    where: { employeeNo: user.username },
    select: { id: true, userId: true },
  });

  if (byNo) {
    if (byNo.userId && byNo.userId !== user.id) {
      return { employeeId: byNo.id, created: false, linked: false, conflict: true };
    }
    await tx.hrmsEmployee.update({
      where: { id: byNo.id },
      data: {
        userId: user.id,
        name,
        ...(user.email ? { email: user.email } : {}),
        isActive: active,
      },
    });
    return { employeeId: byNo.id, created: false, linked: true };
  }

  // 同名且尚未绑定的档案：多为先建了人员、后在用户管理里建了账号，直接关联，避免一个人两条档案
  const sameName = await tx.hrmsEmployee.findMany({
    where: { name, userId: null },
    select: { id: true },
    take: 2,
  });
  if (sameName.length === 1) {
    await tx.hrmsEmployee.update({
      where: { id: sameName[0].id },
      data: {
        userId: user.id,
        ...(user.email ? { email: user.email } : {}),
        isActive: active,
      },
    });
    return { employeeId: sameName[0].id, created: false, linked: true };
  }

  const created = await tx.hrmsEmployee.create({
    data: {
      userId: user.id,
      employeeNo: user.username,
      name,
      email: user.email ?? null,
      isActive: active,
    },
    select: { id: true },
  });
  return { employeeId: created.id, created: true, linked: false };
}
