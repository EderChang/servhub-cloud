import dayjs from 'dayjs';

function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char] || char));
}

/**
 * 把当前看板 DOM 导出为单文件 HTML 快照：canvas 图表转图片、输入框值同步、样式内联。
 * 经典看板与新版看板共用同一实现，避免两套导出逻辑产生不一致的快照。
 */
export function exportDashboardSnapshot(
  source: HTMLElement | null,
  title: string,
  fileBaseName: string,
): void {
  if (!source) throw new Error('看板页面尚未渲染');

  const clone = source.cloneNode(true) as HTMLElement;
  const sourceWidth = Math.ceil(source.getBoundingClientRect().width);

  const sourceCanvases = Array.from(source.querySelectorAll('canvas'));
  const clonedCanvases = Array.from(clone.querySelectorAll('canvas'));
  sourceCanvases.forEach((canvas, index) => {
    const clonedCanvas = clonedCanvases[index];
    if (!clonedCanvas) return;
    try {
      const image = document.createElement('img');
      image.src = canvas.toDataURL('image/png');
      image.alt = '数据图表';
      image.style.cssText = clonedCanvas.getAttribute('style') || 'width:100%;height:100%;object-fit:contain;';
      image.style.maxWidth = '100%';
      clonedCanvas.replaceWith(image);
    } catch {
      clonedCanvas.remove();
    }
  });

  const sourceInputs = Array.from(source.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea'));
  const clonedInputs = Array.from(clone.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea'));
  sourceInputs.forEach((input, index) => {
    const clonedInput = clonedInputs[index];
    if (clonedInput) {
      clonedInput.value = input.value;
      clonedInput.setAttribute('value', input.value);
    }
  });

  clone.querySelectorAll('.widget-actions, .widget-drag-handle, .widget-resize-handle')
    .forEach((element) => element.remove());
  clone.setAttribute('data-snapshot', 'true');
  clone.style.width = `${sourceWidth}px`;

  const documentStyles = Array.from(document.styleSheets).map((sheet) => {
    try {
      return Array.from(sheet.cssRules).map((rule) => rule.cssText).join('\n');
    } catch {
      return '';
    }
  }).join('\n');
  const theme = document.documentElement.getAttribute('data-theme') || 'light';
  const html = `<!doctype html>
<html lang="zh-CN" data-theme="${escapeHtml(theme)}">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
${documentStyles}
html,body{margin:0;min-width:${sourceWidth}px;background:#f0f2f5;overflow:auto}
body{padding:16px;font-family:"PingFang SC","Microsoft YaHei","微软雅黑","Noto Sans CJK SC","Source Han Sans SC",Arial,sans-serif}
.bi-dashboard-page,.bi-v2-page{min-height:0!important;margin:0 auto;animation:none!important}
.bi-dashboard-page::before{display:none!important}
.dashboard-widget-shell{animation:none!important}
button,.ant-segmented,.ant-select,.ant-picker,.ant-radio-group{pointer-events:none!important}
</style>
</head>
<body>${clone.outerHTML}</body>
</html>`;

  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = window.URL.createObjectURL(blob as unknown as Blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${fileBaseName}_${dayjs().format('YYYYMMDD_HHmmss')}.html`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
}

/**
 * 把当前看板 DOM 截成一张 PNG 图片。
 * 与 HTML 快照同一取材范围（canvas 图表、卡片、表格），适合直接贴进聊天 / PPT。
 * html2canvas-pro 按需加载（动态 import），不拖慢首屏。
 */
export async function exportDashboardPng(source: HTMLElement | null, fileBaseName: string): Promise<void> {
  if (!source) throw new Error('看板页面尚未渲染');

  const { default: html2canvas } = await import('html2canvas-pro');

  // 截图瞬间隐藏拖拽手柄 / 操作按钮，成图与导出 HTML 快照一致
  const exportingClass = 'bi-exporting-png';
  const patchStyle = document.createElement('style');
  patchStyle.textContent = [
    `.${exportingClass} .widget-actions,`,
    `.${exportingClass} .widget-drag-handle,`,
    `.${exportingClass} .widget-resize-handle { display: none !important; }`,
  ].join(' ');
  document.head.appendChild(patchStyle);
  source.classList.add(exportingClass);

  try {
    const rect = source.getBoundingClientRect();
    // 超高看板按 16000px 硬上限收缩倍率，避免超出浏览器画布上限导致白图
    const scale = Math.min(2, Math.max(1, 16000 / Math.max(rect.height, rect.width, 1)));
    const canvas = await html2canvas(source, {
      backgroundColor: '#f0f2f5',
      scale,
      useCORS: true,
      logging: false,
    });

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('PNG 编码失败');
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${fileBaseName}_${dayjs().format('YYYYMMDD_HHmmss')}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  } finally {
    source.classList.remove(exportingClass);
    patchStyle.remove();
  }
}
