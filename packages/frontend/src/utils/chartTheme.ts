import { useThemeStore } from '../stores/theme';

/**
 * 图表主题名：原主题与 Meta 方案统一使用 servhub-light / servhub-dark。
 */
export function useChartTheme(): string {
  const mode = useThemeStore((state) => state.mode);
  return mode === 'dark' ? 'servhub-dark' : 'servhub-light';
}
