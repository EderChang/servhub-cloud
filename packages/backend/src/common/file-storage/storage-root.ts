/**
 * 上传/附件根目录的运行时状态。
 *
 * 单独放一个模块，避免 storage.service 与 attachments.service 互相 import 形成环。
 * 启动时由 StorageService 初始化，修改设置后由它更新。
 */

let currentRoot: string | null = null;

/** 由 StorageService 在启动与变更时写入 */
export function setCurrentStorageRoot(root: string): void {
  currentRoot = root;
}

/** 附件、导出等文件读写统一从这里取根目录 */
export function getCurrentStorageRoot(): string {
  if (currentRoot) return currentRoot;
  // 兜底：StorageService 尚未初始化（例如脚本直接调用附件函数）
  return process.env.STORAGE_ROOT || process.env.UPLOAD_DIR || './uploads';
}
