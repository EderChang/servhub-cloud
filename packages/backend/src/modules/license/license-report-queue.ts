import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

/**
 * 客户端上报本地队列：免费版心跳与完整性告警先落盘，再按批次回传授权服务器。
 * 队列文件位于实例数据目录（生产 /app/data，开发 packages/backend/.local），权限 600。
 */
export interface QueuedReport {
  id: string;
  event: string;
  at: string;
  data?: Record<string, unknown>;
}

const MAX_QUEUE_ITEMS = 200;

function resolveReportDir(): string {
  const configured = process.env.LICENSE_REPORT_DIR?.trim();
  if (configured) return configured;
  if (process.env.NODE_ENV === 'production') return '/app/data';
  return path.resolve(process.cwd(), '.local');
}

export function getLicenseReportQueuePath(): string {
  return path.join(resolveReportDir(), 'client-reports.jsonl');
}

export function enqueueReport(event: string, data?: Record<string, unknown>): QueuedReport | null {
  try {
    const queuePath = getLicenseReportQueuePath();
    fs.mkdirSync(path.dirname(queuePath), { recursive: true });
    const record: QueuedReport = {
      id: crypto.randomUUID(),
      event,
      at: new Date().toISOString(),
      ...(data ? { data } : {}),
    };
    fs.appendFileSync(queuePath, `${JSON.stringify(record)}\n`, { mode: 0o600 });
    if (process.platform !== 'win32') {
      try {
        fs.chmodSync(queuePath, 0o600);
      } catch {
        // 忽略权限设置失败
      }
    }
    return record;
  } catch {
    return null;
  }
}

export function readQueuedReports(limit = MAX_QUEUE_ITEMS): QueuedReport[] {
  try {
    const queuePath = getLicenseReportQueuePath();
    if (!fs.existsSync(queuePath)) return [];
    const lines = fs
      .readFileSync(queuePath, 'utf8')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    const items: QueuedReport[] = [];
    for (const line of lines.slice(-limit)) {
      try {
        const parsed = JSON.parse(line) as QueuedReport;
        if (parsed && typeof parsed.id === 'string' && typeof parsed.event === 'string') {
          items.push(parsed);
        }
      } catch {
        // 跳过损坏行
      }
    }
    return items;
  } catch {
    return [];
  }
}

export function saveQueuedReports(items: QueuedReport[]): void {
  try {
    const queuePath = getLicenseReportQueuePath();
    fs.mkdirSync(path.dirname(queuePath), { recursive: true });
    const trimmed = items.slice(-MAX_QUEUE_ITEMS);
    if (!trimmed.length) {
      if (fs.existsSync(queuePath)) fs.unlinkSync(queuePath);
      return;
    }
    fs.writeFileSync(
      queuePath,
      `${trimmed.map((item) => JSON.stringify(item)).join('\n')}\n`,
      { mode: 0o600 },
    );
    if (process.platform !== 'win32') {
      try {
        fs.chmodSync(queuePath, 0o600);
      } catch {
        // 忽略权限设置失败
      }
    }
  } catch {
    // 队列写入失败不影响主流程
  }
}

export function pendingReportCount(): number {
  return readQueuedReports().length;
}
