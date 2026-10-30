import {
  Injectable,
  Logger,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { fromJsonString, toJsonString, calculatePagination, buildWhereClause } from '../../common/utils';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { loadExcelWorkbook } from '../../common/utils/excel';
import { BiShopService } from './bi-shop.service';
import { normalizeFieldType } from './bi-semantics';
import { biDateKey } from './bi-time';
import dayjs from 'dayjs';
import customParseFormat from 'dayjs/plugin/customParseFormat';

dayjs.extend(customParseFormat);

interface ParsedRecord {
  recordDate: Date | null;
  subjectKey: string | null;
  subjectName: string | null;
  groupKey: string | null;
  data: Record<string, unknown>;
}

interface FieldInfo {
  sourceField: string;
  targetField: string;
  // 细分类型（金额/百分比/日期时间等），统计时通过 normalizeFieldType 归一
  fieldType: string;
  formatHint?: string;
  isRequired?: boolean;
  isDateField?: boolean;
  isSubjectKey?: boolean;
  isSubjectName?: boolean;
  isGroupKey?: boolean;
}

export interface ExternalFieldMapping {
  sourceField: string;
  targetField: string;
  fieldType?: string;
}

export interface ExternalImportOptions {
  apiSourceId: string;
  shopId?: string;
  // 所属项目（HRMS 项目）：上传/同步时选择，店铺维度来自数据里的店铺列
  projectId?: string;
  dashboardType: string;
  datasetName: string;
  sourceType: string;
  sourceName: string;
  rows: Array<Record<string, unknown>>;
  fieldMappings?: ExternalFieldMapping[];
  dateField?: string;
  subjectKeyField?: string;
  subjectNameField?: string;
  groupField?: string;
  userId?: string | null;
}

interface PreviewResult {
  fileName: string;
  totalRows: number;
  previewRows: Array<Record<string, unknown>>;
  fields: FieldInfo[];
  skippedRows: number;
}

interface ExcelHeaderInfo {
  headers: string[];
  dataStartRow: number;
  headerRowCount: number;
}

type ExcelCellPrimitive = string | number | boolean | Date | null;

const SUMMARY_KEYWORDS = [
  '合计', '总计', '小计', '平均', '平均值', '累计', '汇总', '总均值',
  '当日合计', '当周合计', '当月合计', '数据汇总', '全部数据',
  'sum', 'total', 'avg', 'average', 'subtotal', 'grand total', 'summary',
  'mean', 'median', 'max', 'min', '最大', '最小',
  '总平均', '总体平均', '平均花费', '平均成交', '平均点击',
  '总花费', '总成交', '总点击', '总展现', '总订单', '总转化',
  '合计花费', '合计成交', '合计点击', '合计展现',
  '日合计', '周合计', '月合计', '日平均', '周平均', '月平均',
  '合计：', '总计：', '平均：', '小计：',
  '本页合计', '本页总计', '本页小计',
  '整体合计', '整体总计', '整体平均',
  '汇总：', '总计', '小计', '合计', '共',
  '总值', '均值', '总额', '总数', '总体', '整月', '全月', '当月',
];

const DATE_FORMATS = [
  'YYYY-MM-DD',
  'YYYY/MM/DD',
  'YYYY.MM.DD',
  'MM/DD/YYYY',
  'DD/MM/YYYY',
  'MM-DD-YYYY',
  'DD-MM-YYYY',
  'YYYY年MM月DD日',
  'YYYY年MM月DD号',
  'YYYY年M月D日',
  'YYYY年M月DD日',
  'YYYY年MM月D日',
  'MM月DD日',
  'M月D日',
  'YYYY/MM/DD HH:mm:ss',
  'YYYY-MM-DD HH:mm:ss',
  'YYYY.MM.DD HH:mm:ss',
  'YYYY年MM月DD日 HH:mm:ss',
  'YYYY/MM/DD HH:mm',
  'YYYY-MM-DD HH:mm',
];

// 中文数字转阿拉伯数字
const CN_NUM_MAP: Record<string, number> = {
  '零': 0, '〇': 0, '○': 0, '一': 1, '二': 2, '两': 2, '三': 3, '四': 4,
  '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10, '百': 100, '千': 1000, '万': 10000,
};

function cnToNumber(cn: string): number {
  if (!cn) return 0;
  if (/^\d+$/.test(cn)) return parseInt(cn, 10);
  let result = 0;
  let temp = 0;
  let section = 0;
  for (let i = 0; i < cn.length; i++) {
    const char = cn[i];
    const num = CN_NUM_MAP[char];
    if (num === undefined) continue;
    if (num >= 10000) {
      section = (section + temp) * num;
      result += section;
      section = 0;
      temp = 0;
    } else if (num >= 100) {
      temp = temp === 0 ? num : temp * num;
      section += temp;
      temp = 0;
    } else if (num >= 10) {
      if (temp === 0) temp = 1;
      temp *= num;
      section += temp;
      temp = 0;
    } else {
      temp = num;
    }
  }
  return result + section + temp;
}

// 将中文日期字符串转换为阿拉伯数字日期字符串
function normalizeChineseDate(str: string): string {
  if (!str) return str;
  let result = str;
  // 处理 "二〇二四年七月二十六日" 格式
  const cnDateMatch = result.match(/^([〇零一二三四五六七八九十百千万两]+)年([〇零一二三四五六七八九十百千万两]+)月([〇零一二三四五六七八九十百千万两]+)[日号]$/);
  if (cnDateMatch) {
    const year = cnToNumber(cnDateMatch[1]);
    const month = cnToNumber(cnDateMatch[2]);
    const day = cnToNumber(cnDateMatch[3]);
    return `${year}年${month}月${day}日`;
  }
  // 处理 "七月二十六日" 格式（无年份）
  const cnMonthDayMatch = result.match(/^([〇零一二三四五六七八九十百千万两]+)月([〇零一二三四五六七八九十百千万两]+)[日号]$/);
  if (cnMonthDayMatch) {
    const month = cnToNumber(cnMonthDayMatch[1]);
    const day = cnToNumber(cnMonthDayMatch[2]);
    return `${month}月${day}日`;
  }
  return result;
}

const DATE_HEADER_WORDS = [
  'date', 'datetime', 'timestamp', 'recorddate', 'record_date', 'time',
  '日期', '年月日', '时间戳', '日期时间', '时间日期', '时间范围',
  '记录日期', '统计日期', '数据日期', '报表日期', '交易日期', '投放日期',
  '创建日期', '成交日期', '下单日期', '订单日期', '付费日期', '点击日期', '展现日期',
  '业务日期', '生效日期', '失效日期', '结束日期', '开始日期', '起止日期',
  '报告日期', '日期段', '数据日期段', '开始时间', '结束时间', '创建时间',
  '更新时间', '交易时间', '下单时间', '支付时间', '成交时间', '发生时间', '退款时间',
  '发布时间', '生效时间', '失效时间', '完成时间', '发货时间', '入库时间',
  '出库时间', '登录时间',
];

const DURATION_HEADER_WORDS = [
  '平均停留', '停留时间', '响应时间', '耗时', '时长', '用时',
  'duration', 'elapsed', 'dwell', 'staytime', 'response_time',
];

// 业务指标词：电商导出报表常见“指标(时间口径)”列名（如 成交金额(支付时间)、
// 退款订单数(支付时间)、发货用户支付金额(发货时间)），其中“时间/日期”只是统计
// 口径后缀，整列仍是指标，不能被误判为日期字段。
const METRIC_HEADER_WORDS = [
  '金额', '价格', '单价', '数量', '销量', '销售额', '件数',
  '花费', '佣金', '成本', '收入', '支出', '费用', '买家', '卖家',
  '率', '比', '占比', '总额', '总数', '总量', '余额', '客单', '均值', '平均',
  'amount', 'price', 'count', 'quantity', 'qty', 'total', 'sum',
  'fee', 'cost', 'income', 'revenue', 'expense', 'refund', 'rate', 'ratio',
  'avg', 'average', 'gmv', 'uv', 'pv',
];

function isDurationHeader(header: string): boolean {
  const normalized = header.trim().toLowerCase();
  return DURATION_HEADER_WORDS.some((word) => normalized.includes(word));
}

function isMetricHeader(header: string): boolean {
  const normalized = header.trim().toLowerCase();
  // “指标(时间口径)”写法必然带括号（如 成交金额(支付时间)、退款订单数(支付时间)），
  // 括号内的 时间/日期 只是统计口径后缀，整列仍是指标。
  if (normalized.includes('(') || normalized.includes('（')) return true;
  return METRIC_HEADER_WORDS.some((word) => normalized.includes(word));
}

function isDateHeader(header: string): boolean {
  const normalized = header.trim().toLowerCase();
  if (!normalized || isDurationHeader(normalized)) return false;
  // 指标列（金额/数量/率/订单等业务口径）即使带“时间/日期”后缀
  // （如 成交金额(支付时间)、发货用户支付金额(发货时间)）也不是日期字段，
  // 必须优先于 DATE_HEADER_WORDS 的子串匹配，否则会被“发货时间”等词误判。
  if (isMetricHeader(normalized)) return false;
  if (normalized === '时间' || normalized === 'time') return true;
  if (DATE_HEADER_WORDS.some((word) => {
    if (/^[a-z_]+$/.test(word)) {
      return new RegExp(`(^|[^a-z])${word}([^a-z]|$)`, 'i').test(normalized);
    }
    return normalized.includes(word);
  })) return true;
  return /(^|[^a-z])(date|datetime|timestamp|day|month|year)([^a-z]|$)/i.test(normalized);
}

const ALLOWED_DATASET_ORDER_FIELDS = new Set([
  'createdAt',
  'updatedAt',
  'name',
  'rowCount',
  'status',
]);

const DATASET_SEARCH_FIELDS = ['name', 'sourceName'];

const ALLOWED_RECORD_ORDER_FIELDS = new Set([
  'createdAt',
  'recordDate',
  'subjectKey',
  'subjectName',
  'groupKey',
]);

const RECORD_SEARCH_FIELDS = ['subjectKey', 'subjectName', 'groupKey'];

@Injectable()
export class BiUploadService {
  private readonly logger = new Logger(BiUploadService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly biShopService: BiShopService,
  ) {}

  async previewExcel(
    files: Express.Multer.File[],
    shopId: string,
    dashboardType: string,
    projectId?: string,
  ): Promise<{ files: PreviewResult[]; allFields: FieldInfo[] }> {
    if (!files || files.length === 0) {
      throw new BadRequestException('请上传 Excel 文件');
    }
    if (!dashboardType) {
      throw new BadRequestException('缺少 dashboardType 参数');
    }
    if (dashboardType === 'overview') {
      throw new BadRequestException('保留看板标识 overview 不可上传数据');
    }
    // 项目模式：未指定店铺时按项目自动解析承载店铺（店铺维度来自表格里的店铺列）
    const resolvedShopId = await this.resolveUploadShopId(shopId, projectId);

    const fieldMappings = await this.getFieldMappings(resolvedShopId, dashboardType);
    const results: PreviewResult[] = [];
    const allFieldsMap = new Map<string, FieldInfo>();

    for (const file of files) {
      const result = await this.parseExcelPreview(file, fieldMappings);
      results.push(result);

      for (const field of result.fields) {
        if (!allFieldsMap.has(field.targetField)) {
          allFieldsMap.set(field.targetField, field);
        }
      }
    }

    return {
      files: results,
      allFields: Array.from(allFieldsMap.values()),
    };
  }

  async confirmUpload(
    files: Express.Multer.File[],
    shopId: string,
    dashboardType: string,
    datasetName: string,
    fieldMappingsOverride?: FieldInfo[],
    user?: AuthenticatedUser,
    projectId?: string,
  ) {
    if (!files || files.length === 0) {
      throw new BadRequestException('请上传 Excel 文件');
    }
    if (!dashboardType) {
      throw new BadRequestException('缺少 dashboardType 参数');
    }
    if (dashboardType === 'overview') {
      throw new BadRequestException('保留看板标识 overview 不可上传数据');
    }
    if (!datasetName) {
      throw new BadRequestException('缺少数据集名称');
    }

    const resolvedShopId = await this.resolveUploadShopId(shopId, projectId);
    const resolvedProjectId = await this.resolveUploadProjectId(resolvedShopId, projectId);

    const fieldMappings = fieldMappingsOverride?.length
      ? fieldMappingsOverride
      : await this.getFieldMappings(resolvedShopId, dashboardType);

    const allRecords: ParsedRecord[] = [];
    const sourceNames: string[] = [];
    const allDiscoveredFields: Map<string, FieldInfo> = new Map();

    for (const file of files) {
      const { records, skippedRows, fields: discoveredFields } = await this.parseExcelFull(file, fieldMappings);
      allRecords.push(...records);
      sourceNames.push(file.originalname);
      this.logger.log(`文件 ${file.originalname} 解析完成，有效记录 ${records.length} 条，跳过 ${skippedRows} 条`);
      for (const f of discoveredFields) {
        allDiscoveredFields.set(f.sourceField.toLowerCase(), f);
      }
    }

    await this.autoCreateFieldMappings(resolvedShopId, dashboardType, fieldMappings, Array.from(allDiscoveredFields.values()));

    const validRecords = allRecords.filter((record) => this.isValidDate(record.recordDate));
    if (validRecords.length === 0) {
      throw new BadRequestException('未解析到有效数据行');
    }

    return this.prisma.$transaction(async (tx) => {
      const dataset = await tx.biDataset.create({
        data: {
          shopId: resolvedShopId,
          projectId: resolvedProjectId,
          dashboardType,
          name: datasetName,
          sourceType: 'excel',
          sourceName: sourceNames.join(', '),
          rowCount: validRecords.length,
          status: 'completed',
          uploadById: user?.id ?? null,
        },
      });

      const batchSize = 100;
      for (let i = 0; i < validRecords.length; i += batchSize) {
        const batch = validRecords.slice(i, i + batchSize);
        await tx.biDataRecord.createMany({
          data: batch.map((record) => ({
            shopId: resolvedShopId,
            datasetId: dataset.id,
            recordDate: record.recordDate!,
            subjectKey: record.subjectKey,
            subjectName: record.subjectName,
            groupKey: record.groupKey,
            data: toJsonString(record.data),
          })),
        });
      }
      return this.transformDataset(dataset);
    });
  }

  async importExternalRows(options: ExternalImportOptions) {
    if (!options.rows.length) {
      throw new BadRequestException('外部数据源没有返回可同步的数据');
    }

    const resolvedShopId = await this.resolveUploadShopId(options.shopId, options.projectId);
    const resolvedProjectId = await this.resolveUploadProjectId(resolvedShopId, options.projectId);

    const headerSet = new Set<string>();
    for (const row of options.rows) {
      Object.keys(row).forEach((key) => headerSet.add(key));
    }
    const headers = Array.from(headerSet);
    if (!headers.length) {
      throw new BadRequestException('外部数据源返回的数据不包含字段');
    }

    const dbMappings = await this.getFieldMappings(resolvedShopId, options.dashboardType);
    const fields = this.buildFieldInfo(headers, dbMappings);
    const externalMappings = new Map(
      (options.fieldMappings ?? []).map((item) => [item.sourceField.toLowerCase(), item]),
    );

    const matchesField = (fieldName: string, configured?: string) =>
      Boolean(configured && fieldName.toLowerCase() === configured.toLowerCase());

    for (const field of fields) {
      const override = externalMappings.get(field.sourceField.toLowerCase());
      if (override) {
        field.targetField = override.targetField || field.targetField;
        if (override.fieldType) field.fieldType = override.fieldType;
      }
      if (matchesField(field.sourceField, options.dateField)) {
        field.fieldType = 'date';
        field.isDateField = true;
      }
      if (matchesField(field.sourceField, options.subjectKeyField)) {
        field.isSubjectKey = true;
      }
      if (matchesField(field.sourceField, options.subjectNameField)) {
        field.isSubjectName = true;
      }
      if (matchesField(field.sourceField, options.groupField)) {
        field.isGroupKey = true;
      }
    }

    const dateField = fields.find((field) => field.isDateField || normalizeFieldType(field.fieldType) === 'date');
    if (!dateField) {
      throw new BadRequestException('未识别到日期字段，请在数据源配置中指定日期字段');
    }

    const parsedRecords: ParsedRecord[] = [];
    let skippedRows = 0;
    for (const row of options.rows) {
      if (this.isEmptyRow(row) || this.isSummaryRow(row, headers, dateField.sourceField)) {
        skippedRows++;
        continue;
      }
      const parsed = this.parseRowToRecord(row, fields);
      if (parsed) {
        parsedRecords.push(parsed);
      } else {
        skippedRows++;
      }
    }

    if (!parsedRecords.length) {
      const sampleRow = options.rows.find((row) => !this.isEmptyRow(row));
      const sampleValue = sampleRow ? sampleRow[dateField.sourceField] : undefined;
      const hint =
        sampleValue !== undefined && sampleValue !== null
          ? `（日期字段「${dateField.sourceField}」的原始值示例：${this.describeRawValue(sampleValue)}，请确认该字段为日期类型或可解析的日期文本）`
          : '';
      throw new BadRequestException(
        `外部数据未解析到有效日期记录，共跳过 ${skippedRows} 行${hint}`,
      );
    }

    await this.autoCreateFieldMappings(
      resolvedShopId,
      options.dashboardType,
      dbMappings,
      fields,
    );

    return this.prisma.$transaction(async (tx) => {
      await tx.biDataset.deleteMany({
        where: { apiSourceId: options.apiSourceId },
      });

      const dataset = await tx.biDataset.create({
        data: {
          shopId: resolvedShopId,
          projectId: resolvedProjectId,
          apiSourceId: options.apiSourceId,
          dashboardType: options.dashboardType,
          name: options.datasetName,
          sourceType: options.sourceType,
          sourceName: options.sourceName,
          rowCount: parsedRecords.length,
          status: 'completed',
          uploadById: options.userId ?? null,
        },
      });

      const batchSize = 100;
      for (let i = 0; i < parsedRecords.length; i += batchSize) {
        const batch = parsedRecords.slice(i, i + batchSize);
        await tx.biDataRecord.createMany({
          data: batch.map((record) => ({
            shopId: resolvedShopId,
            datasetId: dataset.id,
            recordDate: record.recordDate!,
            subjectKey: record.subjectKey,
            subjectName: record.subjectName,
            groupKey: record.groupKey,
            data: toJsonString(record.data),
          })),
        });
      }

      return {
        dataset: this.transformDataset(dataset),
        importedRows: parsedRecords.length,
        skippedRows,
      };
    });
  }

  async listDatasets(
    shopId: string,
    dashboardType: string,
    query: PaginationDto,
  ) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const orderByField = query.orderBy && ALLOWED_DATASET_ORDER_FIELDS.has(query.orderBy)
      ? query.orderBy
      : 'createdAt';
    const orderDir = query.orderDir ?? 'desc';

    const where = {
      ...(shopId === '__all__' ? {} : { shopId }),
      dashboardType,
      // 项目模式：数据集归属项目，店铺维度来自数据里的店铺列
      ...(query.projectId ? { projectId: query.projectId } : {}),
      ...(buildWhereClause(query.filters, DATASET_SEARCH_FIELDS, query.search) as Record<
        string,
        unknown
      >),
    };

    const [total, items] = await Promise.all([
      this.prisma.biDataset.count({ where }),
      this.prisma.biDataset.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { [orderByField]: orderDir },
      }),
    ]);

    return {
      items: items.map((d) => this.transformDataset(d)),
      pagination: calculatePagination(total, page, pageSize),
    };
  }

  async getDataset(id: string) {
    const dataset = await this.prisma.biDataset.findUnique({
      where: { id },
    });
    if (!dataset) {
      throw new NotFoundException('数据集不存在');
    }
    return this.transformDataset(dataset);
  }

  async deleteDataset(id: string, user: AuthenticatedUser) {
    const dataset = await this.prisma.biDataset.findUnique({
      where: { id },
      select: { id: true, uploadById: true },
    });
    if (!dataset) {
      throw new NotFoundException('数据集不存在');
    }

    const isAdmin = user.roles?.includes('admin');
    const isOwner = dataset.uploadById === user.id;
    if (!isAdmin && !isOwner) {
      throw new ForbiddenException('无权删除此数据集');
    }

    await this.prisma.biDataset.delete({ where: { id } });
    return { success: true, message: '数据集已删除' };
  }

  async getDataRecords(
    datasetId: string,
    query: PaginationDto,
  ) {
    const dataset = await this.prisma.biDataset.findUnique({
      where: { id: datasetId },
      select: { id: true },
    });
    if (!dataset) {
      throw new NotFoundException('数据集不存在');
    }

    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 50;
    const orderByField = query.orderBy && ALLOWED_RECORD_ORDER_FIELDS.has(query.orderBy)
      ? query.orderBy
      : 'recordDate';
    const orderDir = query.orderDir ?? 'desc';

    const where = {
      datasetId,
      ...(buildWhereClause(query.filters, RECORD_SEARCH_FIELDS, query.search) as Record<
        string,
        unknown
      >),
    };

    const [total, items] = await Promise.all([
      this.prisma.biDataRecord.count({ where }),
      this.prisma.biDataRecord.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { [orderByField]: orderDir },
      }),
    ]);

    return {
      items: items.map((r) => this.transformRecord(r)),
      pagination: calculatePagination(total, page, pageSize),
    };
  }

  async updateDataRecord(id: string, data: {
    recordDate?: Date;
    subjectKey?: string;
    subjectName?: string;
    groupKey?: string;
    data?: Record<string, unknown>;
  }) {
    const record = await this.prisma.biDataRecord.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!record) {
      throw new NotFoundException('数据记录不存在');
    }

    const updateData: any = {};
    if (data.recordDate !== undefined) updateData.recordDate = data.recordDate;
    if (data.subjectKey !== undefined) updateData.subjectKey = data.subjectKey;
    if (data.subjectName !== undefined) updateData.subjectName = data.subjectName;
    if (data.groupKey !== undefined) updateData.groupKey = data.groupKey;
    if (data.data !== undefined) updateData.data = toJsonString(data.data);

    const updated = await this.prisma.biDataRecord.update({
      where: { id },
      data: updateData,
    });

    return this.transformRecord(updated);
  }

  async deleteDataRecord(id: string) {
    const record = await this.prisma.biDataRecord.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!record) {
      throw new NotFoundException('数据记录不存在');
    }

    await this.prisma.biDataRecord.delete({ where: { id } });
    return { success: true, message: '数据记录已删除' };
  }

  /**
   * 解析上传的承载店铺：店铺真实维度来自表格里的店铺列，
   * 未指定店铺时按项目自动创建/复用一个承载店铺，仅用于满足外键约束。
   */
  private async resolveUploadShopId(shopId?: string, projectId?: string): Promise<string> {
    if (shopId) {
      const shop = await this.prisma.biShop.findUnique({ where: { id: shopId }, select: { id: true } });
      if (!shop) throw new BadRequestException('店铺不存在');
      return shop.id;
    }
    if (!projectId) {
      throw new BadRequestException('缺少 shopId 或 projectId 参数');
    }
    return this.biShopService.resolveAutoShop(projectId);
  }

  /** 解析数据集归属项目：显式传入优先，其次继承承载店铺的项目 */
  private async resolveUploadProjectId(shopId: string, projectId?: string): Promise<string | null> {
    if (projectId) return projectId;
    const shop = await this.prisma.biShop.findUnique({ where: { id: shopId }, select: { projectId: true } });
    return shop?.projectId ?? null;
  }

  private async getFieldMappings(shopId: string, dashboardType: string): Promise<FieldInfo[]> {
    const mappings = await this.prisma.biFieldMapping.findMany({
      where: { shopId, dashboardType },
      orderBy: { sortOrder: 'asc' },
    });

    return mappings.map((m) => ({
      sourceField: m.sourceField,
      targetField: m.targetField,
      fieldType: m.fieldType,
      formatHint: m.formatHint ?? undefined,
    }));
  }

  private async parseExcelPreview(
    file: Express.Multer.File,
    fieldMappings: FieldInfo[],
  ): Promise<PreviewResult> {
    const workbook = await loadExcelWorkbook(file);

    const worksheet = workbook.worksheets[0];
    if (!worksheet) {
      throw new BadRequestException(`文件 ${file.originalname} 中没有工作表`);
    }

    const { headers, dataStartRow, headerRowCount } = this.extractHeaderInfo(worksheet);
    const fieldInfoList = this.buildFieldInfo(headers, fieldMappings);
    const dateField = fieldInfoList.find((f) => f.isDateField || normalizeFieldType(f.fieldType) === 'date')?.sourceField;

    const allRows: Array<Record<string, unknown>> = [];
    let skippedRows = 0;

    const previewLimit = Math.min(worksheet.rowCount - headerRowCount, 100);
    for (let i = dataStartRow; i < dataStartRow + previewLimit; i++) {
      const row = worksheet.getRow(i);
      const rowData = this.extractRowData(row, headers, fieldInfoList);

      if (this.isEmptyRow(rowData)) continue;

      if (this.isSummaryRow(rowData, headers, dateField)) {
        skippedRows++;
        continue;
      }

      allRows.push(rowData);
      if (allRows.length >= 20) break;
    }

    return {
      fileName: file.originalname,
      totalRows: Math.max(0, worksheet.rowCount - headerRowCount - skippedRows),
      previewRows: allRows.slice(0, 20),
      fields: fieldInfoList,
      skippedRows,
    };
  }

  private async parseExcelFull(
    file: Express.Multer.File,
    fieldMappings: FieldInfo[],
  ): Promise<{ records: ParsedRecord[]; skippedRows: number; fields: FieldInfo[] }> {
    const workbook = await loadExcelWorkbook(file);

    const worksheet = workbook.worksheets[0];
    if (!worksheet) {
      throw new BadRequestException(`文件 ${file.originalname} 中没有工作表`);
    }

    const { headers, dataStartRow } = this.extractHeaderInfo(worksheet);
    const fieldInfoList = this.buildFieldInfo(headers, fieldMappings);
    const dateField = fieldInfoList.find((f) => f.isDateField || normalizeFieldType(f.fieldType) === 'date')?.sourceField;

    const records: ParsedRecord[] = [];
    let skippedRows = 0;

    for (let i = dataStartRow; i <= worksheet.rowCount; i++) {
      const row = worksheet.getRow(i);
      const rowData = this.extractRowData(row, headers, fieldInfoList);

      if (this.isEmptyRow(rowData)) continue;

      if (this.isSummaryRow(rowData, headers, dateField)) {
        skippedRows++;
        continue;
      }

      const parsed = this.parseRowToRecord(rowData, fieldInfoList);
      if (parsed) {
        records.push(parsed);
      } else {
        skippedRows++;
      }
    }

    return { records, skippedRows, fields: fieldInfoList };
  }

  private extractHeaderInfo(worksheet: any): ExcelHeaderInfo {
    const headerRowCount = this.detectHeaderRowCount(worksheet);
    const columnCount = Math.max(
      Number(worksheet.columnCount) || 0,
      Number(worksheet.actualColumnCount) || 0,
    );
    const headerRows: string[][] = [];

    for (let rowNumber = 1; rowNumber <= headerRowCount; rowNumber++) {
      const row = worksheet.getRow(rowNumber);
      const values: string[] = [];
      for (let colNumber = 1; colNumber <= columnCount; colNumber++) {
        const cell = row.getCell(colNumber);
        const value = this.normalizeExcelCellValue(cell.value, cell.text);
        values[colNumber - 1] = value == null ? '' : String(value).trim();
      }
      headerRows.push(values);
    }

    const leafHeaders = Array.from({ length: columnCount }, (_, colIndex) => {
      for (let rowIndex = headerRows.length - 1; rowIndex >= 0; rowIndex--) {
        if (headerRows[rowIndex][colIndex]) return headerRows[rowIndex][colIndex];
      }
      return `col_${colIndex + 1}`;
    });
    const leafCounts = new Map<string, number>();
    for (const header of leafHeaders) {
      const key = header.toLowerCase();
      leafCounts.set(key, (leafCounts.get(key) ?? 0) + 1);
    }

    const seenHeaders = new Map<string, number>();
    const headers = leafHeaders.map((leafHeader, colIndex) => {
      let header = leafHeader;
      if ((leafCounts.get(leafHeader.toLowerCase()) ?? 0) > 1 && headerRows.length > 1) {
        const parentParts: string[] = [];
        for (let rowIndex = 0; rowIndex < headerRows.length - 1; rowIndex++) {
          const part = headerRows[rowIndex][colIndex];
          if (
            part &&
            part.toLowerCase() !== leafHeader.toLowerCase() &&
            parentParts[parentParts.length - 1]?.toLowerCase() !== part.toLowerCase()
          ) {
            parentParts.push(part);
          }
        }
        if (parentParts.length) header = `${parentParts.join('/')}/${leafHeader}`;
      }

      const normalized = header.toLowerCase();
      const occurrence = (seenHeaders.get(normalized) ?? 0) + 1;
      seenHeaders.set(normalized, occurrence);
      return occurrence === 1 ? header : `${header} (${occurrence})`;
    });

    return {
      headers,
      dataStartRow: headerRowCount + 1,
      headerRowCount,
    };
  }

  private detectHeaderRowCount(worksheet: any): number {
    if (worksheet.rowCount <= 1) return 1;

    const columnCount = Math.max(
      Number(worksheet.columnCount) || 0,
      Number(worksheet.actualColumnCount) || 0,
    );
    const maxHeaderRows = Math.min(5, worksheet.rowCount - 1);
    const previousHeaderRows: string[][] = [];
    let headerRowCount = 1;

    for (let rowNumber = 1; rowNumber <= maxHeaderRows + 1; rowNumber++) {
      const row = worksheet.getRow(rowNumber);
      const values: ExcelCellPrimitive[] = [];
      for (let colNumber = 1; colNumber <= columnCount; colNumber++) {
        const cell = row.getCell(colNumber);
        values[colNumber - 1] = this.normalizeExcelCellValue(cell.value, cell.text);
      }

      if (rowNumber === 1) {
        previousHeaderRows.push(values.map((value) => value == null ? '' : String(value).trim()));
        continue;
      }
      if (this.looksLikeDataRow(values, previousHeaderRows)) break;

      headerRowCount = rowNumber;
      previousHeaderRows.push(values.map((value) => value == null ? '' : String(value).trim()));
      if (rowNumber >= maxHeaderRows) break;
    }

    return headerRowCount;
  }

  /**
   * 判断某行是否已进入"数据区"（明细行或汇总行），用于划定表头边界。
   *
   * 电商平台（京东/京麦等）导出报表常在表头下紧跟汇总行，日期列的值五花八门：
   *   交易概况：'2026年第01月'（含数字的非标准日期）
   *   京麦接待：'总值' / '均值'（纯汇总关键词，不含数字）
   * 若把这类汇总行误判为"第二行表头"，真实表头会被汇总值覆盖，日期字段识别失败，
   * 整表 0 有效行 → 报"未解析到有效数据行"。因此这里做语义识别，而非固定剔除某一行：
   *   1) 候选日期列上是可解析的标准日期 → 明细行
   *   2) 任意列含汇总关键词（总值/均值/合计/总计/小计/平均/累计…）→ 汇总行
   *   3) 候选日期列是"日期样式的非标准值"（含数字/数值/年月周期词）→ 汇总行
   *   4) 兜底：数值单元格占比 > 50% → 数据行
   */
  private looksLikeDataRow(
    values: ExcelCellPrimitive[],
    previousHeaderRows: string[][],
  ): boolean {
    const nonEmptyValues = values.filter(
      (value) => value != null && value !== '' && !(typeof value === 'string' && value.trim() === ''),
    );
    const nonEmptyCount = nonEmptyValues.length;

    const dateColIndexes: number[] = [];
    for (let colIndex = 0; colIndex < values.length; colIndex++) {
      if (previousHeaderRows.some((row) => isDateHeader(row[colIndex] || ''))) {
        dateColIndexes.push(colIndex);
      }
    }

    // 1) 候选日期列上是可解析的标准日期 → 明细行
    for (const colIndex of dateColIndexes) {
      const value = values[colIndex];
      if (value instanceof Date && this.isValidDate(value)) return true;
      if (typeof value === 'number' && this.isValidDate(this.parseNumericDate(value))) return true;
      if (typeof value === 'string' && this.isValidDate(this.parseDate(value))) return true;
    }

    // 2) 任意列含汇总关键词 → 汇总行（总值/均值/合计/总计/小计/平均/累计…）
    if (nonEmptyCount >= 2) {
      for (const value of values) {
        if (typeof value !== 'string') continue;
        const lowerVal = value.trim().toLowerCase();
        if (lowerVal && SUMMARY_KEYWORDS.some((kw) => lowerVal.includes(kw.toLowerCase()))) {
          return true;
        }
      }
    }

    // 3) 候选日期列是"日期样式的非标准值"（含数字 / 数值 / 年月周期词）→ 汇总行
    //    如京东交易概况的 '2026年第01月' 无法解析为标准日期，但明显是日期数据而非表头标签。
    if (nonEmptyCount >= 3) {
      for (const colIndex of dateColIndexes) {
        const value = values[colIndex];
        const looksDateLike =
          typeof value === 'number' ||
          (typeof value === 'string' &&
            value.trim() !== '' &&
            (/\d/.test(value) || /[年周季度]|Q[1-4]/i.test(value)));
        if (looksDateLike) return true;
      }
    }

    // 4) 兜底：数值单元格占比 > 50% → 数据行
    if (nonEmptyCount < 2) return false;
    const numericValues = nonEmptyValues.filter(
      (value) => value instanceof Date || typeof value === 'number',
    );
    return numericValues.length / nonEmptyValues.length > 0.5;
  }

  private extractRowData(
    row: any,
    headers: string[],
    fieldInfoList: FieldInfo[],
  ): Record<string, unknown> {
    const rowData: Record<string, unknown> = {};
    row.eachCell((cell: any, colNumber: number) => {
      const header = headers[colNumber - 1] ?? `col_${colNumber}`;
      let val: ExcelCellPrimitive = this.normalizeExcelCellValue(cell.value, cell.text);

      if (val instanceof Date) {
        // 校验日期有效性，过滤掉 Excel 中异常的日期值
        const year = val.getFullYear();
        if (!isNaN(val.getTime()) && year >= 2000 && year <= 2100) {
          // 保留为 Date 对象，由 parseValue 处理
        } else {
          val = null;
        }
      }

      rowData[header] = val;
    });
    return rowData;
  }

  private normalizeExcelCellValue(value: unknown, formattedText?: unknown): ExcelCellPrimitive {
    if (value == null) return null;
    if (value instanceof Date) return value;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      return value;
    }

    if (typeof value === 'object') {
      const cellObject = value as Record<string, unknown>;

      if ('result' in cellObject) {
        return this.normalizeExcelCellValue(cellObject.result, formattedText);
      }

      if (Array.isArray(cellObject.richText)) {
        return cellObject.richText
          .map((part) => {
            if (part && typeof part === 'object' && 'text' in part) {
              return String((part as Record<string, unknown>).text ?? '');
            }
            return String(part ?? '');
          })
          .join('');
      }

      if (typeof cellObject.text === 'string') {
        return cellObject.text;
      }

      if (typeof cellObject.error === 'string') {
        return cellObject.error;
      }

      if (typeof formattedText === 'string' && formattedText.trim()) {
        return formattedText.trim();
      }

      try {
        return JSON.stringify(cellObject);
      } catch {
        return String(cellObject);
      }
    }

    return String(value);
  }

  private buildFieldInfo(headers: string[], dbMappings: FieldInfo[]): FieldInfo[] {
    const mappingMap = new Map<string, FieldInfo>();
    for (const m of dbMappings) {
      mappingMap.set(m.sourceField.toLowerCase(), m);
    }

    const fields: FieldInfo[] = [];

    for (const header of headers) {
      const lowerHeader = header.toLowerCase();
      const dbMapping = mappingMap.get(lowerHeader);

      if (dbMapping) {
        const mappedField = { ...dbMapping };
        // 历史映射可能曾把“平均停留时间”等时长字段、或“指标(时间口径)”列
        // （如 成交金额(支付时间)）误记成 date，按原始表头纠正。
        if (
          normalizeFieldType(mappedField.fieldType) === 'date' &&
          (isDurationHeader(header) || isMetricHeader(header))
        ) {
          mappedField.fieldType = this.inferFieldType(header);
          mappedField.formatHint = undefined;
          mappedField.isDateField = false;
        }
        fields.push(mappedField);
      } else {
        const fieldType = this.inferFieldType(header);
        const fieldInfo: FieldInfo = {
          sourceField: header,
          targetField: header,
          fieldType,
        };

        if (isDateHeader(header)) {
          fieldInfo.isDateField = true;
          fieldInfo.fieldType = 'date';
        }
        if (['id', '编码', '编号', 'key', 'subject_key', 'subjectkey', '主体标识'].some((k) => lowerHeader.includes(k))) {
          fieldInfo.isSubjectKey = true;
        }
        if (['name', '名称', '姓名', 'title', 'subject_name', 'subjectname', '主体名称'].some((k) => lowerHeader.includes(k))) {
          fieldInfo.isSubjectName = true;
        }
        if (['group', '分组', '类别', 'category', 'type', '渠道', '产品线'].some((k) => lowerHeader.includes(k))) {
          fieldInfo.isGroupKey = true;
        }

        fields.push(fieldInfo);
      }
    }

    return fields;
  }

  private inferFieldType(header: string): 'string' | 'number' | 'date' | 'boolean' {
    const lower = header.toLowerCase();
    if (isDurationHeader(header)) return 'number';
    if (isDateHeader(header)) return 'date';
    if (
      [
        '金额', '价格', '数量', '销量', '销售额', 'amount', 'price', 'count', 'quantity', 'total', 'sum', 'avg',
        '花费', '佣金', '成本', '收入', '支出', '转化', 'UV', 'PV', 'GMV', '客单',
        '平均', '时长', '秒数', '分钟数', '率', '比', '单价', '费用', '买家', '卖家', '访客', '浏览', '点击',
        '下单', '支付', '订单', '商品', '件数', '包裹', '物流',
      ].some((k) => lower.includes(k.toLowerCase()))
    )
      return 'number';
    if (['是否', 'is_', 'has_'].some((k) => lower.includes(k))) return 'boolean';
    return 'string';
  }

  private isEmptyRow(rowData: Record<string, unknown>): boolean {
    const values = Object.values(rowData);
    return values.every((v) => v == null || v === '' || (typeof v === 'string' && v.trim() === ''));
  }

  private isSummaryRow(
    rowData: Record<string, unknown>,
    headers: string[],
    dateField?: string,
  ): boolean {
    // 1. 如果有日期列，日期为空或无法解析的行视为汇总行（核心规则：只保留带日期的明细行）
    let dateResolved = false;
    if (dateField) {
      const dateVal = rowData[dateField];
      if (dateVal == null || dateVal === '') {
        return true;
      }
      // 如果日期是字符串且无法解析为有效日期，也视为汇总行
      if (typeof dateVal === 'string') {
        const parsed = this.parseDate(dateVal);
        if (!parsed || !this.isValidDate(parsed)) {
          return true;
        }
      }
      if (typeof dateVal === 'number') {
        const parsed = this.parseNumericDate(dateVal);
        if (!parsed || !this.isValidDate(parsed)) {
          return true;
        }
      }
      // 如果日期是 Date 对象但无效
      if (dateVal instanceof Date && !this.isValidDate(dateVal)) {
        return true;
      }
      if (
        typeof dateVal !== 'string' &&
        typeof dateVal !== 'number' &&
        !(dateVal instanceof Date)
      ) {
        return true;
      }
      // 走到这里说明这一行的日期字段有值且能解析出有效日期 → 是明细行。
      dateResolved = true;
    }

    // 2. 检查第一列是否包含汇总关键词（Excel中汇总行通常在第一列标注）
    const firstCol = headers[0];
    const firstValue = rowData[firstCol];
    if (firstValue != null && typeof firstValue === 'string') {
      const lowerVal = firstValue.toLowerCase().trim();
      if (SUMMARY_KEYWORDS.some((kw) => lowerVal.includes(kw.toLowerCase()))) {
        return true;
      }
    }

    // 3. 检查所有列值是否包含汇总关键词
    for (const header of headers) {
      const val = rowData[header];
      if (val != null && typeof val === 'string') {
        const lowerVal = val.toLowerCase().trim();
        if (SUMMARY_KEYWORDS.some((kw) => lowerVal.includes(kw.toLowerCase()))) {
          return true;
        }
      }
    }

    if (dateResolved) {
      // 日期有效的明细行不再走「首列为空 + 多数为数字」的启发式判断：
      // 飞书表里“三分钟响应率/平均响应时长”在当天没有接待时本来就是空的，
      // 以前整行会被误判成汇总行丢掉，导致部分店铺某些日期的数据凭空消失。
      return false;
    }

    // 4. 第一列为空且其余列多数为数字，视为汇总行（仅在拿不到有效日期时才用）
    const values = Object.values(rowData);
    const numericCount = values.filter(
      (v) => typeof v === 'number' || (typeof v === 'string' && !isNaN(Number(v)) && v !== ''),
    ).length;
    const totalCount = values.filter((v) => v != null && v !== '').length;

    if (
      (firstValue == null || firstValue === '') &&
      totalCount > 0 &&
      numericCount / totalCount > 0.6
    ) {
      return true;
    }

    return false;
  }

  private parseRowToRecord(
    rowData: Record<string, unknown>,
    fieldInfoList: FieldInfo[],
  ): ParsedRecord | null {
    const data: Record<string, unknown> = {};
    let recordDate: Date | null = null;
    let subjectKey: string | null = null;
    let subjectName: string | null = null;
    let groupKey: string | null = null;

    for (const field of fieldInfoList) {
      const rawValue = rowData[field.sourceField];
      const parsedValue = this.parseValue(rawValue, field);

      if (field.isDateField || normalizeFieldType(field.fieldType) === 'date') {
        if (parsedValue && typeof parsedValue === 'string') {
          // 业务日期没有时分秒，使用本地中午保存，避免本地零点序列化为 UTC 后跨日。
          const d = this.dateOnlyToStableDate(parsedValue);
          // 多个日期字段时取第一个解析成功的（如“日期”列通常排在最前），
          // 避免后面的日期字段覆盖真正的记录日期。
          if (recordDate === null && this.isValidDate(d)) recordDate = d;
        }
        data[field.targetField] = parsedValue;
      } else if (field.isSubjectKey) {
        subjectKey = parsedValue != null ? String(parsedValue) : null;
        data[field.targetField] = parsedValue;
      } else if (field.isSubjectName) {
        subjectName = parsedValue != null ? String(parsedValue) : null;
        data[field.targetField] = parsedValue;
      } else if (field.isGroupKey) {
        groupKey = parsedValue != null ? String(parsedValue) : null;
        data[field.targetField] = parsedValue;
      } else {
        data[field.targetField] = parsedValue;
      }
    }

    if (Object.keys(data).length === 0 || !this.isValidDate(recordDate)) {
      return null;
    }

    return { recordDate, subjectKey, subjectName, groupKey, data };
  }

  private parseValue(
    value: unknown,
    field: FieldInfo,
  ): unknown {
    if (value == null || value === '') return null;

    switch (normalizeFieldType(field.fieldType)) {
      case 'number':
        if (typeof value === 'number') return value;
        if (typeof value === 'string') {
          // 金额带货币符号、百分比带 %、千分位带逗号：统一清洗成纯数字
          const cleaned = value.replace(/[,，\s¥$€£]/g, '').replace(/%$/, '');
          const num = Number(cleaned);
          return isNaN(num) ? value : num;
        }
        return value;

      case 'date': {
        let parsed: Date | null = null;
        if (value instanceof Date) {
          parsed = this.isValidDate(value) ? value : null;
        } else if (typeof value === 'number') {
          parsed = this.parseNumericDate(value);
        } else if (typeof value === 'string') {
          parsed = this.parseDate(value, field.formatHint);
        }
        // 按 BI 业务时区（默认东八区）取日期，避免容器跑在 UTC 时整体偏移一天。
        // 例：飞书日期字段给的是东八区当天 00:00 的时间戳，UTC 进程里
        // 本地格式化会得到前一天。
        const key = biDateKey(parsed);
        return key;
      }

      case 'boolean':
        if (typeof value === 'boolean') return value;
        if (typeof value === 'string') {
          const lower = value.toLowerCase().trim();
          if (['true', 'yes', '是', '1', '有'].includes(lower)) return true;
          if (['false', 'no', '否', '0', '无'].includes(lower)) return false;
        }
        return value;

      case 'string':
      default:
        return typeof value === 'string' ? value.trim() : String(value);
    }
  }

  private isValidDate(date: unknown): date is Date {
    if (!date || !(date instanceof Date)) return false;
    if (isNaN(date.getTime())) return false;
    const year = date.getFullYear();
    return year >= 2000 && year <= 2100;
  }

  private dateOnlyToStableDate(value: string): Date {
    const parsed = dayjs(value, 'YYYY-MM-DD', true);
    return parsed.isValid()
      ? parsed.hour(12).minute(0).second(0).millisecond(0).toDate()
      : dayjs(value).toDate();
  }

  private parseDate(value: string, formatHint?: string): Date | null {
    if (!value) return null;

    const trimmed = value.trim();
    // 先将中文数字日期转换为阿拉伯数字日期（如 "二〇二四年七月二十六日" -> "2024年7月26日"）
    const normalized = normalizeChineseDate(trimmed);

    if (formatHint) {
      const d = dayjs(normalized, formatHint, true);
      if (d.isValid() && this.isValidDate(d.toDate())) return d.toDate();
    }

    if (/^\d+(\.\d+)?$/.test(normalized)) {
      const num = Number(normalized);
      const parsedNumeric = this.parseNumericDate(num);
      return parsedNumeric;
    }

    // 不含年份的日期格式，使用当前年份补全
    const NO_YEAR_FORMATS = ['MM月DD日', 'M月D日', 'MM/DD', 'M/D', 'MM-DD', 'M-D'];
    for (const format of NO_YEAR_FORMATS) {
      const d = dayjs(normalized, format, true);
      if (d.isValid()) {
        const withYear = d.year(dayjs().year());
        if (this.isValidDate(withYear.toDate())) {
          return withYear.toDate();
        }
      }
    }

    for (const format of DATE_FORMATS) {
      const d = dayjs(normalized, format, true);
      if (d.isValid() && this.isValidDate(d.toDate())) {
        return d.toDate();
      }
    }

    const d = dayjs(normalized);
    if (d.isValid() && this.isValidDate(d.toDate())) {
      return d.toDate();
    }

    return null;
  }

  private describeRawValue(value: unknown): string {
    if (value === null) return 'null';
    if (Array.isArray(value)) return `数组[${value.map((item) => this.describeRawValue(item)).join(', ')}]`;
    if (typeof value === 'object') return `对象 ${JSON.stringify(value).slice(0, 80)}`;
    if (typeof value === 'string') return `文本 "${value.slice(0, 40)}"`;
    return `${typeof value === 'number' ? '数字' : typeof value} ${String(value).slice(0, 40)}`;
  }

  private parseNumericDate(value: number): Date | null {
    if (!Number.isFinite(value)) return null;

    const integer = Math.trunc(value);
    const digits = String(integer);

    // 电商平台导出常用 20260630 这样的 YYYYMMDD 整数。
    if (/^\d{8}$/.test(digits)) {
      const parsed = dayjs(digits, 'YYYYMMDD', true);
      return parsed.isValid() && this.isValidDate(parsed.toDate()) ? parsed.toDate() : null;
    }

    // Excel 日期序列号通常落在这个范围。
    if (value > 20000 && value < 80000) {
      const parsed = this.excelSerialToDate(value);
      return this.isValidDate(parsed) ? parsed : null;
    }

    // Unix 毫秒时间戳（13 位）：飞书/Lark 多维表格日期字段、部分 HTTP API 返回该格式。
    if (integer >= 1e11 && integer < 1e14) {
      const parsed = new Date(integer);
      return this.isValidDate(parsed) ? parsed : null;
    }

    // Unix 秒级时间戳（10 位）。
    if (integer >= 1e9 && integer < 1e11) {
      const parsed = new Date(integer * 1000);
      return this.isValidDate(parsed) ? parsed : null;
    }

    return null;
  }

  private excelSerialToDate(serial: number): Date {
    const utcDays = Math.floor(serial - 25569);
    const utcValue = utcDays * 86400;
    const dateInfo = new Date(utcValue * 1000);

    const fractionalDay = serial - Math.floor(serial) + 0.0000001;
    let totalSeconds = Math.floor(86400 * fractionalDay);

    const seconds = totalSeconds % 60;
    totalSeconds -= seconds;

    const hours = Math.floor(totalSeconds / (60 * 60));
    const minutes = Math.floor(totalSeconds / 60) % 60;

    return new Date(
      dateInfo.getFullYear(),
      dateInfo.getMonth(),
      dateInfo.getDate(),
      hours,
      minutes,
      seconds,
    );
  }

  private transformDataset(dataset: {
    id: string;
    shopId: string;
    projectId?: string | null;
    dashboardType: string;
    name: string;
    sourceType: string;
    sourceName: string | null;
    rowCount: number;
    status: string;
    errorMsg: string | null;
    uploadById: string | null;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: dataset.id,
      shopId: dataset.shopId,
      projectId: dataset.projectId ?? null,
      dashboardType: dataset.dashboardType,
      name: dataset.name,
      sourceType: dataset.sourceType,
      sourceName: dataset.sourceName,
      rowCount: dataset.rowCount,
      status: dataset.status,
      errorMsg: dataset.errorMsg,
      uploadById: dataset.uploadById,
      createdAt: dataset.createdAt,
      updatedAt: dataset.updatedAt,
    };
  }

  private transformRecord(record: {
    id: string;
    shopId: string;
    datasetId: string;
    recordDate: Date;
    subjectKey: string | null;
    subjectName: string | null;
    groupKey: string | null;
    data: string;
    createdAt: Date;
  }) {
    return {
      id: record.id,
      shopId: record.shopId,
      datasetId: record.datasetId,
      recordDate: dayjs(record.recordDate).format('YYYY-MM-DD'),
      subjectKey: record.subjectKey,
      subjectName: record.subjectName,
      groupKey: record.groupKey,
      data: fromJsonString<Record<string, unknown>>(record.data, {}),
      createdAt: record.createdAt,
    };
  }

  private async autoCreateFieldMappings(
    shopId: string,
    dashboardType: string,
    existingMappings: FieldInfo[],
    discoveredFields: FieldInfo[],
  ): Promise<void> {
    const existingSourceFields = new Set(existingMappings.map((m) => m.sourceField.toLowerCase()));

    let sortOrder = existingMappings.length;
    for (const field of discoveredFields) {
      if (!existingSourceFields.has(field.sourceField.toLowerCase())) {
        try {
          await this.prisma.biFieldMapping.create({
            data: {
              shopId,
              dashboardType,
              sourceField: field.sourceField,
              targetField: field.targetField || field.sourceField,
              fieldType: field.fieldType,
              formatHint: field.formatHint ?? null,
              isRequired: field.isRequired ?? false,
              sortOrder: sortOrder++,
            },
          });
        } catch {
          // Ignore if unique constraint violation
        }
      }
    }
  }
}
