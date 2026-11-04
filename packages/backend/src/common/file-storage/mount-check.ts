/**
 * 挂载归属检测：判断一个目录是否真的落在「持久化存储」上。
 *
 * 背景：容器里的根文件系统是 overlay，写在 / 下的普通目录只是容器可写层，
 * 容器重建即丢失。只有绑定挂载（宿主机数据盘）或命名卷才是持久的。
 *
 * 判定规则（按最长前缀匹配挂载点）：
 *   - 目标在 `/` 且运行于容器内（或根为 overlay）→ 容器可写层，不可持久
 *   - 目标在 tmpfs / ramfs 上 → 内存盘，重启即丢
 *   - 其余（数据盘绑定挂载、命名卷）→ 持久
 *
 * 裸机部署（非容器）根文件系统本身就是持久的，不拦截。
 */

import * as fs from 'node:fs';
import fsp from 'node:fs/promises';
import * as path from 'node:path';

export interface MountEntry {
  path: string;
  fs: string;
  source: string;
}

export interface MountInspection {
  /** 目标目录所在的最长前缀挂载点 */
  mountPath: string;
  fs: string;
  source: string;
  inContainer: boolean;
  /** 落在容器可写层 */
  onContainerRoot: boolean;
  /** 临时文件系统（tmpfs 等），重启丢失 */
  volatile: boolean;
  /** 是否可安全存放业务数据 */
  persists: boolean;
  /** 拒绝原因，persists=true 时为 null */
  reason: string | null;
}

/** 解析 /proc/mounts；非 Linux 返回空数组 */
export async function readMounts(): Promise<MountEntry[]> {
  try {
    const raw = await fsp.readFile('/proc/mounts', 'utf8');
    return raw
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [source, mountPoint, fsType] = line.split(' ');
        return {
          path: decodeMountField(mountPoint || ''),
          source: decodeMountField(source || ''),
          fs: fsType || 'unknown',
        };
      })
      .filter((entry) => entry.path.startsWith('/'));
  } catch {
    return [];
  }
}

/** /proc/mounts 里空格等字符会被转义成 \040 形式 */
function decodeMountField(value: string): string {
  return value.replace(/\\(\d{3})/g, (_match, code) => String.fromCharCode(parseInt(code, 8)));
}

export function isInContainer(): boolean {
  if (process.env.STORAGE_FORCE_CONTAINER === 'true') return true;
  if (process.env.STORAGE_FORCE_CONTAINER === 'false') return false;
  return fs.existsSync('/.dockerenv');
}

function isUnder(target: string, parent: string): boolean {
  if (target === parent) return true;
  const base = parent.endsWith('/') ? parent : `${parent}/`;
  return target.startsWith(base);
}

export async function inspectMount(target: string): Promise<MountInspection> {
  const resolved = path.resolve(target);
  const mounts = await readMounts();
  const inContainer = isInContainer();

  let best: MountEntry = { path: '/', fs: 'unknown', source: 'unknown' };
  for (const mount of mounts) {
    if (isUnder(resolved, mount.path) && mount.path.length >= best.path.length) {
      best = mount;
    }
  }

  // 容器内写在 / 上 = 可写层；裸机的 / 是真实磁盘，不拦截
  const onContainerRoot = best.path === '/' && (inContainer || best.fs === 'overlay');
  const volatile = /^(tmpfs|ramfs|devtmpfs)$/.test(best.fs);

  let reason: string | null = null;
  if (onContainerRoot) {
    reason =
      '该路径位于容器可写层，容器重建后文件会丢失。请先把宿主机数据盘挂载到容器（compose 已内置 ${DATA_ROOT}:/data），再选择挂载点下的目录，例如 /data/uploads';
  } else if (volatile) {
    reason = `该路径位于临时文件系统（${best.fs}），重启即丢失，不能用于存放业务文件`;
  }

  return {
    mountPath: best.path,
    fs: best.fs,
    source: best.source,
    inContainer,
    onContainerRoot,
    volatile,
    persists: reason === null,
    reason,
  };
}

/** 是否允许在非 Linux 环境跳过挂载检测（仅供本地开发） */
export function persistenceCheckDisabled(): boolean {
  return process.env.STORAGE_SKIP_MOUNT_CHECK === 'true';
}
