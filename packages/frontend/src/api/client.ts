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
  message?: string;
  error?: {
    code: string;
    message: string;
    details?: unknown;
  };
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
      const msg = envelope.error?.message ?? envelope.message ?? '请求失败';
      message.error(msg);
      return Promise.reject(new Error(msg));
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

        const res = await axios.post<ApiEnvelope<{ accessToken: string; refreshToken: string }>>(
          '/api/auth/refresh',
          { refreshToken },
        );
        const data = res.data?.data;
        if (!data?.accessToken) throw new Error('Refresh failed');

        sessionStorage.setItem('accessToken', data.accessToken);
        sessionStorage.setItem('refreshToken', data.refreshToken);
        onTokenRefreshed(data.accessToken);
        originalRequest.headers.set('Authorization', `Bearer ${data.accessToken}`);
        return client(originalRequest);
      } catch (e) {
        onTokenRefreshed(null);
        // 刷新失败, 跳转登录
        sessionStorage.removeItem('accessToken');
        sessionStorage.removeItem('refreshToken');
        sessionStorage.removeItem('user');
        if (window.location.pathname !== '/login') {
          message.warning('登录已过期, 请重新登录');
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
      const code = envelope?.error?.code ?? err.response?.data?.code;
      if (code === 'LICENSE_REQUIRED' && !window.location.pathname.startsWith('/activate')) {
        window.location.href = '/activate';
        return Promise.reject(err);
      }
    }

    // 业务错误统一提示
    const msg =
      envelope?.error?.message ??
      envelope?.message ??
      err.response?.data?.message ??
      err.message ??
      '网络错误';
    if (status !== 401 && !silentError) message.error(msg);
    return Promise.reject(err);
  },
);
export function request<T = unknown>(config: AxiosRequestConfig): Promise<T> {
  return client(config) as unknown as Promise<T>;
}

export default client;
