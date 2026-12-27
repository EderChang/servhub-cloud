import {
  BadRequestException,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import type { BiTable, BiTableField } from '@prisma/client';
import { Workbook } from 'exceljs';
import * as XLSX from 'xlsx';
import { nanoid } from 'nanoid';
import { PrismaService } from '../../prisma/prisma.service';
import { BiCenterConnectorsService } from './bi-center-connectors.service';
import { isRemoteConnectorType } from './bi-center-connectors.remote';
import { BiCenterQueryService } from './bi-center-query.service';
import { compileExpression, evaluateExpression, validateExpression } from './bi-center-expression';
import {
  InferredField,
  coerceValue,
  normalizeCell,
  normalizeRecords,
  recordsFromMatrix,
} from './bi-center.ingest';
import { parseJson, toJson } from './bi-center.util';
import { FIELD_DATA_TYPES, FIELD_ROLES, FieldDataType, FieldRole } from './bi-center.types';

const MAX_UPLOAD_ROWS = 100000;
const MAX_SEARCH_LENGTH = 100;
const VALID_FORMATS = ['auto', 'percent', 'currency', 'integer', 'decimal1', 'decimal2'];

@Injectable()
export class BiCenterTablesService implements OnModuleInit, OnModuleDestroy {
  private syncTimer: NodeJS.Timeout | null = null;
  private syncRunning = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly queryService: BiCenterQueryService,
    private readonly connectorsService: BiCenterConnectorsService,
  ) {}

  onModuleInit() {
    // 定时刷新调度：每分钟检查一次已开启「定时刷新」的数据集（sourceConfig.syncIntervalMinutes）
    this.syncTimer = setInterval(() => {
      void this.runDueSyncs();
    }, 60 * 1000);
    if (typeof this.syncTimer.unref === 'function') this.syncTimer.unref();
  }

  onModuleDestroy() {
    if (this.syncTimer) clearInterval(this.syncTimer);
    this.syncTimer = null;
  }

  private async runDueSyncs() {
    if (this.syncRunning) return;
    this.syncRunning = true;
    try {
      const candidates = await this.prisma.biTable.findMany({
        where: { connectorId: { not: null } },
        select: { id: true, sourceConfig: true, updatedAt: true },
      });
      const now = Date.now();
      for (const item of candidates) {
        const cfg = parseJson<Record<string, any>>(item.sourceConfig, {});
        const interval = Number(cfg.syncIntervalMinutes);
        if (!Number.isFinite(interval) || interval <= 0) continue;
        const last = Date.parse(String(cfg.lastSyncAt ?? '')) || item.updatedAt.getTime();
        if (now - last < interval * 60 * 1000) continue;
        try {
          await this.refresh(item.id, { scheduled: true });
        } catch (error) {
          // 单个数据集失败不影响其他数据集的调度
          void error;
        }
      }
    } catch {
      // 忽略调度查询异常
    } finally {
      this.syncRunning = false;
    }
  }

  private async findTableOrThrow(id: string): Promise<BiTable> {
    const table = await this.prisma.biTable.findUnique({ where: { id } });
    if (!table) throw new NotFoundException('数据集不存在或已被删除');
    return table;
  }

  private async findFields(tableId: string): Promise<BiTableField[]> {
    return this.prisma.biTableField.findMany({
      where: { tableId },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
  }

  private fieldDto(field: BiTableField) {
    return {
      id: field.id,
      name: field.name,
      displayName: field.displayName,
      dataType: field.dataType,
      role: field.role,
      expression: field.expression,
      isCalculated: field.isCalculated,
      visible: field.visible,
      format: field.format,
      sortOrder: field.sortOrder,
    };
  }

  private async tableDto(table: BiTable, includeFields = false) {
    const [connector, fields, chartCount] = await Promise.all([
      table.connectorId
        ? this.prisma.biConnector.findUnique({ where: { id: table.connectorId }, select: { id: true, name: true, type: true } })
        : Promise.resolve(null),
      includeFields ? this.findFields(table.id) : Promise.resolve(null),
      this.prisma.biChart.count({ where: { tableId: table.id } }),
    ]);
    return {
      id: table.id,
      name: table.name,
      description: table.description ?? '',
      connectorId: table.connectorId,
      connectorName: connector?.name ?? null,
      connectorType: connector?.type ?? null,
      sourceType: table.sourceType,
      sourceConfig: parseJson<Record<string, any>>(table.sourceConfig, {}),
      rowCount: table.rowCount,
      status: table.status,
      chartCount,
      createdAt: table.createdAt,
      updatedAt: table.updatedAt,
      ...(includeFields ? { fields: (fields ?? []).map((field) => this.fieldDto(field)) } : {}),
    };
  }

  async list(search?: string) {
    const keyword = String(search ?? '').trim();
    const tables = await this.prisma.biTable.findMany({
      where: keyword ? { name: { contains: keyword } } : undefined,
      orderBy: { updatedAt: 'desc' },
      include: { _count: { select: { charts: true, fields: true } } },
    });
    const connectorIds = [...new Set(tables.map((t) => t.connectorId).filter(Boolean))] as string[];
    const connectors = connectorIds.length > 0
      ? await this.prisma.biConnector.findMany({ where: { id: { in: connectorIds } }, select: { id: true, name: true, type: true } })
      : [];
    const connectorMap = new Map(connectors.map((c) => [c.id, c]));
    return tables.map((table) => ({
      id: table.id,
      name: table.name,
      description: table.description ?? '',
      sourceType: table.sourceType,
      connectorId: table.connectorId,
      connectorName: table.connectorId ? connectorMap.get(table.connectorId)?.name ?? null : null,
      rowCount: table.rowCount,
      fieldCount: table._count.fields,
      chartCount: table._count.charts,
      status: table.status,
      createdAt: table.createdAt,
      updatedAt: table.updatedAt,
    }));
  }

  async get(id: string) {
    const table = await this.findTableOrThrow(id);
    return this.tableDto(table, true);
  }

  async preview(id: string, options: { page?: number; pageSize?: number; search?: string }) {
    const table = await this.findTableOrThrow(id);
    const fields = await this.findFields(id);
    const page = Math.max(1, Math.floor(Number(options.page) || 1));
    const pageSize = Math.min(200, Math.max(1, Math.floor(Number(options.pageSize) || 20)));
    const keyword = String(options.search ?? '').trim().slice(0, MAX_SEARCH_LENGTH).toLowerCase();

    if (keyword) {
      const rawRows = await this.prisma.biTableRow.findMany({
        where: { tableId: id },
        orderBy: [{ rowIndex: 'asc' }, { id: 'asc' }],
        select: { data: true },
      });
      const materialized = this.queryService.materializeRows(
        rawRows.map((row) => parseJson<Record<string, any>>(row.data, {})),
        fields,
      );
      const matched = materialized.filter((row) => JSON.stringify(row).toLowerCase().includes(keyword));
      const start = (page - 1) * pageSize;
      return {
        fields: fields.map((field) => this.fieldDto(field)),
        rows: matched.slice(start, start + pageSize),
        total: matched.length,
        page,
        pageSize,
        totalRows: table.rowCount,
      };
    }

    const [total, rawRows] = await Promise.all([
      this.prisma.biTableRow.count({ where: { tableId: id } }),
      this.prisma.biTableRow.findMany({
        where: { tableId: id },
        orderBy: [{ rowIndex: 'asc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: { data: true },
      }),
    ]);
    const rows = this.queryService.materializeRows(
      rawRows.map((row) => parseJson<Record<string, any>>(row.data, {})),
      fields,
    );
    return {
      fields: fields.map((field) => this.fieldDto(field)),
      rows,
      total,
      page,
      pageSize,
      totalRows: table.rowCount,
    };
  }

  async persistTable(params: {
    name: string;
    description?: string | null;
    connectorId?: string | null;
    sourceType: string;
    sourceConfig?: Record<string, any>;
    fields: InferredField[];
    records: Array<Record<string, any>>;
    userId?: string;
  }) {
    const table = await this.prisma.biTable.create({
      data: {
        name: params.name,
        description: params.description ?? null,
        connectorId: params.connectorId ?? null,
        sourceType: params.sourceType,
        sourceConfig: toJson(params.sourceConfig ?? {}),
        rowCount: params.records.length,
        status: 'ready',
        createdById: params.userId ?? null,
      },
    });
    await this.prisma.biTableField.createMany({
      data: params.fields.map((field, index) => ({
        tableId: table.id,
        name: field.name,
        displayName: field.displayName,
        dataType: field.dataType,
        role: field.role,
        sortOrder: index,
      })),
    });
    const chunkSize = 400;
    for (let offset = 0; offset < params.records.length; offset += chunkSize) {
      const chunk = params.records.slice(offset, offset + chunkSize);
      await this.prisma.biTableRow.createMany({
        data: chunk.map((record, index) => ({
          tableId: table.id,
          rowIndex: offset + index,
          data: JSON.stringify(record),
        })),
      });
    }
    return this.tableDto({ ...table, rowCount: params.records.length } as BiTable, true);
  }

  async createFromUpload(
    file: Express.Multer.File | undefined,
    dto: { name?: string; description?: string; sheetName?: string },
    userId?: string,
  ) {
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new BadRequestException('请上传 Excel 或 CSV 文件');
    }
    const originalName = Buffer.from(file.originalname || '数据文件', 'latin1').toString('utf8');
    const lower = originalName.toLowerCase();
    if (!/\.(xlsx|xls|csv)$/.test(lower)) {
      throw new BadRequestException('仅支持 .xlsx / .xls / .csv 文件');
    }
    let workbook: XLSX.WorkBook;
    try {
      if (lower.endsWith('.csv')) {
        // CSV 按 UTF-8 文本解析（兼容 UTF-16LE BOM），避免 xlsx 默认按 latin1 解码导致中文表头乱码
        let csvText: string;
        if (file.buffer.length >= 2 && file.buffer[0] === 0xff && file.buffer[1] === 0xfe) {
          csvText = file.buffer.subarray(2).toString('utf16le');
        } else {
          csvText = file.buffer.toString('utf8').replace(/^\uFEFF/, '');
        }
        workbook = XLSX.read(csvText, { type: 'string', cellDates: true, raw: true });
      } else {
        workbook = XLSX.read(file.buffer, { type: 'buffer', cellDates: true });
      }
    } catch {
      throw new BadRequestException('文件解析失败，请确认是有效的 Excel / CSV 文件');
    }
    const sheetName = dto.sheetName && workbook.SheetNames.includes(dto.sheetName)
      ? dto.sheetName
      : workbook.SheetNames[0];
    const sheet = sheetName ? workbook.Sheets[sheetName] : undefined;
    if (!sheet) throw new BadRequestException('文件中没有可读取的工作表');
    const matrix = XLSX.utils.sheet_to_json<any[]>(sheet, {
      header: 1,
      raw: true,
      defval: null,
      blankrows: false,
    });
    const { headers, records } = recordsFromMatrix(matrix);
    if (headers.length === 0 || records.length === 0) {
      throw new BadRequestException('未解析到数据行，请确认首行是表头且下方有数据');
    }
    if (records.length > MAX_UPLOAD_ROWS) {
      throw new BadRequestException(`数据行超过上限（${MAX_UPLOAD_ROWS} 行），请拆分后上传`);
    }
    const { fields, records: normalized } = normalizeRecords(records);
    const baseName = originalName.replace(/\.[^.]+$/, '').trim() || sheetName || '数据集';
    const name = String(dto.name ?? '').trim() || baseName;
    const sourceType = lower.endsWith('.csv') ? 'csv' : 'excel';
    return this.persistTable({
      name,
      description: String(dto.description ?? '').trim() || null,
      sourceType,
      sourceConfig: { fileName: originalName, sheetName },
      fields,
      records: normalized,
      userId,
    });
  }

  async createFromConnector(
    dto: {
      connectorId?: string;
      name?: string;
      description?: string;
      tableId?: string;
      tableName?: string;
      sql?: string;
      limit?: number;
    },
    userId?: string,
  ) {
    const connectorId = String(dto.connectorId ?? '').trim();
    if (!connectorId) throw new BadRequestException('请选择数据源');
    const connectorRow = await this.prisma.biConnector.findUnique({ where: { id: connectorId } });
    if (!connectorRow) throw new NotFoundException('数据源不存在或已被删除');
    const remote = isRemoteConnectorType(connectorRow.type);
    // 在线文档 / 多维表格数据源与 HTTP API 一样，无需指定数据表或 SQL（远程表默认读取首个数据表）
    if (!remote && connectorRow.type !== 'http_api' && !dto.tableName && !dto.sql) {
      throw new BadRequestException('请选择数据表或填写 SQL 查询');
    }
    const tableId = String(dto.tableId ?? '').trim() || undefined;
    const tableName = String(dto.tableName ?? '').trim() || undefined;
    const { rows, connector, resolvedTable } = await this.connectorsService.fetchRows(connectorId, {
      tableId,
      tableName,
      sql: dto.sql,
      limit: dto.limit,
    });
    if (!rows || rows.length === 0) throw new BadRequestException('该数据源没有读取到任何数据行');
    const { fields, records } = normalizeRecords(rows.map((row) => ({ ...row })));
    const connectorType = String((connector as any).type ?? '');
    const connectorName = String((connector as any).name ?? '').trim();
    const savedTableId = tableId ?? resolvedTable?.tableId;
    const savedTableName = tableName ?? resolvedTable?.tableName;
    const fallbackName = connectorType === 'http_api'
      ? `${connectorName || 'HTTP API'} 数据`
      : remote
        ? `${savedTableName || connectorName || '在线文档'} 数据`
        : (tableName || `SQL 查询结果 ${new Date().toISOString().slice(0, 10)}`);
    const name = String(dto.name ?? '').trim() || fallbackName;
    return this.persistTable({
      name,
      description: String(dto.description ?? '').trim() || null,
      connectorId,
      sourceType: connectorType || 'mysql',
      sourceConfig: {
        tableId: savedTableId ?? null,
        tableName: savedTableName ?? null,
        sql: dto.sql ?? null,
        limit: dto.limit ?? null,
        lastSyncAt: new Date().toISOString(),
      },
      fields,
      records,
      userId,
    });
  }

  /**
   * 刷新数据集：重新从关联数据源拉取数据并替换现有记录。
   * 保留已有的基础字段（含字段改名、格式、角色）与计算字段，仅补充新出现的列。
   */
  async refresh(id: string, options: { scheduled?: boolean } = {}) {
    const table = await this.findTableOrThrow(id);
    const sourceConfig = parseJson<Record<string, any>>(table.sourceConfig, {});
    const connectorId = String(table.connectorId ?? '').trim();
    if (!connectorId) throw new BadRequestException('该数据集不是来自数据源，无法刷新');
    try {
      const { rows } = await this.connectorsService.fetchRows(connectorId, {
        tableId: sourceConfig.tableId ? String(sourceConfig.tableId) : undefined,
        tableName: sourceConfig.tableName ? String(sourceConfig.tableName) : undefined,
        sql: sourceConfig.sql ? String(sourceConfig.sql) : undefined,
        limit: Number(sourceConfig.limit) > 0 ? Number(sourceConfig.limit) : undefined,
      });
      if (!rows || rows.length === 0) throw new BadRequestException('数据源当前没有读取到任何数据行');
      const { fields, records } = normalizeRecords(rows.map((row) => ({ ...row })));
      const existing = await this.findFields(id);
      const existingBase = existing.filter((field) => !field.isCalculated);
      const existingNames = new Set(existingBase.map((field) => field.name));
      const incomingNames = new Set(fields.map((field) => field.name));
      const newFields = fields.filter((field) => !existingNames.has(field.name));
      const missingFields = existingBase.filter((field) => !incomingNames.has(field.name) && field.visible);
      let nextSort = existing.reduce((max, field) => Math.max(max, field.sortOrder), -1) + 1;
      const now = new Date();
      await this.prisma.$transaction(async (tx) => {
        for (const field of newFields) {
          await tx.biTableField.create({
            data: {
              tableId: id,
              name: field.name,
              displayName: field.displayName,
              dataType: field.dataType,
              role: field.role,
              sortOrder: nextSort++,
            },
          });
        }
        if (missingFields.length > 0) {
          await tx.biTableField.updateMany({
            where: { id: { in: missingFields.map((field) => field.id) } },
            data: { visible: false },
          });
        }
        await tx.biTableRow.deleteMany({ where: { tableId: id } });
        const chunkSize = 400;
        for (let offset = 0; offset < records.length; offset += chunkSize) {
          const chunk = records.slice(offset, offset + chunkSize);
          await tx.biTableRow.createMany({
            data: chunk.map((record, index) => ({
              tableId: id,
              rowIndex: offset + index,
              data: JSON.stringify(record),
            })),
          });
        }
        await tx.biTable.update({
          where: { id },
          data: {
            rowCount: records.length,
            status: 'ready',
            updatedAt: now,
            sourceConfig: toJson({ ...sourceConfig, lastSyncAt: now.toISOString() }),
          },
        });
      }, { timeout: 120000 });
      const updated = await this.findTableOrThrow(id);
      return {
        ...(await this.tableDto(updated, true)),
        refreshedAt: now.toISOString(),
        addedFields: newFields.map((field) => field.displayName || field.name),
        hiddenFields: missingFields.map((field) => field.displayName || field.name),
        scheduled: Boolean(options.scheduled),
      };
    } catch (error) {
      if (!options.scheduled) {
        await this.prisma.biTable.update({ where: { id }, data: { status: 'failed' } }).catch(() => undefined);
      }
      if (error instanceof BadRequestException) throw error;
      const detail = error instanceof Error ? error.message : String(error);
      throw new BadRequestException(`刷新数据集失败：${detail}`);
    }
  }

  async update(id: string, dto: { name?: string; description?: string; syncIntervalMinutes?: number | null }) {
    const table = await this.findTableOrThrow(id);
    let name = table.name;
    if (dto.name !== undefined) {
      const nextName = String(dto.name).trim();
      if (!nextName) throw new BadRequestException('请填写数据集名称');
      if (nextName.length > 80) throw new BadRequestException('数据集名称不能超过 80 个字符');
      name = nextName;
    }
    let sourceConfig = parseJson<Record<string, any>>(table.sourceConfig, {});
    if (dto.syncIntervalMinutes !== undefined) {
      const value = dto.syncIntervalMinutes === null ? 0 : Number(dto.syncIntervalMinutes);
      if (!Number.isFinite(value) || value < 0) throw new BadRequestException('刷新间隔设置不正确');
      sourceConfig = { ...sourceConfig, syncIntervalMinutes: value > 0 ? Math.floor(value) : 0 };
    }
    const updated = await this.prisma.biTable.update({
      where: { id },
      data: {
        name,
        description: dto.description !== undefined ? (String(dto.description).trim() || null) : table.description,
        ...(dto.syncIntervalMinutes !== undefined ? { sourceConfig: toJson(sourceConfig) } : {}),
      },
    });
    return this.tableDto(updated, true);
  }

  async remove(id: string) {
    await this.findTableOrThrow(id);
    await this.prisma.biTable.delete({ where: { id } });
    return { success: true };
  }

  async exportXlsx(id: string) {
    const table = await this.findTableOrThrow(id);
    const fields = await this.findFields(id);
    const rawRows = await this.prisma.biTableRow.findMany({
      where: { tableId: id },
      orderBy: [{ rowIndex: 'asc' }, { id: 'asc' }],
      select: { data: true },
    });
    const rows = this.queryService.materializeRows(
      rawRows.map((row) => parseJson<Record<string, any>>(row.data, {})),
      fields,
    );
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet('数据');
    sheet.columns = fields.map((field) => ({
      header: field.displayName || field.name,
      key: field.name,
      width: Math.min(36, Math.max(12, (field.displayName || field.name).length * 2 + 4)),
    }));
    sheet.getRow(1).font = { bold: true };
    for (const row of rows) sheet.addRow(row);
    const buffer = await workbook.xlsx.writeBuffer();
    return {
      filename: `${table.name}.xlsx`,
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      content: Buffer.from(buffer as ArrayBuffer),
    };
  }

  // ── 字段管理 ─────────────────────────────────────────────────────

  private async findFieldOrThrow(tableId: string, fieldId: string) {
    const field = await this.prisma.biTableField.findFirst({ where: { id: fieldId, tableId } });
    if (!field) throw new NotFoundException('字段不存在');
    return field;
  }

  private validateFormat(format: string | undefined | null) {
    if (format === undefined || format === null || format === '') return null;
    if (!VALID_FORMATS.includes(format)) throw new BadRequestException('不支持的展示格式');
    return format;
  }

  async updateField(
    tableId: string,
    fieldId: string,
    dto: {
      displayName?: string;
      role?: string;
      visible?: boolean;
      format?: string | null;
      dataType?: string;
      expression?: string;
    },
  ) {
    await this.findTableOrThrow(tableId);
    const field = await this.findFieldOrThrow(tableId, fieldId);
    const data: Record<string, any> = {};

    if (dto.displayName !== undefined) {
      const displayName = String(dto.displayName).trim();
      if (!displayName) throw new BadRequestException('字段展示名不能为空');
      if (displayName.length > 40) throw new BadRequestException('字段展示名不能超过 40 个字符');
      data.displayName = displayName;
    }
    if (dto.role !== undefined) {
      if (!FIELD_ROLES.includes(dto.role as FieldRole)) throw new BadRequestException('字段角色只能是维度或指标');
      data.role = dto.role;
    }
    if (dto.visible !== undefined) data.visible = Boolean(dto.visible);
    if (dto.format !== undefined) data.format = this.validateFormat(dto.format);

    if (field.isCalculated) {
      const fields = await this.findFields(tableId);
      const otherFields = fields.filter((item) => item.id !== field.id).map((item) => ({ name: item.name, displayName: item.displayName }));
      const nextDataType = dto.dataType !== undefined ? String(dto.dataType) : field.dataType;
      if (!FIELD_DATA_TYPES.includes(nextDataType as FieldDataType)) {
        throw new BadRequestException('不支持的字段类型');
      }
      const nextExpression = dto.expression !== undefined ? String(dto.expression).trim() : (field.expression ?? '');
      if (!nextExpression) throw new BadRequestException('计算字段表达式不能为空');
      try {
        compileExpression(nextExpression, otherFields);
      } catch (error) {
        throw new BadRequestException(`表达式有误：${(error as Error).message}`);
      }
      if (dto.expression !== undefined || dto.dataType !== undefined) {
        data.expression = nextExpression;
        data.dataType = nextDataType;
        if (dto.role === undefined && field.role === 'measure' && nextDataType !== 'number') {
          data.role = 'dimension';
        }
        if (dto.role === undefined && field.role === 'dimension' && nextDataType === 'number') {
          data.role = 'measure';
        }
      }
    } else {
      if (dto.expression !== undefined) throw new BadRequestException('基础字段不支持修改表达式');
      if (dto.dataType !== undefined && dto.dataType !== field.dataType) {
        throw new BadRequestException('基础字段类型由数据自动识别，不支持手动修改');
      }
    }

    const updated = await this.prisma.biTableField.update({ where: { id: fieldId }, data });
    return this.fieldDto(updated);
  }

  async validateExpression(tableId: string, expression: string) {
    const table = await this.findTableOrThrow(tableId);
    const fields = await this.findFields(tableId);
    const checked = validateExpression(String(expression ?? ''), fields.map((field) => ({ name: field.name, displayName: field.displayName })));
    if (!checked.valid) return { valid: false, error: checked.error };
    // 用前 20 行试算，返回示例值
    const rawRows = await this.prisma.biTableRow.findMany({
      where: { tableId },
      orderBy: [{ rowIndex: 'asc' }],
      take: 20,
      select: { data: true },
    });
    const compiled = compileExpression(String(expression), fields);
    const samples: any[] = [];
    try {
      for (const raw of rawRows) {
        const row = parseJson<Record<string, any>>(raw.data, {});
        const materialized = this.queryService.materializeRows([row], fields)[0];
        const value = evaluateExpression(compiled.ast, materialized);
        samples.push(value === undefined ? null : value);
      }
    } catch (error) {
      return { valid: false, error: `试算失败：${(error as Error).message}` };
    }
    return {
      valid: true,
      referenced: checked.referenced,
      previewValues: samples.slice(0, 5),
      tableName: table.name,
    };
  }

  async addCalculatedField(
    tableId: string,
    dto: { displayName?: string; expression?: string; dataType?: string; role?: string; format?: string | null },
  ) {
    await this.findTableOrThrow(tableId);
    const displayName = String(dto.displayName ?? '').trim();
    if (!displayName) throw new BadRequestException('请填写字段名称');
    if (displayName.length > 40) throw new BadRequestException('字段名称不能超过 40 个字符');
    const expression = String(dto.expression ?? '').trim();
    if (!expression) throw new BadRequestException('请填写计算公式');
    const dataType = String(dto.dataType ?? 'number');
    if (!FIELD_DATA_TYPES.includes(dataType as FieldDataType)) throw new BadRequestException('不支持的字段类型');
    const role = String(dto.role ?? (dataType === 'number' ? 'measure' : 'dimension'));
    if (!FIELD_ROLES.includes(role as FieldRole)) throw new BadRequestException('字段角色只能是维度或指标');
    const format = this.validateFormat(dto.format);

    const fields = await this.findFields(tableId);
    if (fields.some((field) => field.displayName === displayName)) {
      throw new BadRequestException(`已存在同名字段「${displayName}」`);
    }
    try {
      compileExpression(expression, fields.map((field) => ({ name: field.name, displayName: field.displayName })));
    } catch (error) {
      throw new BadRequestException(`表达式有误：${(error as Error).message}`);
    }
    let name = `calc_${nanoid(6)}`;
    while (fields.some((field) => field.name === name)) name = `calc_${nanoid(6)}`;
    const created = await this.prisma.biTableField.create({
      data: {
        tableId,
        name,
        displayName,
        dataType,
        role,
        expression,
        isCalculated: true,
        visible: true,
        format,
        sortOrder: fields.length,
      },
    });
    return this.fieldDto(created);
  }

  async deleteField(tableId: string, fieldId: string) {
    await this.findTableOrThrow(tableId);
    const field = await this.findFieldOrThrow(tableId, fieldId);
    if (!field.isCalculated) throw new BadRequestException('基础字段不能删除，可将其隐藏');
    await this.prisma.biTableField.delete({ where: { id: fieldId } });
    return { success: true };
  }

  /** 归一化单元格（供外部导入调试） */
  static normalizeValue(value: any, type: FieldDataType) {
    return coerceValue(normalizeCell(value), type);
  }
}
