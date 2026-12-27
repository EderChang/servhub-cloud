import { useThemeStore } from '../stores/theme';

/**
 * 图表主题名：经典蓝绿方案使用独立注册的 servhub-classic-* 主题，
 * 其余方案继续使用原有的 servhub-light / servhub-dark。
 */
export function useChartTheme(): string {
  const mode = useThemeStore((state) => state.mode);
  const scheme = useThemeStore((state) => state.scheme);
  if (scheme === 'classic') {
    return mode === 'dark' ? 'servhub-classic-dark' : 'servhub-classic-light';
  }
  return mode === 'dark' ? 'servhub-dark' : 'servhub-light';
}
