import { useEffect, useRef, useState } from 'react';
import { biCenterApi, errorText } from '../../api/biCenter';
import type { QueryInput, QueryResult } from './types';

export interface ChartQueryState {
  loading: boolean;
  result: QueryResult | null;
  error: string | null;
}

export function isQueryRunnable(query?: QueryInput | null): boolean {
  if (!query || !query.tableId) return false;
  if (query.detail) return true;
  return Boolean((query.dimensions && query.dimensions.length > 0) || (query.measures && query.measures.length > 0));
}

/**
 * 图表取数 Hook：
 * - 后台登录态走 /bi-center/query
 * - 公开分享页传入 shareToken（+密码）走公开查询接口
 * 返回上一次结果直到新结果到达，避免看板刷新时闪烁。
 */
export function useChartQuery(
  query: QueryInput | null | undefined,
  options?: {
    shareToken?: string;
    sharePassword?: string;
    enabled?: boolean;
    debounceMs?: number;
    refreshKey?: number;
  },
): ChartQueryState {
  const enabled = options?.enabled !== false;
  const debounceMs = options?.debounceMs ?? 0;
  const shareToken = options?.shareToken;
  const sharePassword = options?.sharePassword;
  const refreshKey = options?.refreshKey ?? 0;
  const runnable = isQueryRunnable(query);
  const key = runnable ? JSON.stringify(query) : '';
  const [state, setState] = useState<ChartQueryState>({ loading: false, result: null, error: null });
  const requestSeq = useRef(0);

  useEffect(() => {
    if (!enabled || !runnable || !query) {
      setState({ loading: false, result: null, error: null });
      return;
    }
    const seq = requestSeq.current + 1;
    requestSeq.current = seq;
    setState((prev) => ({ ...prev, loading: true, error: null }));
    const timer = window.setTimeout(async () => {
      try {
        const result = shareToken
          ? await biCenterApi.publicQuery(shareToken, sharePassword, query)
          : await biCenterApi.query(query);
        if (requestSeq.current !== seq) return;
        setState({ loading: false, result, error: null });
      } catch (error) {
        if (requestSeq.current !== seq) return;
        setState((prev) => ({ loading: false, result: prev.result, error: errorText(error, '数据查询失败') }));
      }
    }, Math.max(0, debounceMs));
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled, shareToken, sharePassword, refreshKey, debounceMs]);

  return state;
}
