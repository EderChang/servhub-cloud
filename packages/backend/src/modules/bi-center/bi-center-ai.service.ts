import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { BiCenterQueryService } from './bi-center-query.service';
import { TrainingLlmService } from '../training/training-llm.service';

/** 本地数值展示：整数千分位，小数保留两位 */
function formatNumberLike(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const abs = Math.abs(value);
  const digits = Number.isInteger(value) ? 0 : abs < 10 ? 2 : 1;
  return value.toLocaleString('zh-CN', { minimumFractionDigits: 0, maximumFractionDigits: digits });
}

export interface AiInsightInput {
  tableId?: string;
  question?: string;
}

export interface AiInsightResult {
  answer: string;
  /** llm = 大模型生成，local = 未配置/调用失败时的本地统计摘要 */
  source: 'llm' | 'local';
  model?: string;
  notice?: string;
  tableName: string;
  tookMs: number;
  generatedAt: string;
}

const DEFAULT_QUESTION = '请用 3-5 条要点概括这份数据的核心情况，并指出值得关注的趋势或异常。';
/** 送给模型的样例行上限 */
const SAMPLE_ROWS_FOR_LLM = 40;

@Injectable()
export class BiCenterAiService {
  private readonly logger = new Logger(BiCenterAiService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly queryService: BiCenterQueryService,
    private readonly llmService: TrainingLlmService,
  ) {}

  async generate(input: AiInsightInput): Promise<AiInsightResult> {
    const started = Date.now();
    const tableId = String(input?.tableId ?? '').trim();
    if (!tableId) throw new BadRequestException('请选择用于分析的数据集');
    const table = await this.prisma.biTable.findUnique({ where: { id: tableId } });
    if (!table) throw new NotFoundException('数据集不存在或已被删除');
    const question = String(input?.question ?? '').trim().slice(0, 500) || DEFAULT_QUESTION;
    const fields = await this.prisma.biTableField.findMany({
      where: { tableId },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    if (fields.length === 0) throw new BadRequestException('数据集暂无可用字段');

    // 取一份明细样本用于本地统计与提供给模型的上下文
    const selected = fields.filter((field) => field.visible).slice(0, 12);
    const sampleResult = await this.queryService.runQuery({
      tableId,
      detail: true,
      dimensions: selected.map((field) => ({ field: field.name })),
      limit: 500,
    });
    const rows = sampleResult.rows;
    const columns = sampleResult.columns;
    const columnFields = columns.map((column, index) => ({
      key: column.key,
      label: column.label,
      dataType: column.dataType,
      role: selected[index]?.role ?? column.kind,
      name: selected[index]?.name ?? column.field ?? column.key,
    }));
    const stats = this.buildLocalInsights(rows, columnFields, question, table.name);

    const promptPayload = this.buildPrompt(table.name, table.rowCount, safeFields(columnFields), rows.slice(0, SAMPLE_ROWS_FOR_LLM), stats, question);
    try {
      const systemPrompt = await this.llmService.getPrompt('bi_insight');
      const res = await this.llmService.chat(
        [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: promptPayload },
        ],
        900,
      );
      return {
        answer: String(res.content ?? '').trim(),
        source: 'llm',
        model: res.model,
        tableName: table.name,
        tookMs: Date.now() - started,
        generatedAt: new Date().toISOString(),
      };
    } catch (error) {
      const reason = (error as Error)?.message || '模型服务不可用';
      this.logger.warn(`AI 摘要降级为本地统计：${reason.slice(0, 200)}`);
      return {
        answer: stats,
        source: 'local',
        notice: `未调用大模型（${reason.slice(0, 80)}），已返回本地统计摘要`,
        tableName: table.name,
        tookMs: Date.now() - started,
        generatedAt: new Date().toISOString(),
      };
    }
  }

  private buildPrompt(
    tableName: string,
    totalRows: number,
    fields: Array<{ name: string; label: string; dataType: string; role: string }>,
    sampleRows: Array<Record<string, any>>,
    localSummary: string,
    question: string,
  ): string {
    const schema = fields.map((field) => `${field.label}(${field.name}) ${field.dataType}/${field.role === 'measure' ? '指标' : '维度'}`).join('；');
    const sampleText = JSON.stringify(sampleRows).slice(0, 6000);
    return [
      `数据集：${tableName}，共 ${totalRows} 行。`,
      `字段：${schema}`,
      `预先计算出的本地统计摘要：\n${localSummary}`,
      `样例数据（JSON，最多 ${SAMPLE_ROWS_FOR_LLM} 行）：${sampleText}`,
      `用户问题：${question}`,
      '回答要求：3-6 条要点，每条不超过 80 字；先给结论再给依据；若数据不足以回答，请明确说明。',
    ].join('\n\n');
  }

  /** 本地统计摘要：不依赖大模型也能给出可用的数据洞察 */
  private buildLocalInsights(
    rows: Array<Record<string, any>>,
    columns: Array<{ key: string; label: string; dataType: string; role: string; name: string }>,
    question: string,
    tableName: string,
  ): string {
    const lines: string[] = [];
    const measureCols = columns.filter((col) => col.dataType === 'number');
    const dimCols = columns.filter((col) => col.dataType !== 'number');
    lines.push(`· 数据集「${tableName}」共 ${formatNumberLike(rows.length)} 行样本（${columns.length} 个字段），其中数值字段 ${measureCols.length} 个、分类/日期字段 ${dimCols.length} 个。`);

    const byMeasure = measureCols.slice(0, 3).map((col) => {
      const values = rows
        .map((row) => row[col.key])
        .filter((value) => value !== null && value !== undefined && value !== '')
        .map((value) => Number(value))
        .filter((value) => Number.isFinite(value));
      if (values.length === 0) return null;
      const sum = values.reduce((acc, value) => acc + value, 0);
      const avg = sum / values.length;
      const max = Math.max(...values);
      const min = Math.min(...values);
      return { col, sum, avg, max, min, count: values.length };
    }).filter(Boolean) as Array<{ col: { key: string; label: string }; sum: number; avg: number; max: number; min: number; count: number }>;

    for (const item of byMeasure.slice(0, 3)) {
      lines.push(`· ${item.col.label}：合计 ${formatNumberLike(item.sum)}，平均 ${formatNumberLike(item.avg)}，最高 ${formatNumberLike(item.max)}，最低 ${formatNumberLike(item.min)}。`);
    }

    // 维度分布：取第一个有意义（非全唯一）的分类字段展示前 3 名占比
    for (const dim of dimCols.slice(0, 2)) {
      const counts = new Map<string, number>();
      for (const row of rows) {
        const raw = row[dim.key];
        const key = raw === null || raw === undefined || raw === '' ? '（空）' : String(raw);
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      const total = rows.length || 1;
      const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
      if (top.length <= 1) continue;
      lines.push(`· ${dim.label} 分布 Top${top.length}：${top.map(([name, count]) => `${name} ${((count / total) * 100).toFixed(1)}%`).join('、')}。`);
    }

    // 日期字段趋势（按 YYYY-MM 聚合第一个数值字段）
    const dateCol = dimCols.find((col) => /date|time|日期|时间/i.test(`${col.key} ${col.label} ${col.dataType}`) || col.dataType === 'date');
    if (dateCol && byMeasure.length > 0) {
      const measureKey = byMeasure[0].col.key;
      const monthly = new Map<string, number>();
      for (const row of rows) {
        const text = String(row[dateCol.key] ?? '');
        const match = text.match(/(\d{4})[-/年](\d{1,2})/);
        if (!match) continue;
        const month = `${match[1]}-${match[2].padStart(2, '0')}`;
        const num = Number(row[measureKey]);
        if (!Number.isFinite(num)) continue;
        monthly.set(month, (monthly.get(month) ?? 0) + num);
      }
      if (monthly.size >= 2) {
        const ordered = [...monthly.entries()].sort((a, b) => a[0].localeCompare(b[0]));
        const first = ordered[0];
        const last = ordered[ordered.length - 1];
        const change = first[1] !== 0 ? ((last[1] - first[1]) / Math.abs(first[1])) * 100 : null;
        lines.push(`· 趋势：${byMeasure[0].col.label} 在 ${first[0]} 为 ${formatNumberLike(first[1])}，${last[0]} 为 ${formatNumberLike(last[1])}${change === null ? '' : `（变化 ${change >= 0 ? '+' : ''}${change.toFixed(1)}%）`}。`);
      }
    }

    lines.push(`· 针对问题「${question.slice(0, 60)}」：以上为基于样本行的自动统计，如需更深入的归因分析，请在「系统设置 → AI 设置」中配置大模型后重试。`);
    return lines.join('\n');
  }
}

/** 避免非 ASCII 字段名影响模型提示可读性：整理为纯对象数组 */
function safeFields(fields: Array<{ name: string; label: string; dataType: string; role: string }>) {
  return fields.map((field) => ({
    name: field.name,
    label: field.label,
    dataType: field.dataType,
    role: field.role === 'measure' ? 'measure' : 'dimension',
  }));
}
