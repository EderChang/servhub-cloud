function imageExtension(mimeType: string): string {
  const subtype = mimeType.split('/')[1]?.toLowerCase() || 'png';
  if (subtype === 'jpeg') return 'jpg';
  if (subtype === 'svg+xml') return 'svg';
  return subtype.replace(/[^a-z0-9]/g, '') || 'png';
}

function pastedImageName(file: File, index: number): string {
  if (file.name && !/^image(?:\.[a-z0-9]+)?$/i.test(file.name)) return file.name;
  const stamp = new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace('T', '-')
    .slice(0, 15);
  const suffix = index > 0 ? `-${index + 1}` : '';
  return `粘贴图片-${stamp}${suffix}.${imageExtension(file.type)}`;
}

export function extractClipboardImageFiles(
  clipboardData: DataTransfer | null | undefined,
): File[] {
  if (!clipboardData) return [];
  return Array.from(clipboardData.items ?? [])
    .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
    .map((item) => item.getAsFile())
    .filter((file): file is File => Boolean(file))
    .map((file, index) => {
      const name = pastedImageName(file, index);
      if (name === file.name) return file;
      return new File([file], name, {
        type: file.type,
        lastModified: file.lastModified || Date.now(),
      });
    });
}
