import { z } from 'zod';

const text = z.string().trim().min(1).max(150);
export const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
export const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, '日期无效');
const money = z.number().finite().min(0).max(100000000);
export const projectSchema = z.object({
  name: text, shortName: z.string().max(40).default(''), customer: z.string().max(150).default(''),
  type: z.string().max(40).default('service'), startDate: dateSchema.nullable().optional(),
  status: z.enum(['active', 'paused', 'completed']).default('active'),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#1677ff'), description: z.string().max(2000).default(''),
  restRule: z.enum(['6work1rest', '5work2rest']).default('6work1rest'), noLateToEarly: z.boolean().default(true),
  dailyHours: z.number().min(1).max(24).default(8), budgetHours: money.default(0),
  minimumPerShift: z.number().int().min(0).max(10000).default(0),
});
export const departmentSchema = z.object({ name: text, managerId: text.nullable().optional(), sortOrder: z.number().int().min(0).default(0) });
export const positionSchema = z.object({ name: text, level: z.number().int().min(1).default(1), baseSalary: money.default(0), description: z.string().max(2000).default('') });
export const employeeSchema = z.object({
  name: text, employeeNo: z.string().trim().max(50).optional(), gender: z.enum(['male', 'female', 'unknown']).default('unknown'),
  phone: z.string().max(30).nullable().optional(), email: z.union([z.string().email(), z.literal('')]).nullable().optional(),
  projectId: text.nullable().optional(), departmentId: text.nullable().optional(), positionId: text.nullable().optional(),
  hireDate: dateSchema.nullable().optional(), shiftPreferences: z.array(text).max(20).default([]), isActive: z.boolean().default(true),
});
export const shiftSchema = z.object({ projectId: text, name: text, startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), endTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), color: z.string().regex(/^#[0-9a-fA-F]{6}$/), isRest: z.boolean().default(false) });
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
  insuranceRate: z.number().min(0).max(1), taxRate: z.number().min(0).max(1), taxAllowance: money,
});
export const filterSchema = z.object({ month: monthSchema.optional(), projectId: text.optional(), departmentId: text.optional(), search: z.string().max(150).optional(), status: z.string().max(30).optional() });
