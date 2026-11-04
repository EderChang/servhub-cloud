import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import * as fs from 'node:fs';
import fsp from 'node:fs/promises';
import * as path from 'node:path';
import { PrismaService } from '../../prisma/prisma.service';
import { runAsPlatform } from '../../common/tenant/tenant-context';
import {
  getCurrentStorageRoot,
  setCurrentStorageRoot,
} from '../../common/file-storage/storage-root';
import {
  inspectMount,
  persistenceCheckDisabled,
  type MountInspection,
} from '../../common/file-storage/mount-check';

const STORAGE_ROOT_KEY = 'storage.root';
const FORBIDDEN_PREFIXES = ['/proc', '/sys', '/dev', '/etc', '/bin', '/sbin', '/boot', '/usr', '/var/lib/docker'];

export interface StorageInfo {
  /** 当前生效的文件根目录（绝对路径） */
  root: string;
  /** 配置来源：platform=界面设置，env=环境变量，default=默认值 */
  source: 'platform' | 'env' | 'default';
  exists: boolean;
  writable: boolean;
  /** 磁盘容量（字节），statfs 不可用时为 null */
  totalBytes: number | null;
  freeBytes: number | null;
  /** 根目录已占用（近似值，超过扫描上限会标记 truncated） */
  usedBytes: number;
  fileCount: number;
  truncated: boolean;
  /** 容器内检测到的可写挂载点，便于挂载数据盘后直接选择 */
  mounts: Array<{ path: string; fs: string; totalBytes: number | null; freeBytes: number | null }>;
  /** 运行在容器内时给出挂载提示 */
  inContainer: boolean;
  envRoot: string;
  /** 根目录所在挂载点信息 */
  mount: { path: string; fs: string; source: string } | null;
  /** 是否落在持久化存储（非容器可写层、非 tmpfs） */
  persists: boolean;
  /** 不可持久时的原因 */
  persistReason: string | null;
  /** 可直接选择的存储位置（面向非技术用户，不用手填路径） */
  suggestions: Array<{
    path: string;
    label: string;
    hint: string;
    totalBytes: number | null;
    freeBytes: number | null;
    persists: boolean;
    current: boolean;
  }>;
}

export interface MigrationState {
  status: 'idle' | 'running' | 'done' | 'failed';
  from?: string;
  to?: string;
  copiedFiles: number;
  copiedBytes: number;
  skippedFiles: number;
  error?: string;
  startedAt?: string;
  finishedAt?: string;
}

@Injectable()
export class StorageService implements OnModuleInit {
  private readonly logger = new Logger(StorageService.name);
  private migration: MigrationState = {
    status: 'idle',
    copiedFiles: 0,
    copiedBytes: 0,
    skippedFiles: 0,
  };

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit(): Promise<void> {
    const info = await this.resolveRoot();
    setCurrentStorageRoot(info.root);
    await fsp.mkdir(info.root, { recursive: true }).catch((error) => {
      this.logger.error(`存储目录不可创建：${info.root}，${error instanceof Error ? error.message : error}`);
    });
    const inspection = await inspectSafely(info.root);
    this.logger.log(
      `[storage] 文件根目录 ${info.root}（来源 ${info.source}，挂载 ${inspection.mountPath || '未知'}，${inspection.fs}）`,
    );
    if (!inspection.persists) {
      this.logger.error(`[storage] 当前目录不可持久：${inspection.reason}`);
    }
  }

  /** 读取配置并解析出当前根目录 */
  private async resolveRoot(): Promise<Pick<StorageInfo, 'root' | 'source' | 'envRoot'>> {
    const envRoot = (process.env.STORAGE_ROOT || process.env.UPLOAD_DIR || '').trim();
    let platformRoot = '';
    try {
      const row = await runAsPlatform(() =>
        this.prisma.platformSetting.findFirst({
          where: { key: STORAGE_ROOT_KEY },
          select: { value: true },
        }),
      );
      platformRoot = row?.value?.trim() || '';
    } catch {
      // 未执行迁移的老库：表不存在时按环境变量处理
    }
    if (platformRoot) {
      return { root: path.resolve(platformRoot), source: 'platform', envRoot };
    }
    if (envRoot) {
      return { root: path.resolve(envRoot), source: 'env', envRoot };
    }
    return { root: path.resolve('./uploads'), source: 'default', envRoot };
  }

  async getInfo(): Promise<StorageInfo> {
    const resolved = await this.resolveRoot();
    const root = resolved.root;
    setCurrentStorageRoot(root);

    const exists = fs.existsSync(root);
    let writable = false;
    if (exists) {
      writable = await fsp
        .access(root, fs.constants.W_OK)
        .then(() => true)
        .catch(() => false);
    }

    const disk = await statfsSafe(root);
    const usage = await measureUsage(root);
    const inspection = await inspectSafely(root);

    return {
      ...resolved,
      exists,
      writable,
      totalBytes: disk?.totalBytes ?? null,
      freeBytes: disk?.freeBytes ?? null,
      usedBytes: usage.bytes,
      fileCount: usage.files,
      truncated: usage.truncated,
      mounts: await listWritableMounts(),
      inContainer: inspection.inContainer,
      mount: inspection.mountPath
        ? { path: inspection.mountPath, fs: inspection.fs, source: inspection.source }
        : null,
      persists: inspection.persists,
      persistReason: inspection.reason,
      suggestions: await listSuggestions(root),
    };
  }

  /** 校验候选目录：绝对路径、可创建、可写、非系统目录 */
  async validate(target: string): Promise<{ ok: boolean; message: string; info?: StorageInfo }> {
    const error = this.precheck(target);
    if (error) throw new BadRequestException(error);

    const absolute = path.resolve(target.trim());
    try {
      await fsp.mkdir(absolute, { recursive: true });
      const probe = path.join(absolute, `.write-test-${process.pid}`);
      await fsp.writeFile(probe, 'ok');
      await fsp.rm(probe, { force: true });
    } catch (cause) {
      throw new BadRequestException(
        `目录不可写：${cause instanceof Error ? cause.message : String(cause)}`,
      );
    }

    const inspection = await inspectSafely(absolute);
    if (!inspection.persists && !persistenceCheckDisabled()) {
      // 关键拦截：能写但不可持久 = 定时炸弹，直接拒绝
      throw new BadRequestException(inspection.reason || '该目录不可持久，禁止用于存放业务文件');
    }

    const disk = await statfsSafe(absolute);
    return {
      ok: true,
      message: `目录可用（挂载点 ${inspection.mountPath}，${inspection.fs}）`,
      info: {
        root: absolute,
        source: 'platform',
        exists: true,
        writable: true,
        totalBytes: disk?.totalBytes ?? null,
        freeBytes: disk?.freeBytes ?? null,
        usedBytes: 0,
        fileCount: 0,
        truncated: false,
        mounts: [],
        inContainer: inspection.inContainer,
        envRoot: (process.env.STORAGE_ROOT || process.env.UPLOAD_DIR || '').trim(),
        mount: { path: inspection.mountPath, fs: inspection.fs, source: inspection.source },
        persists: inspection.persists,
        persistReason: inspection.reason,
        suggestions: [],
      },
    };
  }

  /**
   * 修改文件根目录。
   *
   * migrate=true 时先把旧目录内容复制到新目录（不删除旧文件），
   * 复制完成后再切换配置；复制在后台执行，可用 getMigration() 查询进度。
   */
  async setRoot(target: string, migrate: boolean): Promise<{ info: StorageInfo; migration?: MigrationState }> {
    await this.validate(target);
    const absolute = path.resolve(target.trim());
    const current = await this.resolveRoot();

    if (absolute === current.root) {
      return { info: await this.getInfo() };
    }

    if (migrate) {
      if (this.migration.status === 'running') {
        throw new BadRequestException('已有迁移任务在进行，请等待完成');
      }
      this.startMigration(current.root, absolute);
      return { info: await this.getInfo(), migration: { ...this.migration } };
    }

    await this.persistRoot(absolute);
    setCurrentStorageRoot(absolute);
    this.logger.log(`[storage] 文件根目录切换为 ${absolute}（未迁移历史文件）`);
    return { info: await this.getInfo() };
  }

  private async persistRoot(absolute: string): Promise<void> {
    await runAsPlatform(() =>
      this.prisma.platformSetting.upsert({
        where: { key: STORAGE_ROOT_KEY },
        create: { key: STORAGE_ROOT_KEY, value: absolute },
        update: { value: absolute },
      }),
    );
  }

  /** 复制旧目录到新目录，跳过同名同大小的文件，幂等可重跑 */
  private startMigration(from: string, to: string): void {
    this.migration = {
      status: 'running',
      from,
      to,
      copiedFiles: 0,
      copiedBytes: 0,
      skippedFiles: 0,
      startedAt: new Date().toISOString(),
    };

    void (async () => {
      try {
        if (fs.existsSync(from)) {
          await this.copyTree(from, to, 0);
        }
        await this.persistRoot(to);
        setCurrentStorageRoot(to);
        this.migration.status = 'done';
        this.migration.finishedAt = new Date().toISOString();
        this.logger.log(
          `[storage] 迁移完成：${this.migration.copiedFiles} 个文件，跳过 ${this.migration.skippedFiles} 个`,
        );
      } catch (error) {
        this.migration.status = 'failed';
        this.migration.error = error instanceof Error ? error.message : String(error);
        this.migration.finishedAt = new Date().toISOString();
        this.logger.error(`[storage] 迁移失败：${this.migration.error}`);
      }
    })();
  }

  private async copyTree(from: string, to: string, depth: number): Promise<void> {
    if (depth > 12) return; // 防御异常的目录层级
    const entries = await fsp.readdir(from, { withFileTypes: true });
    await fsp.mkdir(to, { recursive: true });
    for (const entry of entries) {
      const src = path.join(from, entry.name);
      const dest = path.join(to, entry.name);
      if (entry.isDirectory()) {
        await this.copyTree(src, dest, depth + 1);
      } else if (entry.isFile()) {
        const stat = await fsp.stat(src);
        const destStat = await fsp.stat(dest).catch(() => null);
        if (destStat && destStat.size === stat.size) {
          this.migration.skippedFiles += 1;
          continue;
        }
        await fsp.copyFile(src, dest);
        this.migration.copiedFiles += 1;
        this.migration.copiedBytes += stat.size;
      }
    }
  }

  getMigration(): MigrationState {
    return { ...this.migration };
  }

  private precheck(target?: string): string | null {
    const value = (target || '').trim();
    if (!value) return '请填写目录路径';
    if (!path.isAbsolute(value)) return '请填写绝对路径，例如 /data/uploads';
    const normalized = path.resolve(value);
    if (normalized === '/') return '不能使用根目录，请指定子目录';
    if (FORBIDDEN_PREFIXES.some((prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`))) {
      return `不能使用系统目录：${normalized}`;
    }
    return null;
  }
}

/** 挂载检测异常时不阻断业务（返回「持久」以免误伤裸机部署） */
async function inspectSafely(target: string): Promise<MountInspection> {
  try {
    return await inspectMount(target);
  } catch {
    return {
      mountPath: '',
      fs: 'unknown',
      source: 'unknown',
      inContainer: false,
      onContainerRoot: false,
      volatile: false,
      persists: true,
      reason: null,
    };
  }
}


/** statfs 不可用时返回 null，不影响页面展示 */
async function statfsSafe(dir: string): Promise<{ totalBytes: number; freeBytes: number } | null> {
  try {
    const stats = await fsp.statfs(dir);
    return {
      totalBytes: Number(stats.blocks) * Number(stats.bsize),
      freeBytes: Number(stats.bavail) * Number(stats.bsize),
    };
  } catch {
    return null;
  }
}

/** 统计目录占用（最多扫描 5 万个文件，避免大目录拖慢接口） */
async function measureUsage(root: string): Promise<{ bytes: number; files: number; truncated: boolean }> {
  if (!fs.existsSync(root)) return { bytes: 0, files: 0, truncated: false };
  let bytes = 0;
  let files = 0;
  let truncated = false;
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop() as string;
    let entries: fs.Dirent[];
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (files >= 50_000) {
        truncated = true;
        break;
      }
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        const stat = await fsp.stat(full).catch(() => null);
        if (stat) {
          bytes += stat.size;
          files += 1;
        }
      }
    }
    if (truncated) break;
  }
  return { bytes, files, truncated };
}

/** 列出可写挂载点：客户挂载数据盘后可直接在下拉里选择 */
async function listWritableMounts(): Promise<StorageInfo['mounts']> {
  const result: StorageInfo['mounts'] = [];
  try {
    const raw = await fsp.readFile('/proc/mounts', 'utf8');
    const seen = new Set<string>();
    for (const line of raw.split('\n')) {
      const [device, mountPoint, fsType] = line.split(' ');
      if (!mountPoint || seen.has(mountPoint)) continue;
      if (!mountPoint.startsWith('/')) continue;
      if (['proc', 'sysfs', 'devpts', 'tmpfs', 'cgroup', 'cgroup2', 'mqueue', 'overlay'].includes(fsType)) continue;
      if (FORBIDDEN_PREFIXES.some((prefix) => mountPoint === prefix || mountPoint.startsWith(`${prefix}/`))) continue;
      if (mountPoint.startsWith('/var/lib/docker')) continue;
      const writable = await fsp
        .access(mountPoint, fs.constants.W_OK)
        .then(() => true)
        .catch(() => false);
      if (!writable) continue;
      seen.add(mountPoint);
      const disk = await statfsSafe(mountPoint);
      result.push({
        path: mountPoint,
        fs: `${fsType}`,
        totalBytes: disk?.totalBytes ?? null,
        freeBytes: disk?.freeBytes ?? null,
      });
      void device;
    }
  } catch {
    // 非 Linux 或权限不足：返回空列表即可
  }
  return result.slice(0, 12);
}

/**
 * 推荐存储位置：把「技术路径」翻译成「选哪块盘」。
 *
 * 候选来源：
 *   1. /host-disks/*   宿主机数据盘（默认挂载宿主机 /mnt）
 *   2. 其它可写挂载点   如 /data、独立挂载的备份盘
 *   3. /data           部署时预留的数据目录
 *   4. /app/uploads    系统默认卷（当前默认）
 *
 * 落在容器可写层或 tmpfs 上的候选会被剔除，保证列表里每一项都能长期保存。
 */
async function listSuggestions(currentRoot: string): Promise<StorageInfo['suggestions']> {
  const out: StorageInfo['suggestions'] = [];
  const seen = new Set<string>();

  const add = async (target: string, label: string, hint: string) => {
    const resolved = path.resolve(target);
    if (seen.has(resolved)) return;
    seen.add(resolved);
    const inspection = await inspectMount(resolved);
    if (!inspection.persists) return;
    const disk = await statfsSafe(inspection.mountPath || resolved);
    out.push({
      path: resolved,
      label,
      hint,
      totalBytes: disk?.totalBytes ?? null,
      freeBytes: disk?.freeBytes ?? null,
      persists: true,
      current: resolved === path.resolve(currentRoot),
    });
  };

  // 1) 宿主机 /mnt 下的每个数据盘目录
  try {
    const entries = await fsp.readdir('/host-disks', { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const candidate = path.join('/host-disks', entry.name);
      const writable = await fsp
        .access(candidate, fs.constants.W_OK)
        .then(() => true)
        .catch(() => false);
      if (!writable) continue;
      await add(path.join(candidate, 'servhub-files'), `数据盘 ${entry.name}`, '推荐：容量大、独立于系统盘');
    }
  } catch {
    // 没有 /host-disks 或不可读，忽略
  }

  // 2) 其它可写挂载点（/host-disks 与 /data 已单独处理，避免出现技术名标签）
  for (const mount of await listWritableMounts()) {
    if (mount.path.startsWith('/app')) continue;
    if (mount.path === '/host-disks' || mount.path === '/data') continue;
    await add(
      path.join(mount.path, 'servhub-files'),
      `数据盘 ${path.basename(mount.path) || '扩展盘'}`,
      '推荐：容量大、独立于系统盘',
    );
  }

  // 3) 部署预留的数据目录
  const dataWritable = await fsp
    .access('/data', fs.constants.W_OK)
    .then(() => true)
    .catch(() => false);
  if (dataWritable) {
    await add('/data/servhub-files', '服务器数据目录', '推荐：独立于系统盘，容量更可控');
  }

  // 4) 系统默认卷
  await add('/app/uploads', '默认位置（系统盘）', '开箱即用，容量与系统盘共用');

  return out.sort((a, b) => (b.freeBytes ?? 0) - (a.freeBytes ?? 0)).slice(0, 6);
}
