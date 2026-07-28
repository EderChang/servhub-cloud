import {
  Injectable,
  Logger,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { fromJsonString } from '../../common/utils';
import { Workbook } from 'exceljs';
import dayjs from 'dayjs';
import { BiDataService } from './bi-data.service';

type ExportFormat = 'xlsx' | 'csv' | 'json' | 'html';

interface ExportResult {
  filename: string;
  content: Buffer | string;
  mimeType: string;
}

interface ExportFilter {
  field?: string;
  operator?: string;
  value?: unknown;
}

@Injectable()
export class BiExportService {
  private readonly logger = new Logger(BiExportService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly biDataService: BiDataService,
  ) {}

  async exportData(
    shopId: string,
    dashboardType: string,
    format: ExportFormat = 'xlsx',
    customHeaders?: string[],
    startDate?: string,
    endDate?: string,
    filters?: ExportFilter[],
  ): Promise<ExportResult> {
    if (!shopId) {
      throw new BadRequestException('缺少 shopId 参数');
    }
    if (!dashboardType) {
      throw new BadRequestException('缺少 dashboardType 参数');
    }

    const shop = await this.prisma.biShop.findUnique({
      where: { id: shopId },
      select: { id: true, name: true },
    });
    if (!shop) {
      throw new NotFoundException('店铺不存在');
    }

    const datasets = await this.prisma.biDataset.findMany({
      where: { shopId, dashboardType, status: 'completed' },
      select: { id: true, name: true },
    });

    if (datasets.length === 0) {
      throw new NotFoundException('没有可用的数据集');
    }

    const datasetIds = datasets.map((d) => d.id);

    const start = startDate ? dayjs(startDate).startOf('day').toDate() : null;
    const end = endDate ? dayjs(endDate).endOf('day').toDate() : null;

    const where: any = { datasetId: { in: datasetIds } };
    if (start) where.recordDate = { ...(where.recordDate ?? {}), gte: start };
    if (end) where.recordDate = { ...(where.recordDate ?? {}), lte: end };

    const records = await this.prisma.biDataRecord.findMany({
      where,
      orderBy: { recordDate: 'desc' },
    });

    const parsedRecords = records.map((r) => ({
      id: r.id,
      recordDate: dayjs(r.recordDate).format('YYYY-MM-DD'),
      subjectKey: r.subjectKey,
      subjectName: r.subjectName,
      groupKey: r.groupKey,
      ...fromJsonString<Record<string, unknown>>(r.data, {}),
    }));

    const filteredRecords = this.applyFilters(parsedRecords, filters);

    if (filteredRecords.length === 0) {
      throw new BadRequestException('没有符合条件的数据可导出');
    }

    const allKeys = this.collectKeys(filteredRecords);
    const defaultHeaders = ['recordDate', 'subjectKey', 'subjectName', 'groupKey'];
    const dataHeaders = allKeys.filter(
      (k) => !defaultHeaders.includes(k) && k !== 'id',
    );
    const headers = customHeaders?.length
      ? customHeaders
      : [...defaultHeaders.filter((h) => allKeys.includes(h) || h === 'recordDate'), ...dataHeaders];

    const timestamp = dayjs().format('YYYYMMDD_HHmmss');
    const filename = `bi_${dashboardType}_${timestamp}.${format}`;

    switch (format) {
      case 'xlsx':
        return {
          filename,
          content: await this.exportToXlsx(filteredRecords, headers),
          mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        };
      case 'csv':
        return {
          filename,
          content: this.exportToCsv(filteredRecords, headers),
          mimeType: 'text/csv; charset=utf-8',
        };
      case 'json':
        return {
          filename,
          content: JSON.stringify(filteredRecords, null, 2),
          mimeType: 'application/json',
        };
      case 'html':
        return {
          filename,
          content: this.exportToHtml(filteredRecords, headers, `数据导出 - ${dashboardType}`),
          mimeType: 'text/html; charset=utf-8',
        };
      default:
        throw new BadRequestException(`不支持的导出格式: ${format}`);
    }
  }

  async exportDashboardSnapshot(
    shopId: string,
    dashboardType: string,
    layoutId?: string,
    startDate?: string,
    endDate?: string,
  ): Promise<ExportResult> {
    if (!shopId) {
      throw new BadRequestException('缺少 shopId 参数');
    }
    if (!dashboardType) {
      throw new BadRequestException('缺少 dashboardType 参数');
    }

    const shop = await this.prisma.biShop.findUnique({
      where: { id: shopId },
      select: { id: true, name: true },
    });
    if (!shop) {
      throw new NotFoundException('店铺不存在');
    }

    const periodType = 'daily';
    const kpiResult = await this.biDataService.getKpiSummary(
      shopId,
      dashboardType,
      [],
      periodType as any,
      startDate,
      endDate,
    );

    const metricEntries = Object.entries(kpiResult.metrics);
    const mainMetrics = metricEntries.slice(0, 8);

    const trendMetrics = metricEntries.slice(0, 3).map(([key]) => key);
    const trendResults = await Promise.all(
      trendMetrics.map((metric) =>
        this.biDataService.getTrendData(
          shopId,
          dashboardType,
          metric,
          null,
          periodType as any,
          startDate,
          endDate,
        ),
      ),
    );

    const subjectResult = await this.biDataService.getSubjectList(
      shopId,
      dashboardType,
      'totalCount',
      'desc',
      10,
      0,
      startDate,
      endDate,
    );

    const anomalyResult = await this.biDataService.getAnomalies(
      shopId,
      dashboardType,
      25,
      startDate,
      endDate,
    );

    const metaResult = await this.biDataService.getDashboardMeta(shopId, dashboardType);

    const html = this.generateDashboardHtml({
      shopName: shop.name,
      dashboardType,
      periodType: kpiResult.periodType,
      dateRange: {
        start: startDate ?? metaResult.dateRange.start,
        end: endDate ?? metaResult.dateRange.end,
      },
      kpiMetrics: mainMetrics,
      trendCharts: trendResults,
      subjectList: subjectResult.items,
      anomalies: anomalyResult.anomalies.slice(0, 10),
      generatedAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
    });

    const timestamp = dayjs().format('YYYYMMDD_HHmmss');
    const filename = `dashboard_${dashboardType}_${timestamp}.html`;

    return {
      filename,
      content: html,
      mimeType: 'text/html; charset=utf-8',
    };
  }

  private applyFilters(
    records: Array<Record<string, unknown>>,
    filters?: ExportFilter[],
  ): Array<Record<string, unknown>> {
    if (!filters || filters.length === 0) {
      return records;
    }

    return records.filter((record) => {
      return filters.every((filter) => {
        if (!filter.field) return true;
        const value = record[filter.field];
        return this.matchFilter(value, filter.operator, filter.value);
      });
    });
  }

  private matchFilter(value: unknown, operator?: string, filterValue?: unknown): boolean {
    switch (operator) {
      case 'equals':
        return String(value) === String(filterValue);
      case 'notEqual':
        return String(value) !== String(filterValue);
      case 'contains':
        return String(value).includes(String(filterValue));
      case 'greaterThan':
        return Number(value) > Number(filterValue);
      case 'lessThan':
        return Number(value) < Number(filterValue);
      case 'greaterThanOrEqual':
        return Number(value) >= Number(filterValue);
      case 'lessThanOrEqual':
        return Number(value) <= Number(filterValue);
      case 'isEmpty':
        return value == null || value === '';
      case 'isNotEmpty':
        return value != null && value !== '';
      default:
        return true;
    }
  }

  private collectKeys(records: Array<Record<string, unknown>>): string[] {
    const keySet = new Set<string>();
    const defaultOrder = ['recordDate', 'subjectKey', 'subjectName', 'groupKey'];
    for (const record of records) {
      for (const key of Object.keys(record)) {
        if (key !== 'id') {
          keySet.add(key);
        }
      }
    }
    const ordered: string[] = [];
    for (const key of defaultOrder) {
      if (keySet.has(key)) {
        ordered.push(key);
        keySet.delete(key);
      }
    }
    return [...ordered, ...Array.from(keySet)];
  }

  private async exportToXlsx(
    records: Array<Record<string, unknown>>,
    headers: string[],
  ): Promise<Buffer> {
    const workbook = new Workbook();
    const worksheet = workbook.addWorksheet('数据');

    worksheet.columns = headers.map((header) => ({
      header,
      key: header,
      width: Math.max(12, Math.min(30, header.length * 2)),
    }));

    for (const record of records) {
      const row: Record<string, unknown> = {};
      for (const header of headers) {
        const val = record[header];
        if (val == null) {
          row[header] = '';
        } else if (typeof val === 'object') {
          row[header] = JSON.stringify(val);
        } else {
          row[header] = val;
        }
      }
      worksheet.addRow(row);
    }

    worksheet.getRow(1).font = { bold: true };
    worksheet.getRow(1).fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFE8EEF7' },
    };

    const buffer = await workbook.xlsx.writeBuffer();
    return Buffer.from(buffer as ArrayBuffer);
  }

  private exportToCsv(
    records: Array<Record<string, unknown>>,
    headers: string[],
  ): string {
    const escapeCsv = (val: unknown): string => {
      if (val == null) return '';
      const str = String(val);
      if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };

    const headerRow = headers.map(escapeCsv).join(',');
    const dataRows = records.map((record) =>
      headers.map((h) => escapeCsv(record[h])).join(','),
    );

    const bom = '\uFEFF';
    return bom + [headerRow, ...dataRows].join('\n');
  }

  private exportToHtml(
    records: Array<Record<string, unknown>>,
    headers: string[],
    title: string,
  ): string {
    const rowsHtml = records
      .map((record, idx) => {
        const cells = headers
          .map((h) => {
            const val = record[h];
            const displayVal = val == null ? '' : String(val);
            return `<td>${this.escapeHtml(displayVal)}</td>`;
          })
          .join('');
        return `<tr class="${idx % 2 === 0 ? 'even' : 'odd'}">${cells}</tr>`;
      })
      .join('');

    const headerHtml = headers
      .map((h) => `<th>${this.escapeHtml(h)}</th>`)
      .join('');

    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${this.escapeHtml(title)}</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif;
      background: #f5f7fa;
      padding: 24px;
      color: #1f2937;
    }
    .container {
      max-width: 1200px;
      margin: 0 auto;
      background: #fff;
      border-radius: 12px;
      box-shadow: 0 1px 3px rgba(0,0,0,0.08);
      overflow: hidden;
    }
    .header {
      padding: 20px 24px;
      border-bottom: 1px solid #e5e7eb;
      background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
      color: #fff;
    }
    .header h1 { font-size: 20px; font-weight: 600; }
    .header .meta { margin-top: 6px; font-size: 13px; opacity: 0.9; }
    .table-wrap { overflow-x: auto; padding: 16px; }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 13px;
    }
    th, td {
      padding: 10px 14px;
      text-align: left;
      border-bottom: 1px solid #e5e7eb;
      white-space: nowrap;
    }
    th {
      background: #f9fafb;
      font-weight: 600;
      color: #374151;
      position: sticky;
      top: 0;
    }
    tr.even { background: #f9fafb; }
    tr:hover { background: #eff6ff; }
    .footer {
      padding: 12px 24px;
      font-size: 12px;
      color: #6b7280;
      border-top: 1px solid #e5e7eb;
      text-align: right;
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>${this.escapeHtml(title)}</h1>
      <div class="meta">共 ${records.length} 条记录</div>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr>${headerHtml}</tr></thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
    <div class="footer">生成时间: ${dayjs().format('YYYY-MM-DD HH:mm:ss')}</div>
  </div>
</body>
</html>`;
  }

  private generateDashboardHtml(data: {
    shopName: string;
    dashboardType: string;
    periodType: string;
    dateRange: { start: string; end: string };
    kpiMetrics: Array<[string, { sum: number; changePercent: number | null; avg: number; max: number; min: number }]>;
    trendCharts: Array<{ periodType: string; metricField: string; categories: string[]; series: Array<{ name: string; data: number[] }> }>;
    subjectList: Array<{ subjectKey: string | null; subjectName: string | null; totalCount: number; metrics: Record<string, number> }>;
    anomalies: Array<{ date: string; field: string; currentValue: number; previousValue: number; changePercent: number; direction: 'up' | 'down' }>;
    generatedAt: string;
  }): string {
    const kpiCards = data.kpiMetrics
      .map(([name, metrics]) => {
        const isPositive = (metrics.changePercent ?? 0) >= 0;
        const changeColor = isPositive ? '#10b981' : '#ef4444';
        const changeIcon = isPositive ? '↑' : '↓';
        const changeText = metrics.changePercent != null
          ? `${changeIcon} ${metrics.changePercent.toFixed(1)}%`
          : '—';
        return `
          <div class="kpi-card">
            <div class="kpi-label">${this.escapeHtml(name)}</div>
            <div class="kpi-value">${this.formatNumber(metrics.sum)}</div>
            <div class="kpi-change" style="color: ${changeColor}">${changeText} 环比</div>
            <div class="kpi-sub">
              <span>均值: ${this.formatNumber(metrics.avg)}</span>
              <span>最大: ${this.formatNumber(metrics.max)}</span>
            </div>
          </div>`;
      })
      .join('');

    const trendSections = data.trendCharts
      .map((chart) => {
        const series = chart.series[0];
        if (!series || chart.categories.length === 0) {
          return `
            <div class="chart-card">
              <div class="chart-title">${this.escapeHtml(chart.metricField)} 趋势</div>
              <div class="empty-state">当前周期暂无数据</div>
            </div>`;
        }
        const maxVal = Math.max(...series.data, 1);
        const bars = chart.categories
          .map((cat, i) => {
            const val = series.data[i] ?? 0;
            const height = (val / maxVal) * 100;
            return `
              <div class="bar-col">
                <div class="bar" style="height: ${Math.max(height, 2)}%" title="${cat}: ${this.formatNumber(val)}"></div>
                <div class="bar-label">${cat.slice(5)}</div>
              </div>`;
          })
          .join('');
        return `
          <div class="chart-card">
            <div class="chart-title">${this.escapeHtml(chart.metricField)} 趋势</div>
            <div class="chart-area">
              <div class="bar-chart">${bars}</div>
            </div>
          </div>`;
      })
      .join('');

    const subjectRows = data.subjectList
      .map((item, idx) => {
        const metricsHtml = Object.entries(item.metrics)
          .slice(0, 3)
          .map(([k, v]) => `<span class="metric-tag">${this.escapeHtml(k)}: ${this.formatNumber(v)}</span>`)
          .join('');
        return `
          <tr class="${idx % 2 === 0 ? 'even' : 'odd'}">
            <td>${idx + 1}</td>
            <td>${this.escapeHtml(item.subjectName ?? item.subjectKey ?? '未命名')}</td>
            <td>${item.totalCount}</td>
            <td>${metricsHtml}</td>
          </tr>`;
      })
      .join('');

    const anomalyRows = data.anomalies
      .map((a) => {
        const dirColor = a.direction === 'up' ? '#ef4444' : '#10b981';
        const dirLabel = a.direction === 'up' ? '上升' : '下降';
        return `
          <tr>
            <td>${a.date}</td>
            <td>${this.escapeHtml(a.field)}</td>
            <td>${this.formatNumber(a.previousValue)} → ${this.formatNumber(a.currentValue)}</td>
            <td style="color: ${dirColor}; font-weight: 600">${dirLabel} ${Math.abs(a.changePercent).toFixed(1)}%</td>
          </tr>`;
      })
      .join('');

    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>BI 看板快照 - ${this.escapeHtml(data.shopName)}</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif;
      background: #f0f2f5;
      padding: 20px;
      color: #1f2937;
    }
    .dashboard {
      max-width: 1400px;
      margin: 0 auto;
    }
    .dash-header {
      background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
      color: #fff;
      padding: 28px 32px;
      border-radius: 12px;
      margin-bottom: 20px;
    }
    .dash-header h1 { font-size: 24px; font-weight: 600; }
    .dash-header .sub { margin-top: 8px; font-size: 14px; opacity: 0.9; }
    .section-title {
      font-size: 16px;
      font-weight: 600;
      margin: 24px 0 12px;
      color: #374151;
      padding-left: 12px;
      border-left: 4px solid #667eea;
    }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
      gap: 16px;
    }
    .kpi-card {
      background: #fff;
      border-radius: 10px;
      padding: 18px 20px;
      box-shadow: 0 1px 3px rgba(0,0,0,0.06);
      transition: transform 0.2s;
    }
    .kpi-card:hover { transform: translateY(-2px); box-shadow: 0 4px 12px rgba(0,0,0,0.08); }
    .kpi-label { font-size: 13px; color: #6b7280; margin-bottom: 8px; }
    .kpi-value { font-size: 28px; font-weight: 700; color: #111827; }
    .kpi-change { font-size: 12px; margin-top: 6px; font-weight: 500; }
    .kpi-sub { margin-top: 10px; display: flex; gap: 12px; font-size: 11px; color: #9ca3af; }
    .chart-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(400px, 1fr));
      gap: 16px;
    }
    .chart-card {
      background: #fff;
      border-radius: 10px;
      padding: 20px;
      box-shadow: 0 1px 3px rgba(0,0,0,0.06);
    }
    .chart-title { font-size: 15px; font-weight: 600; margin-bottom: 16px; color: #374151; }
    .chart-area { height: 220px; }
    .bar-chart {
      display: flex;
      align-items: flex-end;
      height: 100%;
      gap: 6px;
      padding-bottom: 24px;
      position: relative;
    }
    .bar-col {
      flex: 1;
      display: flex;
      flex-direction: column;
      align-items: center;
      height: 100%;
      justify-content: flex-end;
    }
    .bar {
      width: 100%;
      background: linear-gradient(180deg, #667eea 0%, #764ba2 100%);
      border-radius: 4px 4px 0 0;
      min-height: 2px;
      transition: height 0.3s;
    }
    .bar-label {
      margin-top: 6px;
      font-size: 10px;
      color: #9ca3af;
      white-space: nowrap;
    }
    .table-card {
      background: #fff;
      border-radius: 10px;
      box-shadow: 0 1px 3px rgba(0,0,0,0.06);
      overflow: hidden;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 13px;
    }
    th, td {
      padding: 12px 16px;
      text-align: left;
      border-bottom: 1px solid #e5e7eb;
    }
    th {
      background: #f9fafb;
      font-weight: 600;
      color: #374151;
    }
    tr.even { background: #f9fafb; }
    tr:hover { background: #eff6ff; }
    .metric-tag {
      display: inline-block;
      padding: 2px 8px;
      margin-right: 6px;
      background: #eef2ff;
      color: #4f46e5;
      border-radius: 4px;
      font-size: 12px;
    }
    .footer {
      margin-top: 24px;
      text-align: center;
      font-size: 12px;
      color: #9ca3af;
    }
    @media (max-width: 768px) {
      .kpi-grid { grid-template-columns: repeat(2, 1fr); }
      .chart-grid { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body>
  <div class="dashboard">
    <div class="dash-header">
      <h1>${this.escapeHtml(data.shopName)} · BI 看板</h1>
      <div class="sub">
        看板类型: ${this.escapeHtml(data.dashboardType)} 
        &nbsp;|&nbsp; 周期: ${data.dateRange.start} ~ ${data.dateRange.end}
        &nbsp;|&nbsp; 周期类型: ${data.periodType}
      </div>
    </div>

    <div class="section-title">核心指标</div>
    <div class="kpi-grid">${kpiCards}</div>

    <div class="section-title">趋势分析</div>
    <div class="chart-grid">${trendSections}</div>

    <div class="section-title">主体排行 TOP 10</div>
    <div class="table-card">
      <table>
        <thead>
          <tr>
            <th>排名</th>
            <th>主体名称</th>
            <th>记录数</th>
            <th>指标值</th>
          </tr>
        </thead>
        <tbody>${subjectRows || '<tr><td colspan="4" style="text-align:center;color:#9ca3af;padding:24px">暂无数据</td></tr>'}</tbody>
      </table>
    </div>

    <div class="section-title">异常检测</div>
    <div class="table-card">
      <table>
        <thead>
          <tr>
            <th>日期</th>
            <th>指标</th>
            <th>变化</th>
            <th>幅度</th>
          </tr>
        </thead>
        <tbody>${anomalyRows || '<tr><td colspan="4" style="text-align:center;color:#9ca3af;padding:24px">暂无异常</td></tr>'}</tbody>
      </table>
    </div>

    <div class="footer">
      本报告由 BI 系统自动生成 · 生成时间: ${data.generatedAt}
    </div>
  </div>
</body>
</html>`;
  }

  private formatNumber(val: number): string {
    if (val == null || isNaN(val)) return '0';
    if (Math.abs(val) >= 100000000) {
      return (val / 100000000).toFixed(2) + '亿';
    }
    if (Math.abs(val) >= 10000) {
      return (val / 10000).toFixed(2) + '万';
    }
    if (Math.abs(val) >= 1000) {
      return val.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
    }
    if (Number.isInteger(val)) {
      return String(val);
    }
    return val.toFixed(2);
  }

  private escapeHtml(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
}
