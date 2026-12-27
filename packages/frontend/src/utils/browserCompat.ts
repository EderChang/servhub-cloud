/**
 * 常见浏览器兼容补齐：在 React 渲染前加载。
 * 重点覆盖旧版 Chromium/360/QQ 极速模式等缺少 ResizeObserver 的环境，
 * 避免 antd / 图表 / 工作台布局组件在启动时抛错白屏。
 */
type ResizeCallback = (entries: ResizeObserverEntry[], observer: ResizeObserver) => void;

if (typeof window !== 'undefined' && typeof (window as unknown as { ResizeObserver?: unknown }).ResizeObserver === 'undefined') {
  class ResizeObserverPolyfill {
    private readonly callback: ResizeCallback;
    private readonly targets = new Set<Element>();
    private scheduled = false;

    constructor(callback: ResizeCallback) {
      this.callback = callback;
    }

    private readonly onResize = () => this.schedule();

    observe(target: Element): void {
      if (!target) return;
      this.targets.add(target);
      window.removeEventListener('resize', this.onResize);
      window.addEventListener('resize', this.onResize);
      this.schedule();
    }

    unobserve(target: Element): void {
      this.targets.delete(target);
    }

    disconnect(): void {
      this.targets.clear();
      window.removeEventListener('resize', this.onResize);
    }

    private schedule(): void {
      if (this.scheduled) return;
      this.scheduled = true;
      window.setTimeout(() => {
        this.scheduled = false;
        const entries = Array.from(this.targets).map((target) => {
          const rect = target.getBoundingClientRect();
          return {
            target,
            contentRect: rect,
            borderBoxSize: [{ inlineSize: rect.width, blockSize: rect.height }],
            contentBoxSize: [{ inlineSize: rect.width, blockSize: rect.height }],
            devicePixelContentBoxSize: [],
          } as unknown as ResizeObserverEntry;
        });
        if (entries.length) this.callback(entries, this as unknown as ResizeObserver);
      }, 0);
    }
  }

  (window as unknown as { ResizeObserver: typeof ResizeObserver }).ResizeObserver =
    ResizeObserverPolyfill as unknown as typeof ResizeObserver;
}
