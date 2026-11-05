// 上传进度条：统一的进度展示、取消、失败原因与「继续等待」交互。
//
// 设计要点：
// 1. 进度来自 axios 的 onUploadProgress（真实字节数），不做事后模拟百分比。
// 2. 支持随时取消：通过 AbortController 中断请求，状态标记为「已取消」。
// 3. 失败保留在列表里并显示原因，提供「重试」，不吞掉错误。
// 4. 长时间没有进展时**不自动中断**，而是询问「继续等待 / 取消上传」，
//    避免大文件在慢网络下被超时直接掐断。
import { useCallback, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Alert, Button, Progress, Space, Typography, theme } from 'antd';

export type UploadTaskStatus = 'uploading' | 'done' | 'error' | 'cancelled';

export interface UploadTask {
  id: string;
  name: string;
  scope?: string;
  size: number;
  loaded: number;
  percent: number;
  status: UploadTaskStatus;
  /** 失败原因或取消说明 */
  reason?: string;
  /** 长时间无进展，等待用户决定是否继续等待 */
  stalled: boolean;
}

export interface UploadContext {
  signal: AbortSignal;
  /** 上报进度；total 缺省时使用文件大小 */
  onProgress: (loaded: number, total?: number) => void;
}

interface UploadInput {
  name: string;
  size: number;
  /** 用于把进度条渲染到指定位置（如某张铃声卡片内） */
  scope?: string;
}

type UploadExecutor<T> = (context: UploadContext) => Promise<T>;

interface RunnerRecord {
  executor: UploadExecutor<unknown>;
  controller: AbortController;
  name: string;
  size: number;
  scope?: string;
  stallTimer: number;
  dismissTimer: number;
}

/** 把任意异常归一成可读原因，避免只显示 "Error" */
export function describeUploadError(error: unknown): string {
  const err = error as {
    message?: string;
    code?: string;
    response?: { status?: number; data?: { message?: string; error?: { message?: string } } };
  };
  const backendMessage = err?.response?.data?.error?.message
    ?? err?.response?.data?.message;
  if (backendMessage) return backendMessage;
  if (err?.code === 'ERR_CANCELED') return '已取消上传';
  if (err?.code === 'ERR_NETWORK') return '网络连接中断，请检查网络后重试';
  if (err?.message && err.message !== 'Network Error' && err.message !== 'canceled') {
    return err.message;
  }
  if (err?.response?.status === 413) return '文件超过服务器允许的大小';
  if (err?.response?.status === 401) return '登录已过期，请重新登录后重试';
  if (err?.response?.status === 403) return '没有上传权限';
  if (err?.response?.status && err.response.status >= 500) {
    return `服务器处理失败（${err.response.status}），请稍后重试`;
  }
  return '上传失败，请稍后重试';
}

function formatSize(bytes: number): string {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

let seq = 0;
function nextTaskId() {
  seq += 1;
  return `upload-${Date.now()}-${seq}`;
}

const DONE_AUTO_DISMISS_MS = 2600;

export function useUploadTasks(options?: { stallMs?: number }) {
  const stallMs = options?.stallMs ?? 20_000;
  const [tasks, setTasks] = useState<UploadTask[]>([]);
  const runners = useRef(new Map<string, RunnerRecord>());

  const patch = useCallback((id: string, changes: Partial<UploadTask>) => {
    setTasks((prev) => prev.map((task) => (task.id === id ? { ...task, ...changes } : task)));
  }, []);

  const dismiss = useCallback((id: string) => {
    const record = runners.current.get(id);
    if (record) {
      window.clearTimeout(record.stallTimer);
      window.clearTimeout(record.dismissTimer);
      runners.current.delete(id);
    }
    setTasks((prev) => prev.filter((task) => task.id !== id));
  }, []);

  const cancel = useCallback(
    (id: string) => {
      const record = runners.current.get(id);
      if (!record) return;
      window.clearTimeout(record.stallTimer);
      record.controller.abort();
      patch(id, { status: 'cancelled', stalled: false, reason: '已取消上传' });
    },
    [patch],
  );

  const execute = useCallback(
    async <T,>(id: string, input: UploadInput, executor: UploadExecutor<T>): Promise<T | null> => {
      const existing = runners.current.get(id);
      if (existing) {
        window.clearTimeout(existing.stallTimer);
        window.clearTimeout(existing.dismissTimer);
        existing.controller.abort();
      }

      const controller = new AbortController();
      const record: RunnerRecord = {
        executor: executor as UploadExecutor<unknown>,
        controller,
        name: input.name,
        size: input.size,
        scope: input.scope,
        stallTimer: 0,
        dismissTimer: 0,
      };
      runners.current.set(id, record);

      const initial: UploadTask = {
        id,
        name: input.name,
        scope: input.scope,
        size: input.size,
        loaded: 0,
        percent: 0,
        status: 'uploading',
        stalled: false,
      };
      setTasks((prev) => {
        const rest = prev.filter((task) => task.id !== id);
        return [...rest, initial];
      });

      // 停滞看门狗：只提示，不中断请求
      const armStallTimer = () => {
        window.clearTimeout(record.stallTimer);
        record.stallTimer = window.setTimeout(() => {
          if (record.controller.signal.aborted) return;
          patch(id, { stalled: true });
        }, stallMs);
      };
      armStallTimer();

      const onProgress = (loaded: number, total?: number) => {
        const size = total && total > 0 ? total : record.size;
        const percent = size > 0 ? Math.min(99, Math.max(0, Math.round((loaded / size) * 100))) : 0;
        patch(id, { loaded, percent, stalled: false });
        armStallTimer();
      };

      try {
        const result = await executor({ signal: controller.signal, onProgress });
        window.clearTimeout(record.stallTimer);
        patch(id, { status: 'done', percent: 100, loaded: record.size, stalled: false });
        record.dismissTimer = window.setTimeout(() => dismiss(id), DONE_AUTO_DISMISS_MS);
        return result;
      } catch (error) {
        window.clearTimeout(record.stallTimer);
        if (controller.signal.aborted) {
          patch(id, { status: 'cancelled', stalled: false, reason: '已取消上传' });
          return null;
        }
        patch(id, { status: 'error', stalled: false, reason: describeUploadError(error) });
        return null;
      }
    },
    [dismiss, patch, stallMs],
  );

  /** 发起一次上传，返回结果；取消或失败返回 null（页面据此判断是否刷新） */
  const start = useCallback(
    <T,>(input: UploadInput, executor: UploadExecutor<T>): Promise<T | null> => {
      return execute(nextTaskId(), input, executor);
    },
    [execute],
  );

  const retry = useCallback(
    (id: string) => {
      const record = runners.current.get(id);
      if (!record) return;
      void execute(
        id,
        { name: record.name, size: record.size, scope: record.scope },
        record.executor,
      );
    },
    [execute],
  );

  /** 用户选择「继续等待」：清掉提示并重新计时 */
  const keepWaiting = useCallback(
    (id: string) => {
      const record = runners.current.get(id);
      patch(id, { stalled: false });
      if (!record) return;
      window.clearTimeout(record.stallTimer);
      record.stallTimer = window.setTimeout(() => {
        if (record.controller.signal.aborted) return;
        patch(id, { stalled: true });
      }, stallMs * 2);
    },
    [patch, stallMs],
  );

  const tasksFor = useCallback(
    (scope?: string) => tasks.filter((task) => (scope ? task.scope === scope : true)),
    [tasks],
  );

  const activeCount = useMemo(
    () => tasks.filter((task) => task.status === 'uploading').length,
    [tasks],
  );

  return { tasks, tasksFor, activeCount, start, cancel, retry, keepWaiting, dismiss };
}

export interface UploadTaskListProps {
  tasks: UploadTask[];
  onCancel: (id: string) => void;
  onRetry: (id: string) => void;
  onKeepWaiting: (id: string) => void;
  onDismiss: (id: string) => void;
  /** 紧凑模式：用于表单内小区域 */
  compact?: boolean;
  style?: CSSProperties;
}

export function UploadTaskList({
  tasks,
  onCancel,
  onRetry,
  onKeepWaiting,
  onDismiss,
  compact,
  style,
}: UploadTaskListProps) {
  const { token } = theme.useToken();
  if (tasks.length === 0) return null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: compact ? 6 : 10, ...style }}>
      {tasks.map((task) => {
        const failed = task.status === 'error';
        const cancelled = task.status === 'cancelled';
        const done = task.status === 'done';
        const progressStatus = failed || cancelled ? 'exception' : done ? 'success' : 'active';
        return (
          <div
            key={task.id}
            role="status"
            aria-live="polite"
            style={{
              padding: compact ? '6px 8px' : '8px 10px',
              borderRadius: token.borderRadiusSM,
              background: token.colorFillAlter,
              border: `1px solid ${
                failed ? token.colorErrorBorder : cancelled ? token.colorBorder : token.colorBorderSecondary
              }`,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Typography.Text ellipsis style={{ flex: 1, fontSize: 13 }} title={task.name}>
                {task.name}
              </Typography.Text>
              <Typography.Text type="secondary" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
                {formatSize(task.loaded)} / {formatSize(task.size)}
              </Typography.Text>
              {task.status === 'uploading' && (
                <Button type="link" size="small" danger onClick={() => onCancel(task.id)}>
                  取消
                </Button>
              )}
              {failed && (
                <Space size={0}>
                  <Button type="link" size="small" onClick={() => onRetry(task.id)}>
                    重试
                  </Button>
                  <Button type="link" size="small" onClick={() => onDismiss(task.id)}>
                    关闭
                  </Button>
                </Space>
              )}
              {cancelled && (
                <Space size={0}>
                  <Button type="link" size="small" onClick={() => onRetry(task.id)}>
                    重新上传
                  </Button>
                  <Button type="link" size="small" onClick={() => onDismiss(task.id)}>
                    关闭
                  </Button>
                </Space>
              )}
            </div>

            <Progress
              percent={done ? 100 : task.percent}
              status={progressStatus}
              size="small"
              showInfo={task.status === 'uploading' || done}
              strokeWidth={6}
              style={{ marginBottom: 0 }}
            />

            {failed && (
              <Typography.Text type="danger" style={{ fontSize: 12 }}>
                上传失败：{task.reason || '未知原因'}
              </Typography.Text>
            )}
            {cancelled && (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                已取消上传，可重新上传。
              </Typography.Text>
            )}
            {task.stalled && task.status === 'uploading' && (
              <Alert
                type="warning"
                showIcon
                style={{ marginTop: 6 }}
                message="上传较慢，已长时间没有进展"
                description="为避免误中断，系统不会自动取消。可以继续等待，或取消本次上传。"
                action={
                  <Space direction="vertical" size={4}>
                    <Button size="small" onClick={() => onKeepWaiting(task.id)}>
                      继续等待
                    </Button>
                    <Button size="small" danger onClick={() => onCancel(task.id)}>
                      取消上传
                    </Button>
                  </Space>
                }
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

export default UploadTaskList;
