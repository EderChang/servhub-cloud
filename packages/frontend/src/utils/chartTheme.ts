import { useThemeStore } from '../stores/theme';

/**
 * 图表主题名：CMCC 方案使用独立注册的 servhub-cmcc-* 主题，
 * 其余方案继续使用原有的 servhub-light / servhub-dark。
 */
export function useChartTheme(): string {
  const mode = useThemeStore((state) => state.mode);
  const scheme = useThemeStore((state) => state.scheme);
  if (scheme === 'cmcc') {
    return mode === 'dark' ? 'servhub-cmcc-dark' : 'servhub-cmcc-light';
  }
  return mode === 'dark' ? 'servhub-dark' : 'servhub-light';
}
