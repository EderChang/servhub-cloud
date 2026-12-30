const TITLE_FLAG = '【新咨询】';

/** 标签标题打标：不依赖通知权限，切到其他标签页也能在标签栏看到 */
export function flagDocumentTitle(): void {
  if (document.title.startsWith(TITLE_FLAG)) return;
  document.title = `${TITLE_FLAG}${document.title}`;
}

export function clearDocumentTitleFlag(): void {
  if (!document.title.startsWith(TITLE_FLAG)) return;
  document.title = document.title.slice(TITLE_FLAG.length);
}
