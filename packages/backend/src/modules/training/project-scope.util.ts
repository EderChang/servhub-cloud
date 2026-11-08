// 培训内容与员工档案用的不是同一套「项目 ID」，这里把换算收敛到一处。
//
// - 培训侧（题库 / 试卷 / 实战演练 / 培训任务）的 projectId、projectIds 存的是
//   运营管理里的 **ServiceProject.id**（项目与合同）；
// - HrmsEmployee.projectId 存的是人事管理里的 **HrmsProject.id**，
//   两者通过 HrmsProject.serviceProjectId 关联。
//
// 直接拿两边的 id 做相等比较永远不成立，表现就是：管理员在管理端看得到题库，
// 学员登录后刷题 / 考试 / 演练全是空的（抽题、取卷、取场景都会命中空结果集）。
import type { PrismaService } from '../../prisma/prisma.service';

/**
 * 某个账号所属的服务项目 ID 集合（培训内容统一按服务项目归档）。
 * 同时兼容历史数据里直接把服务项目 ID 写进 HrmsEmployee.projectId 的记录。
 */
export async function serviceProjectIdsOfUser(
  prisma: PrismaService,
  userId: string,
): Promise<string[]> {
  if (!userId) return [];
  const employee = await prisma.hrmsEmployee.findFirst({
    where: { userId },
    select: { projectId: true, project: { select: { serviceProjectId: true } } },
  });
  const ids = new Set<string>();
  const raw = employee?.projectId?.trim();
  if (raw) ids.add(raw);
  const mapped = employee?.project?.serviceProjectId?.trim();
  if (mapped) ids.add(mapped);
  return [...ids];
}

/** 培训侧的服务项目 ID 集合 → 员工档案（HrmsEmployee）过滤条件，两套 ID 都认 */
export function employeeWhereOfServiceProjects(projectIds: string[]) {
  const ids = (projectIds ?? []).map((x) => (x ?? '').trim()).filter(Boolean);
  if (ids.length === 0) return undefined;
  return {
    OR: [{ projectId: { in: ids } }, { project: { serviceProjectId: { in: ids } } }],
  };
}

/** 员工档案里的项目 ID → 培训侧的服务项目 ID（取不到映射时原样返回，便于排错） */
export function serviceProjectIdOfEmployee(employee: {
  projectId?: string | null;
  project?: { serviceProjectId?: string | null } | null;
}): string | null {
  const mapped = employee.project?.serviceProjectId?.trim();
  if (mapped) return mapped;
  const raw = employee.projectId?.trim();
  return raw || null;
}
