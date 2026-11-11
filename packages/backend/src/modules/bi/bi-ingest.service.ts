import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import dayjs from 'dayjs';
import { PrismaService } from '../../prisma/prisma.service';
import { toJsonString } from '../../common/utils';
import type { IngestDatasetDto } from './dto/ingest.dto';

export type IngestDashboardType = 'operation' | 'service';

/** 日期可能来自采集器的 date 字段，也可能是平台原表的「日期」列 */
const DATE_KEYS = ['date', '日期', 'recordDate', '统计日期'];

const SOURCE_NAME = 'shop-insight';

/**
 * 采集器数据接入。
 *
 * 约定：
 *   - 一个采集分组 = servhub 里的一个承载店铺，shopKey 固定为 `group:<分组>`；
 *   - 分组下的真实店铺不建 BiShop，而是作为数据里的「店铺」维度；
 *   - operation（运营面板）落店铺汇总，service（客服面板）落客服汇总；
 *   - 同一分组 + 同一看板 + 同一区间的旧数据集先删后写，重复推送不会产生重复数据。
 */
@Injectable()
export class BiIngestService {
  private readonly logger = new Logger(BiIngestService.name);

  constructor(private readonly prisma: PrismaService) {}

  ingestOperation(dto: IngestDatasetDto) {
    return this.ingest(dto, 'operation');
  }

  ingestService(dto: IngestDatasetDto) {
    return this.ingest(dto, 'service');
  }

  private async ingest(dto: IngestDatasetDto, dashboardType: IngestDashboardType) {
    const rows = (dto.rows || []).filter((r) => r && Object.keys(r).length > 0);
    if (!rows.length) {
      throw new BadRequestException('rows 不能为空');
    }
    if (!dto.group || !dto.group.trim()) {
      throw new BadRequestException('group 不能为空');
    }

    const start = dayjs(dto.period?.start);
    const end = dayjs(dto.period?.end);
    if (!start.isValid() || !end.isValid()) {
      throw new BadRequestException('period.start / period.end 必须是 YYYY-MM-DD');
    }
    const startStr = start.format('YYYY-MM-DD');
    const endStr = end.format('YYYY-MM-DD');

    const shopKey = `group:${dto.group.trim()}`;
    const shop = await this.ensureShop(shopKey, dto);

    const datasetName = `采集器 · ${dashboardType} · ${startStr}~${endStr}`;
    const replace = dto.replace !== false;

    const records = rows.map((row) => this.toRecord(row, dashboardType, endStr));

    return this.prisma.$transaction(async (tx) => {
      if (replace) {
        // 同分组 + 同看板 + 同区间的旧数据集整体替换，保证重复推送不叠加
        const stale = await tx.biDataset.findMany({
          where: { shopId: shop.id, dashboardType, name: datasetName },
          select: { id: true },
        });
        if (stale.length) {
          await tx.biDataset.deleteMany({ where: { id: { in: stale.map((s) => s.id) } } });
        }
      }

      const dataset = await tx.biDataset.create({
        data: {
          shopId: shop.id,
          projectId: dto.projectId ?? shop.projectId ?? null,
          dashboardType,
          name: datasetName,
          sourceType: 'api',
          sourceName: SOURCE_NAME,
          rowCount: records.length,
          status: 'completed',
        },
      });

      const batchSize = 500;
      for (let i = 0; i < records.length; i += batchSize) {
        const batch = records.slice(i, i + batchSize);
        await tx.biDataRecord.createMany({
          data: batch.map((record) => ({
            shopId: shop.id,
            datasetId: dataset.id,
            recordDate: record.recordDate,
            subjectKey: record.subjectKey,
            subjectName: record.subjectName,
            groupKey: record.groupKey,
            data: record.data,
          })),
        });
      }

      this.logger.log(
        `采集器回传 ${dashboardType}：分组 ${dto.group} / ${records.length} 行 / ${startStr}~${endStr}`,
      );

      return {
        ok: true,
        dashboardType,
        group: dto.group,
        shopId: shop.id,
        datasetId: dataset.id,
        datasetName,
        period: { start: startStr, end: endStr },
        importedRows: records.length,
        replaced: replace,
      };
    });
  }

  /** 承载店铺：按 shopKey 找，没有就建一个（autoCreated 标记来源） */
  private async ensureShop(shopKey: string, dto: IngestDatasetDto) {
    const existing = await this.prisma.biShop.findFirst({
      where: { shopKey },
      orderBy: { createdAt: 'asc' },
    });
    if (existing) {
      // 回传后来才带上项目归属：补到承载店铺上，项目看板才收得住这批数据
      if (dto.projectId && !existing.projectId) {
        return this.prisma.biShop.update({
          where: { id: existing.id },
          data: { projectId: dto.projectId },
        });
      }
      return existing;
    }

    await this.prisma.biShop.create({
      data: {
        name: dto.groupName?.trim() || dto.group.trim(),
        shopKey,
        platform: dto.platform || 'douyin',
        projectId: dto.projectId ?? null,
        autoCreated: true,
        status: 'active',
        config: toJsonString({ source: SOURCE_NAME, group: dto.group.trim() }),
      },
    });

    // 并发回传可能同时建出同 key 的空壳，统一取最早那家，别让数据散在两处
    const created = await this.prisma.biShop.findFirst({
      where: { shopKey },
      orderBy: { createdAt: 'asc' },
    });
    if (!created) throw new BadRequestException('承载店铺创建失败，请重试');
    return created;
  }

  private toRecord(row: Record<string, unknown>, dashboardType: IngestDashboardType, fallbackDate: string) {
    const dateKey = DATE_KEYS.find((k) => row[k] !== undefined && row[k] !== null && row[k] !== '');
    const rawDate = dateKey ? row[dateKey] : fallbackDate;
    const parsed = dayjs(this.normalizeDate(rawDate));
    const recordDate = parsed.isValid() ? parsed.toDate() : dayjs(fallbackDate).toDate();

    const shopName = this.pickText(row, ['店铺', 'shopName', '店铺名称']);
    const agentName = this.pickText(row, ['客服昵称', '客服', '客服名称', 'agentName']);
    const agentId = this.pickText(row, ['客服账号', '客服工号', 'agentId']);

    // 运营面板按「店铺」看，客服面板按「客服」看，两者都保留另一个维度做筛选
    const subjectName = dashboardType === 'service' ? agentName || agentId || shopName : shopName || agentName;
    const subjectKey = dashboardType === 'service' ? agentId || agentName || '' : '';
    const groupKey = dashboardType === 'service' ? shopName || '' : '';

    return {
      recordDate,
      subjectKey: subjectKey || null,
      subjectName: subjectName || null,
      groupKey: groupKey || null,
      data: toJsonString(row),
    };
  }

  /** 平台日期串可能是 2026-11-08 / 2026/11/8 / 20261108 */
  private normalizeDate(value: unknown): string {
    if (value === undefined || value === null || value === '') return '';
    const raw = String(value).trim();
    if (/^\d{8}$/.test(raw)) {
      return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
    }
    return raw.replace(/\//g, '-');
  }

  private pickText(row: Record<string, unknown>, keys: string[]): string {
    for (const k of keys) {
      const v = row[k];
      if (v !== undefined && v !== null && String(v).trim() !== '' && String(v).trim() !== '-') {
        return String(v).trim();
      }
    }
    return '';
  }
}
