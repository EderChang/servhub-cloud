import { z } from 'zod';

const text = z.string().trim().min(1).max(150);
export const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
export const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, '日期无效');
const money = z.number().finite().min(0).max(100000000);
const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, '时间格式必须为 HH:mm');
const coverageDaysSchema = z.string().refine(value => {
  const days = value.split(',').map(item => item.trim()).filter(Boolean);
  return days.length > 0 && days.length <= 7 && days.every(item => /^[0-6]$/.test(item)) && new Set(days).size === days.length;
}, '覆盖星期必须为 0-6（0=周日）的逗号分隔组合');
const coverageModeSchema = z.enum(['custom', 'all', 'rest1', 'rest2']).default('custom');
const coverageRestDaysSchema = z.string().refine(value => {
  const days = value.split(',').map(item => item.trim()).filter(Boolean);
  return days.length > 0 && days.length <= 2 && days.every(item => /^[0-6]$/.test(item)) && new Set(days).size === days.length;
}, '休息日必须为 0-6（0=周日）且最多 2 天').nullable().optional();
export const projectSchema = z.object({
  name: text, shortName: z.string().max(40).default(''), customer: z.string().max(150).default(''),
  type: z.string().max(40).default('service'), startDate: dateSchema.nullable().optional(),
  status: z.enum(['active', 'paused', 'completed']).default('active'),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#1677ff'), description: z.string().max(2000).default(''),
  restRule: z.enum(['6work1rest', '5work2rest']).default('6work1rest'), noLateToEarly: z.boolean().default(true),
  dailyHours: z.number().min(1).max(24).default(8), budgetHours: money.default(0),
  minimumPerShift: z.number().int().min(0).max(10000).default(0),
  // 每日覆盖服务时间要求：自动生成/手动排班时当天在班班次必须覆盖该窗口；均为空表示不校验
  coverageStartTime: timeSchema.nullable().optional(),
  coverageEndTime: timeSchema.nullable().optional(),
  coverageDays: coverageDaysSchema.default('1,2,3,4,5'),
  coverageMode: coverageModeSchema,
  // 兼容旧数据保留该字段；休息日不再由项目指定（六休一/五休二由排班轮休）
  coverageRestDays: coverageRestDaysSchema,
}).refine(value => Boolean(value.coverageStartTime) === Boolean(value.coverageEndTime), '覆盖开始与结束时间必须同时填写');
export const departmentSchema = z.object({ name: text, managerId: text.nullable().optional(), parentId: text.nullable().optional(), headcount: z.number().int().min(0).max(10000).default(0), sortOrder: z.number().int().min(0).default(0) });
export const positionSchema = z.object({ name: text, level: z.number().int().min(1).default(1), baseSalary: money.default(0), description: z.string().max(2000).default('') });
export const employeeSchema = z.object({
  // employeeNo 必须允许 null：库里存在工号为 null 的历史员工，编辑表单会把 null 原样提交，
  // 只写 optional() 会直接报「Expected string, received null」导致整条记录存不进去
  name: text, employeeNo: z.string().trim().max(50).nullable().optional(), gender: z.enum(['male', 'female', 'unknown']).default('unknown'),
  phone: z.string().max(30).nullable().optional(), email: z.union([z.string().email(), z.literal('')]).nullable().optional(),
  projectId: text.nullable().optional(), departmentId: text.nullable().optional(), positionId: text.nullable().optional(),
  // 关联系统账号：人员与用户匹配的核心字段，留空时按工号自动开通/关联
  userId: z.string().trim().max(64).nullable().optional(),
  hireDate: dateSchema.nullable().optional(), shiftPreferences: z.array(text).max(20).default([]), isActive: z.boolean().default(true),
  // 人员类型：内部员工走账号绑定与门户打卡，外包员工仅建档排班
  employmentType: z.enum(['internal', 'outsourced']).default('internal'),
});
// 班次可归属具体项目，也允许 projectId 为空作为「公共班次」供任意项目排班回退使用
export const shiftSchema = z.object({
  projectId: text.nullable().optional(), name: text,
  startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), endTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/), isRest: z.boolean().default(false),
  breakMinutes: z.number().int().min(0).max(480).default(0), isActive: z.boolean().default(true),
});
export const payrollSchema = z.object({ baseSalary: money, overtime: money, bonus: money, deduction: money, insurance: money, tax: money });
export const ruleSchema = z.object({
  projectId: text, month: monthSchema, indicators: z.array(z.object({ key: text, name: text, weight: z.number().min(0).max(100) })).min(1).max(30),
  bonusBase: money, coefficient: z.number().min(0).max(100), workingDays: z.number().int().min(1).max(31),
}).refine(value => Math.abs(value.indicators.reduce((sum, item) => sum + item.weight, 0) - 100) < 0.0001, '权重合计必须为 100%')
  .refine(value => new Set(value.indicators.map(item => item.key)).size === value.indicators.length, '指标 key 不可重复');
export const leaveSchema = z.object({ employeeId: text, type: z.enum(['annual', 'sick', 'personal']), startDate: dateSchema, endDate: dateSchema, reason: z.string().trim().min(1).max(2000) }).refine(value => value.endDate >= value.startDate, '结束日期不得早于开始日期');
export const settingSchema = z.object({
  companyName: text, workTime: z.string().max(150), graceMinutes: z.number().int().min(0).max(120), lateThreshold: z.number().int().min(0).max(240),
  latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180), radius: z.number().min(50).max(5000), requireLocation: z.boolean(),
  // 打卡是否需要上传截图：默认 true（与历史行为一致），false 时可无截图打卡
  requireClockImage: z.boolean().default(true),
  insuranceRate: z.number().min(0).max(1), taxRate: z.number().min(0).max(1), taxAllowance: money,
});
export const filterSchema = z.object({ month: monthSchema.optional(), projectId: text.optional(), departmentId: text.optional(), search: z.string().max(150).optional(), status: z.string().max(30).optional(), section: z.string().max(30).optional() });
