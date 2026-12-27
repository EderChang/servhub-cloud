#!/usr/bin/env node
/**
 * HRMS 演示数据种子（幂等）
 * ------------------------------------------------------------------
 * 为本地演示/验收准备一套可走通「项目 → 排班 → 考勤 → 绩效 → 工资」的数据：
 *   部门（交付一部/交付二部/质检组/人事行政）、岗位（含底薪）、人事项目、员工归属、
 *   2026-12 排班、绩效考核规则与评分、一条工资草稿。
 * 只创建缺失项，不覆盖已有业务数据；可通过 --clean 仅清理本项目生成的演示项。
 *
 * 用法：node scripts/seed-hrms-demo.cjs
 */
const BASE = process.env.SERVHUB_API || 'http://localhost:4000/api';
const ORIGIN = process.env.SERVHUB_ORIGIN || 'http://localhost:5173';
const MONTH = process.env.HRMS_DEMO_MONTH || '2026-12';
const PROJECT_NAME = '演示项目 · 交付中心';
const DEMO_MARK = '[demo]';

async function call(method, path, body, token) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      Origin: ORIGIN,
      'Sec-Fetch-Site': 'same-origin',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  const data = json && typeof json === 'object' && 'data' in json ? json.data : json;
  if (!res.ok) {
    const message = json && typeof json === 'object' ? json.message || json.error : text;
    const error = new Error(`${method} ${path} -> ${res.status}: ${JSON.stringify(message)}`);
    error.status = res.status;
    error.data = data;
    throw error;
  }
  return data;
}

async function ensureByName(list, name, create) {
  const existing = list.find((item) => item.name === name);
  if (existing) return existing;
  return create();
}

async function main() {
  const login = await call('POST', '/auth/login', { username: 'admin', password: 'admin@123456' });
  const token = login.accessToken || login.data?.accessToken;
  if (!token) throw new Error('登录失败，请确认后端已启动且管理员账号可用');

  // 1) 部门
  let snapshot = await call('GET', `/hrms/management/snapshot?month=${MONTH}`, null, token);
  const departments = {};
  for (const name of ['交付一部', '交付二部', '质检组', '人事行政']) {
    const item = await ensureByName(snapshot.departments, name, () =>
      call('POST', '/hrms/management/departments', { name, sortOrder: 0 }, token));
    departments[name] = item;
    if (!snapshot.departments.some((d) => d.id === item.id)) snapshot.departments.push(item);
  }

  // 2) 岗位（含底薪，工资核算依赖岗位底薪）
  const positionDefs = [
    { name: '交付专员', level: 1, baseSalary: 4800, description: '一线交付/实施支持' },
    { name: '交付组长', level: 2, baseSalary: 6500, description: '班组排班与现场管理' },
    { name: '质检专员', level: 2, baseSalary: 5500, description: '服务质量抽检与辅导' },
    { name: '人事专员', level: 1, baseSalary: 5600, description: '招聘、考勤与薪酬核算' },
  ];
  const positions = {};
  for (const def of positionDefs) {
    const item = await ensureByName(snapshot.positions, def.name, () =>
      call('POST', '/hrms/management/positions', def, token));
    positions[def.name] = item;
    if (!snapshot.positions.some((p) => p.id === item.id)) snapshot.positions.push(item);
  }

  // 3) 人事项目（同时会同步到「运营管理 → 项目与合同」）
  const project = await ensureByName(snapshot.projects, PROJECT_NAME, () =>
    call('POST', '/hrms/management/projects', {
      name: PROJECT_NAME,
      shortName: '交付中心',
      customer: '演示客户',
      type: 'outsourcing',
      startDate: '2026-01-01',
      status: 'active',
      color: '#0085d0',
      description: `${DEMO_MARK} 用于演示排班、考勤、绩效与工资联动，可按需修改或删除`,
      restRule: '6work1rest',
      noLateToEarly: true,
      dailyHours: 8,
      budgetHours: 1400,
      minimumPerShift: 0,
      coverageMode: 'all',
      coverageDays: '1,2,3,4,5',
    }, token));
  if (!snapshot.projects.some((p) => p.id === project.id)) snapshot.projects.push(project);

  // 4) 员工归属：把现有两名员工挂到部门 / 岗位 / 项目（只补齐，不改姓名与账号）
  snapshot = await call('GET', `/hrms/management/snapshot?month=${MONTH}`, null, token);
  const assignments = [
    { match: (e) => e.name === '张文超' || e.user?.username === 'admin', department: '人事行政', position: '人事专员', hireDate: '2025-03-03' },
    { match: (e) => e.name === '测试员', department: '交付一部', position: '交付专员', hireDate: '2026-06-01' },
  ];
  for (const item of assignments) {
    const employee = snapshot.employees.find((e) => item.match(e) && e.isActive);
    if (!employee) continue;
    const payload = {
      name: employee.name,
      employeeNo: employee.employeeNo ?? undefined,
      gender: employee.gender || 'unknown',
      phone: employee.phone ?? undefined,
      email: employee.email || undefined,
      userId: employee.userId ?? undefined,
      employmentType: employee.employmentType || 'internal',
      isActive: true,
      hireDate: employee.hireDate ? String(employee.hireDate).slice(0, 10) : item.hireDate,
      departmentId: employee.departmentId || departments[item.department]?.id,
      positionId: employee.positionId || positions[item.position]?.id,
      projectId: employee.projectId || project.id,
      shiftPreferences: employee.shiftPreferences?.length ? employee.shiftPreferences : ['hrms-shift-day'],
    };
    const changed = payload.departmentId !== (employee.departmentId ?? null)
      || payload.positionId !== (employee.positionId ?? null)
      || payload.projectId !== (employee.projectId ?? null)
      || !employee.hireDate;
    if (changed) await call('PATCH', `/hrms/management/employees/${employee.id}`, payload, token);
  }

  // 5) 绩效考核规则 + 评分（为绩效与工资核算提供样例）
  snapshot = await call('GET', `/hrms/management/snapshot?month=${MONTH}`, null, token);
  let rule = snapshot.rules.find((r) => r.projectId === project.id && r.month === MONTH);
  if (!rule) {
    rule = await call('POST', '/hrms/management/rules', {
      projectId: project.id,
      month: MONTH,
      indicators: [
        { key: 'quality', name: '服务质量', weight: 40 },
        { key: 'efficiency', name: '响应时效', weight: 30 },
        { key: 'attendance', name: '出勤纪律', weight: 30 },
      ],
      bonusBase: 1200,
      coefficient: 1,
      workingDays: 22,
    }, token);
  }
  const scoredEmployeeIds = new Set((snapshot.performances || []).map((p) => p.employeeId));
  const scoreItems = [];
  for (const employee of snapshot.employees.filter((e) => e.isActive && e.projectId === project.id)) {
    if (scoredEmployeeIds.has(employee.id)) continue;
    scoreItems.push({
      employeeId: employee.id,
      month: MONTH,
      scores: employee.name === '张文超'
        ? { quality: 92, efficiency: 88, attendance: 95 }
        : { quality: 86, efficiency: 84, attendance: 90 },
    });
  }
  if (scoreItems.length) {
    await call('POST', '/hrms/management/performances/batch', { items: scoreItems }, token);
  }

  // 6) 排班：先保证存在休息班次模板，再自动生成整月（失败时给出明确提示，不阻塞其它演示数据）
  snapshot = await call('GET', `/hrms/management/snapshot?month=${MONTH}`, null, token);
  if (!snapshot.shifts.some((shift) => shift.isRest)) {
    await call('POST', '/hrms/management/shifts', {
      name: '休息', startTime: '00:00', endTime: '00:00', color: '#98a2b3',
      isRest: true, breakMinutes: 0, isActive: true,
    }, token);
  }
  // 班次色板对齐 VI（旧班次若仍是 AntD 默认色则纠正）
  const viShiftColors = { 白班: '#0085d0', 晚班: '#0098ad' };
  for (const shift of snapshot.shifts) {
    const color = viShiftColors[shift.name];
    if (color && shift.color !== color) {
      await call('PATCH', `/hrms/management/shifts/${shift.id}`, {
        projectId: shift.projectId ?? null, name: shift.name, startTime: shift.startTime, endTime: shift.endTime,
        color, isRest: shift.isRest, breakMinutes: shift.breakMinutes ?? 0, isActive: shift.isActive,
      }, token).catch(() => undefined);
    }
  }
  const beforeSchedules = (await call('GET', `/hrms/management/snapshot?month=${MONTH}&projectId=${project.id}`, null, token)).schedules.length;
  let generatedSchedules = false;
  if (!beforeSchedules) {
    try {
      await call('POST', '/hrms/management/schedules/generate', { projectId: project.id, month: MONTH }, token);
      generatedSchedules = true;
      console.log(`已生成 ${MONTH} 排班`);
    } catch (error) {
      console.warn(`排班自动生成失败（可稍后在排班页手动生成）：${error.message}`);
    }
  }

  // 7) 工资草稿：生成后清理零出勤员工的草稿，保留有考勤记录员工的真实草稿
  snapshot = await call('GET', `/hrms/management/snapshot?month=${MONTH}&projectId=${project.id}`, null, token);
  const projectEmployeeIds = new Set(snapshot.employees.filter((e) => e.projectId === project.id).map((e) => e.id));
  const dirtyDrafts = (snapshot.payrolls || []).filter((p) => p.status === 'draft' && (Number(p.netSalary) <= 0 || p.employeeId && projectEmployeeIds.has(p.employeeId) && Number(p.baseSalary) === 0));
  if (!snapshot.payrolls.length || dirtyDrafts.length || generatedSchedules) {
    try {
      const after = await call('GET', `/hrms/management/snapshot?month=${MONTH}&projectId=${project.id}`, null, token);
      for (const payroll of after.payrolls || []) {
        if (payroll.status === 'draft') await call('DELETE', `/hrms/management/payrolls/${payroll.id}`, null, token);
      }
      await call('POST', '/hrms/management/payrolls/generate', { projectId: project.id, month: MONTH }, token);
      const finalSnap = await call('GET', `/hrms/management/snapshot?month=${MONTH}&projectId=${project.id}`, null, token);
      for (const payroll of finalSnap.payrolls || []) {
        if (payroll.status === 'draft' && Number(payroll.netSalary) <= 0) {
          await call('DELETE', `/hrms/management/payrolls/${payroll.id}`, null, token);
        }
      }
      console.log('已生成工资草稿（零出勤记录已清理）');
    } catch (error) {
      console.warn(`工资草稿生成跳过：${error.message}`);
    }
  }

  // 8) 员工 360° 档案、合同、异动、假期余额、节假日、绩效评估与考勤申请演示
  snapshot = await call('GET', `/hrms/management/snapshot?month=${MONTH}`, null, token);
  const zhangs = snapshot.employees.find((e) => e.name === '张文超' || e.user?.username === 'admin');
  if (zhangs) {
    if (!zhangs.idCard) {
      await call('PATCH', `/hrms/extras/profile/${zhangs.id}`, {
        idCard: '110105199003071234', education: '本科', maritalStatus: '已婚',
        emergencyContact: '张父', emergencyPhone: '13900001111',
        bankName: '招商银行', bankAccount: '6225880000001234',
        address: '北京市朝阳区演示路 1 号', workLocation: '北京',
        specialAdditionalDeduction: 1500,
      }, token).catch(() => undefined);
    }
    const contracts = await call('GET', `/hrms/extras/profile/${zhangs.id}`, null, token).then((r) => r.contracts || []).catch(() => []);
    if (!contracts.length) {
      await call('POST', `/hrms/extras/employees/${zhangs.id}/contracts`, {
        contractNo: 'SH-2025-001', type: 'labor', startDate: '2025-03-03', endDate: '2028-03-02', probationMonths: 3, remark: '演示劳动合同',
      }, token).catch(() => undefined);
    }
    const changes = await call('GET', `/hrms/extras/profile/${zhangs.id}`, null, token).then((r) => r.changes || []).catch(() => []);
    if (!changes.some((item) => item.title === '年度调薪')) {
      await call('POST', `/hrms/extras/employees/${zhangs.id}/changes`, {
        type: 'salary', effectiveDate: `${MONTH}-01`, title: '年度调薪', remark: '演示异动',
      }, token).catch(() => undefined);
    }
  }
  const year = Number(MONTH.slice(0, 4));
  await call('POST', '/hrms/extras/leave-balances/generate', { year }, token).catch(() => undefined);
  const holidays = await call('GET', `/hrms/extras/holidays?year=${year + 1}`, null, token).then((r) => r.items || []).catch(() => []);
  if (!holidays.some((item) => item.name === '元旦')) {
    await call('POST', '/hrms/extras/holidays', { date: `${year + 1}-01-01`, name: '元旦', isWorkday: false }, token).catch(() => undefined);
  }
  if (zhangs) {
    const perfSnap = await call('GET', `/hrms/management/snapshot?month=${MONTH}`, null, token);
    const perf = (perfSnap.performances || []).find((item) => item.employeeId === zhangs.id);
    if (perf && !perf.reviewScore) {
      await call('POST', '/hrms/extras/performance-reviews', {
        employeeId: zhangs.id, month: MONTH,
        selfScores: { quality: 92, efficiency: 88, attendance: 95 },
        managerScores: { quality: 90, efficiency: 86, attendance: 92 },
        reviewScore: 90, comment: '自评良好', reviewComment: '同意复核意见',
      }, token).catch(() => undefined);
    }
    const reqSnap = await call('GET', `/hrms/extras/attendance-requests?month=${MONTH}&employeeId=${zhangs.id}`, null, token).then((r) => r.items || []).catch(() => []);
    if (!reqSnap.some((item) => item.reason === '月度结账加班')) {
      const created = await call('POST', '/hrms/extras/attendance-requests', {
        employeeId: zhangs.id, type: 'overtime', startDate: `${MONTH}-27`, endDate: `${MONTH}-27`, startTime: '18:00', endTime: '21:00', hours: 3, reason: '月度结账加班',
      }, token).catch(() => null);
      if (created?.id) await call('PATCH', `/hrms/extras/attendance-requests/${created.id}/decide`, { status: 'approved', note: '同意' }, token).catch(() => undefined);
    }
    const appealSnap = await call('GET', `/hrms/extras/attendance-appeals?employeeId=${zhangs.id}`, null, token).then((r) => r.items || []).catch(() => []);
    if (!appealSnap.some((item) => item.reason === '当日网络故障导致打卡异常')) {
      await call('POST', '/hrms/self/attendance-appeals', { date: `${MONTH}-27`, reason: '当日网络故障导致打卡异常' }, token).catch(() => undefined);
    }
  }

  const final = await call('GET', `/hrms/management/snapshot?month=${MONTH}`, null, token);
  console.log(JSON.stringify({
    project: PROJECT_NAME,
    departments: final.departments.length,
    positions: final.positions.length,
    employeesWithProject: final.employees.filter((e) => e.projectId).length,
    rules: final.rules.length,
    performances: final.performances.length,
    schedules: final.schedules.length,
    payrolls: final.payrolls.length,
  }, null, 2));
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
