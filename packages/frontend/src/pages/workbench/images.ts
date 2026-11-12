/**
 * 图片压缩：头像与打卡截图都存 data URL（数据库存储），必须先压到可控体积。
 * 统一出口避免每处重复实现 canvas 缩放逻辑。
 */
export async function compressImage(
  file: File,
  options: { maxSize?: number; maxLength?: number; quality?: number } = {},
): Promise<string> {
  const { maxSize = 320, maxLength = 300_000, quality = 0.85 } = options;
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    throw new Error('请选择 PNG / JPEG / WebP 图片');
  }
  if (file.size > 20_000_000) throw new Error('图片不能超过 20MB');

  const bitmap = await createImageBitmap(file);
  try {
    const ratio = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height));
    const targetW = Math.max(1, Math.round(bitmap.width * ratio));
    const targetH = Math.max(1, Math.round(bitmap.height * ratio));

    // 大图（如手机原图 1672×2508）一次性硬缩到小尺寸容易产生锯齿：
    // 先逐级减半缩到接近目标尺寸（每次跨度不超过 2 倍），最后一步再精缩到位。
    let source: CanvasImageSource = bitmap;
    let srcW = bitmap.width;
    let srcH = bitmap.height;
    let step: HTMLCanvasElement | null = null;
    while (srcW > targetW * 2 && srcH > targetH * 2) {
      const nextW = Math.max(targetW, Math.round(srcW / 2));
      const nextH = Math.max(targetH, Math.round(srcH / 2));
      const half = document.createElement('canvas');
      half.width = nextW;
      half.height = nextH;
      const halfCtx = half.getContext('2d');
      if (!halfCtx) break;
      halfCtx.imageSmoothingEnabled = true;
      halfCtx.imageSmoothingQuality = 'high';
      halfCtx.drawImage(source, 0, 0, nextW, nextH);
      step = half;
      source = half;
      srcW = nextW;
      srcH = nextH;
    }

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('当前浏览器无法处理图片');
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(source, 0, 0, targetW, targetH);
    step = null; // 临时画布交给 GC

    let nextQuality = quality;
    let image = canvas.toDataURL('image/jpeg', nextQuality);
    while (image.length > maxLength && nextQuality > 0.2) {
      nextQuality -= 0.1;
      image = canvas.toDataURL('image/jpeg', nextQuality);
    }
    if (image.length > maxLength) throw new Error('图片体积过大，请换一张更小的图片');
    return image;
  } finally {
    bitmap.close();
  }
}

/** 从剪贴板事件里取图片（打卡截图支持直接 Ctrl+V 粘贴） */
export function pickClipboardImage(event: ClipboardEvent): File | null {
  const files = Array.from(event.clipboardData?.files ?? []);
  return files.find((item) => item.type.startsWith('image/')) ?? null;
}
