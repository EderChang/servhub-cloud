/**
 * 上传前对截图做轻量预处理，提升本地 Tesseract 中文识别率：
 * 1) 常规截图放大 1.5 倍、小图最多放大 2 倍（总像素限制 900 万，过大则等比缩小）
 * 2) 转灰度（Tesseract 内部也会转灰度，这里顺带统一像素格式）
 * 3) 深色背景自动反色（深色主题截图白字变黑字）
 * 4) 按 2% / 98% 分位做自动对比度拉伸，找回低对比度标签文字
 * 处理失败或非位图时原样返回原文件，不影响正常上传识别。
 */
export async function preprocessImageForOcr(file: File): Promise<Blob> {
  if (!/^image\/(png|jpe?g|webp|bmp)$/i.test(file.type)) return file;
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImage(objectUrl);
    const rawW = img.naturalWidth || img.width;
    const rawH = img.naturalHeight || img.height;
    if (!rawW || !rawH) return file;

    // 放大到约 1.5 倍可显著提升小字号汉字（如「慧」与「蔬」）的区分度；超大图按像素上限自动收敛
    const preferredScale = rawW < 800 ? 2 : 1.5;
    const maxPixels = 9_000_000;
    const scale = Math.min(preferredScale, Math.sqrt(maxPixels / (rawW * rawH)));
    const width = Math.max(1, Math.round(rawW * scale));
    const height = Math.max(1, Math.round(rawH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return file;
    ctx.drawImage(img, 0, 0, width, height);

    const imageData = ctx.getImageData(0, 0, width, height);
    const data = imageData.data;
    const total = width * height;
    if (!total) return file;

    const gray = new Uint8ClampedArray(total);
    let sum = 0;
    for (let i = 0, p = 0; p < total; i += 4, p += 1) {
      const g = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
      gray[p] = g;
      sum += g;
    }
    const mean = sum / total;
    const invert = mean < 110;

    const histogram = new Uint32Array(256);
    for (let p = 0; p < total; p += 1) {
      const value = invert ? 255 - gray[p] : gray[p];
      histogram[value] += 1;
    }
    const lowTarget = total * 0.02;
    const highTarget = total * 0.98;
    let accumulated = 0;
    let low = 0;
    for (let value = 0; value < 256; value += 1) {
      accumulated += histogram[value];
      if (accumulated >= lowTarget) {
        low = value;
        break;
      }
    }
    accumulated = 0;
    let high = 255;
    for (let value = 0; value < 256; value += 1) {
      accumulated += histogram[value];
      if (accumulated >= highTarget) {
        high = value;
        break;
      }
    }
    const range = Math.max(1, high - low);
    for (let i = 0, p = 0; p < total; i += 4, p += 1) {
      const base = invert ? 255 - gray[p] : gray[p];
      let value = ((base - low) * 255) / range;
      if (value < 0) value = 0;
      else if (value > 255) value = 255;
      data[i] = value;
      data[i + 1] = value;
      data[i + 2] = value;
    }
    ctx.putImageData(imageData, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((result) => resolve(result), 'image/png');
    });
    return blob ?? file;
  } catch {
    return file;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function loadImage(source: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('图片解码失败'));
    image.src = source;
  });
}
