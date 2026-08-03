// Axios HTTP 客户端
import axios, {
  type AxiosInstance,
  type AxiosRequestConfig,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios';
import { message } from 'antd';
import qs from 'qs';

// 后端响应格式 (来自 NestJS TransformInterceptor)
// 实际数据在 data 字段内
export interface ApiEnvelope<T = unknown> {
  success: boolean;
  data?: T;
  message?: unknown;
  error?: {
    code: string;
    message?: unknown;
    details?: unknown;
  } | string;
}

type ApiErrorObject = Record<string, unknown>;

function readErrorMessage(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed || undefined;
  }
  if (Array.isArray(value)) {
    const messages = value.map(readErrorMessage).filter(Boolean) as string[];
    return messages.length ? messages.join('; ') : undefined;
  }
  if (value && typeof value === 'object') {
    const record = value as ApiErrorObject;
    for (const key of ['message', 'error', 'detail', 'details']) {
      const nested = readErrorMessage(record[key]);
      if (nested) return nested;
    }
  }
  return undefined;
}

function extractApiErrorMessage(data: unknown, fallback?: unknown): string {
  if (data && typeof data === 'object') {
    const record = data as ApiErrorObject;
    // Nest 的标准错误体是 { error: { code, message } }。
    if (record.error && typeof record.error === 'object') {
      const nested = readErrorMessage(record.error);
      if (nested) return nested;
    }
    // 兼容 { message: { code, message } } 和普通字符串 message。
    const messageValue = readErrorMessage(record.message);
    if (messageValue) return messageValue;
    const errorValue = readErrorMessage(record.error);
    if (errorValue) return errorValue;
    const detailValue = readErrorMessage(record.detail ?? record.details);
    if (detailValue) return detailValue;
  }
  return readErrorMessage(fallback) ?? '网络错误';
}

function extractApiErrorCode(data: unknown): string | undefined {
  if (!data || typeof data !== 'object') return undefined;
  const record = data as ApiErrorObject;
  const nested = record.error && typeof record.error === 'object'
    ? (record.error as ApiErrorObject).code
    : undefined;
  const code = nested ?? record.code;
  return typeof code === 'string' && code.trim() ? code : undefined;
}

function normalizeApiError(error: unknown, data: unknown, fallback?: unknown): Error {
  const messageText = extractApiErrorMessage(data, fallback);
  const code = extractApiErrorCode(data);
  if (error instanceof Error) {
    // 保留 AxiosError 的 response/config 等字段，同时让页面 catch 能拿到真实后端提示。
    error.message = messageText;
    if (code) (error as Error & { apiCode?: string }).apiCode = code;
    return error;
  }
  const normalized = new Error(messageText) as Error & { apiCode?: string };
  if (code) normalized.apiCode = code;
  return normalized;
}

// 取消上一次未完成请求的 token (仅用于示例: 暂未启用)
const client: AxiosInstance = axios.create({
  baseURL: '/api',
  timeout: 30000,
  headers: {
    'Content-Type': 'application/json',
  },
  paramsSerializer: (params) =>
    qs.stringify(params, { arrayFormat: 'indices', allowDots: false, skipNulls: true }),
});
client.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    const token = sessionStorage.getItem('accessToken');
    if (token) {
      config.headers.set('Authorization', `Bearer ${token}`);
    }
    const apiToken = sessionStorage.getItem('apiToken');
    if (apiToken) {
      config.headers.set('X-API-Token', apiToken);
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
      const msg = extractApiErrorMessage(envelope, '请求失败');
      message.error(msg);
      return Promise.reject(normalizeApiError(new Error(msg), envelope, msg));
    }
    return envelope.data as unknown as AxiosResponse;
  },
  async (err) => {
    const originalRequest = err.config as InternalAxiosRequestConfig & {
      _retry?: boolean;
    };
    const status = err.response?.status;
    const url = err.config?.url ?? '';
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
        const refreshToken = sessionStorage.getItem('refreshToken');
        if (!refreshToken) throw new Error('No refresh token');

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

        const res = await axios.post<ApiEnvelope<{
          accessToken: string;
          refreshToken: string;
          sessionExpiresAt?: string;
          sessionPolicy?: unknown;
        }>>(
          '/api/auth/refresh',
          { refreshToken },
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
        onTokenRefreshed(data.accessToken);
        originalRequest.headers.set('Authorization', `Bearer ${data.accessToken}`);
        return client(originalRequest);
      } catch (e: any) {
        onTokenRefreshed(null);
        // 刷新失败, 跳转登录
        sessionStorage.removeItem('accessToken');
        sessionStorage.removeItem('refreshToken');
        sessionStorage.removeItem('user');
        sessionStorage.removeItem('sessionPolicy');
        sessionStorage.removeItem('sessionExpiresAt');
        if (window.location.pathname !== '/login') {
          const code = e?.response?.data?.error?.code ?? e?.message;
          const logoutMessage = code === 'SESSION_REPLACED'
            ? '该账号已在其他设备登录，当前设备已下线'
            : code === 'SESSION_IDLE_TIMEOUT'
              ? '长时间未操作，系统已自动退出'
              : code === 'TOKEN_REFRESH_DISABLED'
                ? '登录令牌已到期，请重新登录'
                : '登录已过期，请重新登录';
          message.warning(logoutMessage);
          window.location.href = '/login';
        }
        return Promise.reject(e);
      } finally {
        isRefreshing = false;
      }
    }

    // 解析错误响应体 (必须在 403 检查之前声明, 避免 TDZ 问题)
    const envelope = err.response?.data as ApiEnvelope | undefined;

    // 403 LICENSE_REQUIRED - 授权未激活或过期，跳转激活页
    if (status === 403) {
      const code = extractApiErrorCode(envelope) ?? err.response?.data?.code;
      if (code === 'LICENSE_REQUIRED' && !window.location.pathname.startsWith('/activate')) {
        window.location.href = '/activate';
        return Promise.reject(normalizeApiError(err, envelope, '系统授权无效'));
      }
      // 403 权限不足：不弹 toast，由调用方自行处理（如 Promise.allSettled 捕获）
      return Promise.reject(normalizeApiError(err, envelope, '没有访问此资源的权限'));
    }

    // 业务错误统一提示 (401 除外，已在上方处理)
    const msg = extractApiErrorMessage(err.response?.data, err.message ?? '网络错误');
    if (status !== 401 && !silentError) message.error(msg);
    return Promise.reject(normalizeApiError(err, err.response?.data, msg));
  },
);
export function request<T = unknown>(config: AxiosRequestConfig): Promise<T> {
  return client(config) as unknown as Promise<T>;
}

export default client;
