// Axios HTTP 客户端
import axios, {
  type AxiosInstance,
  type AxiosRequestConfig,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios';
import { message } from 'antd';
import qs from 'qs';
import { withBase } from '../utils/basePath';
import { broadcastLogout, broadcastSessionUpdate, withRefreshLock } from '../utils/tabSession';

// 后端响应格式 (来自 NestJS TransformInterceptor)
// 实际数据在 data 字段内
export interface ApiEnvelope<T = unknown> {
  success: boolean;
  data?: T;
  message?: string;
  error?: {
    code: string;
    message: string;
    details?: unknown;
  };
}

// 长请求（导出/导入等）超时时间
export const LONG_REQUEST_TIMEOUT = 120_000;

// 取消上一次未完成请求的 token (仅用于示例: 暂未启用)
// baseURL 跟随构建 base（VITE_BASE_PATH）：默认 '/' 时为 /api，
// 子路径部署（如 /workspace/）时为 /workspace/api，与反代规则一致。
const client: AxiosInstance = axios.create({
  baseURL: `${import.meta.env.BASE_URL}api`,
  timeout: 60000,
  paramsSerializer: (params) =>
    qs.stringify(params, { arrayFormat: 'indices', allowDots: false, skipNulls: true }),
});
client.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    // 仅在非 FormData 上传时才设置 Content-Type: application/json；
    // 上传 FormData 时必须交给浏览器自动生成 multipart/form-data; boundary=...
    // 否则 multer 无法解析 body，@UploadedFile() 会拿到 undefined，报「请选择 Excel 文件」。
    if (!(config.data instanceof FormData)) {
      const ct = config.headers?.get?.('Content-Type');
      if (!ct) {
        config.headers.set('Content-Type', 'application/json');
      }
    }
    const token = sessionStorage.getItem('accessToken');
    if (token) {
      config.headers.set('Authorization', `Bearer ${token}`);
    }
    const apiToken = sessionStorage.getItem('apiToken');
    if (apiToken) {
      config.headers.set('X-API-Token', apiToken);
    }
    // 多租户模式下的租户标识。single 模式后端会忽略该请求头，固定使用内置租户。
    const tenantId = sessionStorage.getItem('tenantId');
    if (tenantId) {
      config.headers.set('X-Tenant-Id', tenantId);
      // 认证链路额外在请求体里带一份：部分外层反向代理会丢弃自定义请求头，
      // 只靠 header 会让后端误判为「未指定租户」，登录时反复提示账号存在于多个租户。
      // 后端 ValidationPipe 对未声明字段只是静默剔除，不影响其它 DTO。
      const data = config.data;
      if (
        (config.url ?? '').includes('/auth/') &&
        data &&
        typeof data === 'object' &&
        !Array.isArray(data) &&
        !(data instanceof FormData) &&
        !(data instanceof URLSearchParams)
      ) {
        config.data = { ...(data as Record<string, unknown>), tenantCode: tenantId };
      }
    }
    return config;
  },
  (err) => Promise.reject(err),
);

// 是否正在刷新 token (避免并发刷新)
let isRefreshing = false;
let refreshSubscribers: Array<(token: string | null) => void> = [];

function onTokenRefreshed(token: string | null) {
  refreshSubscribers.forEach((cb) => cb(token));
  refreshSubscribers = [];
}
client.interceptors.response.use(
  (response: AxiosResponse<ApiEnvelope>) => {
    const envelope = response.data;
    // 兼容文件下载 (blob)
    if (response.config.responseType === 'blob') {
      return response.data as unknown as AxiosResponse;
    }
    // 业务错误
    if (envelope && envelope.success === false) {
      const msg = envelope.error?.message ?? envelope.message ?? '请求失败';
      message.error(msg);
      return Promise.reject(new Error(msg));
    }
    // 兼容两类成功响应：
    // 1. 新版统一响应信封 { success: true, data: ... }
    // 2. 旧版或业务直出对象 { success: true, message: ... }
    // 后者没有 data，若直接读取 envelope.data 会得到 undefined，随后页面访问
    // result.message 时就会抛出 “Cannot read properties of undefined”。
    if (envelope && typeof envelope === 'object' && Object.prototype.hasOwnProperty.call(envelope, 'data')) {
      return envelope.data as unknown as AxiosResponse;
    }
    return envelope as unknown as AxiosResponse;
  },
  async (err) => {
    const originalRequest = err.config as InternalAxiosRequestConfig & {
      _retry?: boolean;
    };
    const status = err.response?.status;
    const url = err.config?.url ?? '';

    // 主动取消（上传取消、页面卸载等）：静默拒绝，由调用方更新自己的状态
    if (axios.isCancel(err) || err.code === 'ERR_CANCELED') {
      return Promise.reject(err);
    }

    const silentError =
      err.config?.headers?.get?.('X-Silent-Error') === '1'
      || err.config?.headers?.['X-Silent-Error'] === '1';

    // 401 - 尝试刷新 token (排除登录/刷新接口本身)
    if (
      status === 401 &&
      !originalRequest._retry &&
      !url.includes('/auth/login') &&
      !url.includes('/auth/refresh')
    ) {
      if (isRefreshing) {
        return new Promise((resolve, reject) => {
          refreshSubscribers.push((token) => {
            if (!token) {
              reject(err);
              return;
            }
            originalRequest.headers.set('Authorization', `Bearer ${token}`);
            resolve(client(originalRequest));
          });
        });
      }

      originalRequest._retry = true;
      isRefreshing = true;
      try {
        const refreshTokenAtStart = sessionStorage.getItem('refreshToken');
        if (!refreshTokenAtStart) throw new Error('No refresh token');

        const cachedPolicy = sessionStorage.getItem('sessionPolicy');
        if (cachedPolicy) {
          try {
            const policy = JSON.parse(cachedPolicy) as { autoRefreshEnabled?: boolean };
            if (policy.autoRefreshEnabled === false) {
              throw new Error('TOKEN_REFRESH_DISABLED');
            }
          } catch (policyError) {
            if ((policyError as Error).message === 'TOKEN_REFRESH_DISABLED') throw policyError;
          }
        }

        // 多标签页共用一份会话：同一时刻只允许一个标签页刷新，其余标签页复用新令牌，
        // 否则刷新轮换（服务端会吊销同设备旧会话）会把兄弟标签页一起登出。
        const doRefresh = async (): Promise<string> => {
          const latestRefresh = sessionStorage.getItem('refreshToken');
          if (latestRefresh && latestRefresh !== refreshTokenAtStart) {
            const latestAccess = sessionStorage.getItem('accessToken');
            if (latestAccess) return latestAccess;
          }
          const res = await axios.post<ApiEnvelope<{
            accessToken: string;
            refreshToken: string;
            sessionExpiresAt?: string;
            sessionPolicy?: unknown;
          }>>(
            withBase('/api/auth/refresh'),
            { refreshToken: refreshTokenAtStart },
          );
          const data = res.data?.data;
          if (!data?.accessToken) throw new Error('Refresh failed');

          sessionStorage.setItem('accessToken', data.accessToken);
          sessionStorage.setItem('refreshToken', data.refreshToken);
          if (data.sessionExpiresAt) {
            sessionStorage.setItem('sessionExpiresAt', data.sessionExpiresAt);
          }
          if (data.sessionPolicy) {
            sessionStorage.setItem('sessionPolicy', JSON.stringify(data.sessionPolicy));
          }
          broadcastSessionUpdate();
          return data.accessToken;
        };

        const accessToken = await withRefreshLock(doRefresh);
        onTokenRefreshed(accessToken);
        originalRequest.headers.set('Authorization', `Bearer ${accessToken}`);
        return client(originalRequest);
      } catch (e: any) {
        onTokenRefreshed(null);
        // 刷新失败, 跳转登录
        sessionStorage.removeItem('accessToken');
        sessionStorage.removeItem('refreshToken');
        sessionStorage.removeItem('user');
        sessionStorage.removeItem('sessionPolicy');
        sessionStorage.removeItem('sessionExpiresAt');
        const code = e?.response?.data?.error?.code ?? e?.message;
        // 会话已被服务端判定失效（被其他设备顶下线 / 过期 / 空闲超时）时，
        // 同浏览器的其他标签页也一起退出，避免留下看似还能用的页面
        if (typeof code === 'string' && (code.startsWith('SESSION_') || code === 'TOKEN_REFRESH_DISABLED')) {
          broadcastLogout();
        }
        if (window.location.pathname !== withBase('/login')) {
          const logoutMessage = code === 'SESSION_REPLACED'
            ? '该账号已在其他设备登录，当前设备已下线'
            : code === 'SESSION_IDLE_TIMEOUT'
              ? '长时间未操作，系统已自动退出'
              : code === 'TOKEN_REFRESH_DISABLED'
                ? '登录令牌已到期，请重新登录'
                : '登录已过期，请重新登录';
          message.warning(logoutMessage);
          window.location.href = withBase('/login');
        }
        return Promise.reject(e);
      } finally {
        isRefreshing = false;
      }
    }

    const timedOut = err.code === 'ECONNABORTED'
      || String(err.message ?? '').toLowerCase().includes('timeout');
    if (timedOut) {
      const timeoutMs = Number(err.config?.timeout) || 60_000;
      const timeoutSeconds = Math.max(1, Math.round(timeoutMs / 1000));
      const timeoutMessage = `请求处理时间较长（已等待 ${timeoutSeconds} 秒），请稍后重试；导入或同步任务可缩小单次数据量`;
      if (!silentError) message.error(timeoutMessage);
      return Promise.reject(new Error(timeoutMessage));
    }

    // 解析错误响应体 (必须在 403 检查之前声明, 避免 TDZ 问题)
    const envelope = err.response?.data as ApiEnvelope | undefined;

    // 403 LICENSE_REQUIRED - 授权未激活或过期，跳转激活页
    if (status === 403) {
      const code = envelope?.error?.code ?? err.response?.data?.code;
      if (code === 'LICENSE_REQUIRED' && !window.location.pathname.startsWith(withBase('/activate'))) {
        window.location.href = withBase('/activate');
        return Promise.reject(err);
      }
      // 等保二级：首次登录/口令过期需强制改密
      if (code === 'PASSWORD_CHANGE_REQUIRED' && !window.location.pathname.startsWith(withBase('/profile'))) {
        window.location.href = withBase('/profile?forceChange=1');
        return Promise.reject(err);
      }
      // 403 权限不足：不弹 toast，由调用方自行处理（如 Promise.allSettled 捕获）
      return Promise.reject(err);
    }

    // 业务错误统一提示 (401 除外，已在上方处理)
    let msg =
      envelope?.error?.message ??
      envelope?.message ??
      err.response?.data?.message ??
      err.message ??
      '网络错误';

    // 若包含字段级错误 details [{field,message}]，拼接成可读信息
    const fieldErrors = (envelope?.error as { details?: unknown })?.details as unknown;
    if (
      Array.isArray(fieldErrors)
      && fieldErrors.length > 0
      && fieldErrors.every((item) => typeof item === 'object' && item !== null && 'message' in item)
    ) {
      const lines = fieldErrors
        .map((item) => {
          const f = item as { field?: string; message: string; row?: number };
          if (f.row != null) return `第${f.row}行: ${f.message}`;
          if (f.field) return `${f.field}: ${f.message}`;
          return f.message;
        })
        .slice(0, 6);
      const tail = fieldErrors.length > lines.length ? `（另有${fieldErrors.length - lines.length}项错误）` : '';
      msg = `${msg}：${lines.join('；')}${tail}`;
      // 将原始字段错误挂到 err 上，供页面回填到表单
      if (err && typeof err === 'object') {
        (err as unknown as { fieldErrors?: unknown[] }).fieldErrors = fieldErrors;
      }
    }

    if (status !== 401 && !silentError) message.error(msg);
    // 保留 AxiosError 上的 status/response 等上下文，供激活页等调用方判断；
    // 同时把 message 归一成后端返回的可读错误。
    if (err && typeof err === 'object') err.message = msg;
    return Promise.reject(err instanceof Error ? err : new Error(msg));
  },
);
export function request<T = unknown>(config: AxiosRequestConfig): Promise<T> {
  return client(config) as unknown as Promise<T>;
}

export default client;
