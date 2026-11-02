/** 飞书文档块 → HTML 转换（与 Nest 服务解耦，便于单测） */
const MAX_IMAGES_PER_DOC = 8;

export const OBJ_TYPE_LABEL: Record<string, string> = {
  sheet: '飞书表格',
  bitable: '飞书多维表格',
  file: '飞书文件',
  mindnote: '飞书思维笔记',
  slides: '飞书幻灯片',
  doc: '飞书文档',
};

export function escapeHtml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 纯文本 → 段落 HTML（保留换行） */
export function textToHtml(text: string): string {
  return String(text ?? '')
    .split(/\r?\n/)
    .map((line) => (line.trim() ? `<p>${escapeHtml(line)}</p>` : '<p><br></p>'))
    .join('');
}

/**
 * 飞书 docx blocks → HTML。
 * 飞书以扁平 block 数组 + parent_id/children 表达文档结构，这里先建索引再递归渲染。
 */
export class DocxRenderer {
  private readonly byId = new Map<string, Record<string, any>>();
  private readonly rootId: string;
  private readonly blocks: Array<Record<string, any>>;
  private readonly loadImage: (token: string) => Promise<string | null>;
  private imageCount = 0;

  constructor(
    blocks: Array<Record<string, any>>,
    loadImage: (token: string) => Promise<string | null>,
  ) {
    this.blocks = blocks;
    this.loadImage = loadImage;
    for (const block of blocks) {
      if (block?.block_id) this.byId.set(String(block.block_id), block);
    }
    // page block 的 children 是文档正文
    const page = blocks.find((block) => Number(block.block_type) === 1);
    this.rootId = page?.block_id ? String(page.block_id) : '';
  }

  async render(): Promise<string> {
    const root = this.rootId ? this.byId.get(this.rootId) : undefined;
    const topBlocks = root
      ? (root.children ?? []).map((id: string) => this.byId.get(id)).filter(Boolean)
      : this.blocks.filter((block) => Number(block.block_type) !== 1 && !this.byId.has(String(block.parent_id)));
    const html: string[] = [];
    // 相邻同类列表合并为一个 <ul>/<ol>，否则每行都会生成独立列表
    let listBuffer: { tag: 'ul' | 'ol'; items: string[] } | null = null;
    const flushList = () => {
      if (!listBuffer) return;
      html.push(`<${listBuffer.tag}>${listBuffer.items.join('')}</${listBuffer.tag}>`);
      listBuffer = null;
    };

    for (const raw of topBlocks) {
      const block = raw as Record<string, any>;
      const type = Number(block.block_type);
      if (type === 9 || type === 10) {
        const tag = type === 9 ? 'ul' : 'ol';
        if (listBuffer && listBuffer.tag !== tag) flushList();
        if (!listBuffer) listBuffer = { tag, items: [] };
        const inline = this.renderInline(this.elementsOf(block));
        const nested = await this.renderChildren(block, 0);
        listBuffer.items.push(`<li>${inline || '<br>'}${nested}</li>`);
        continue;
      }
      flushList();
      html.push(await this.renderBlock(block, 0));
    }
    flushList();
    return html.join('');
  }

  private elementsOf(block: Record<string, any>): Array<Record<string, any>> {
    // 不同 block 类型把内容放在以类型名命名的对象里，如 text/heading1/bullet
    for (const key of Object.keys(block)) {
      if (key === 'block_id' || key === 'block_type' || key === 'parent_id' || key === 'children') continue;
      const payload = block[key];
      if (payload && typeof payload === 'object' && Array.isArray(payload.elements)) {
        return payload.elements;
      }
      // 例如 text 的 style 在外层，elements 也在这里
      if (payload && typeof payload === 'object' && Array.isArray(payload.children)) {
        return payload.children;
      }
    }
    return [];
  }

  private renderInline(elements: Array<Record<string, any>>): string {
    return elements
      .map((element) => {
        if (element.text_run) {
          const run = element.text_run;
          let text = escapeHtml(run.content ?? '').replace(/\n/g, '<br>');
          const style = run.text_element_style ?? {};
          if (style.inline_code) text = `<code>${text}</code>`;
          if (style.bold) text = `<strong>${text}</strong>`;
          if (style.italic) text = `<em>${text}</em>`;
          if (style.underline) text = `<u>${text}</u>`;
          if (style.strikethrough) text = `<s>${text}</s>`;
          const url = style.link?.url;
          if (url) {
            text = `<a href="${escapeHtml(String(url))}" target="_blank" rel="noreferrer">${text}</a>`;
          }
          return text;
        }
        if (element.mention_doc) {
          const title = element.mention_doc.title ?? element.mention_doc.token ?? '文档';
          const url = element.mention_doc.url;
          return url
            ? `<a href="${escapeHtml(String(url))}" target="_blank" rel="noreferrer">${escapeHtml(String(title))}</a>`
            : `<span class="kb-mention">${escapeHtml(String(title))}</span>`;
        }
        if (element.equation) {
          return `<code>${escapeHtml(element.equation.content ?? '')}</code>`;
        }
        if (element.reminder) return '';
        return '';
      })
      .join('');
  }

  private async renderChildren(block: Record<string, any>, depth: number): Promise<string> {
    const ids: string[] = block.children ?? [];
    const html: string[] = [];
    for (const id of ids) {
      const child = this.byId.get(String(id));
      if (child) html.push(await this.renderBlock(child, depth + 1));
    }
    return html.join('');
  }

  private async renderBlock(block: Record<string, any>, depth: number): Promise<string> {
    const type = Number(block.block_type);
    const inline = this.renderInline(this.elementsOf(block));

    switch (type) {
      case 2:
        return `<p>${inline || '<br>'}</p>`;
      case 3:
      case 4:
      case 5:
      case 6:
      case 7:
      case 8: {
        const level = type - 2; // 3→h1
        return `<h${level}>${inline || '<br>'}</h${level}>`;
      }
      case 9:
        return `<ul><li>${inline || '<br>'}</li></ul>`;
      case 10:
        return `<ol><li>${inline || '<br>'}</li></ol>`;
      case 11: {
        const lang = block.code?.style?.language;
        return `<pre><code${lang ? ` data-lang="${escapeHtml(String(lang))}"` : ''}>${inline || ''}</code></pre>`;
      }
      case 12:
      case 31: {
        const inner = await this.renderChildren(block, depth);
        return `<blockquote>${inline ? `<p>${inline}</p>` : ''}${inner}</blockquote>`;
      }
      case 13:
        return `<p>${block.todo?.style?.done ? '☑' : '☐'} ${inline}</p>`;
      case 15: {
        const inner = await this.renderChildren(block, depth);
        return `<div class="kb-callout">${inline ? `<p>${inline}</p>` : ''}${inner}</div>`;
      }
      case 19:
        // divider
        return '<hr>';
      case 17:
      case 18:
      case 21:
      case 22:
      case 27:
      case 30: {
        // chat_card / diagram / grid / grid_column / sheet / view：透传子内容
        const inner = await this.renderChildren(block, depth);
        return inner || (inline ? `<p>${inline}</p>` : '');
      }
      case 20:
      case 23: {
        // 文件 / 内嵌网页：保留标题与链接
        const fileToken = block.file?.token;
        const url = fileToken ? `https://open.feishu.cn/open-apis/drive/v1/medias/${fileToken}/download` : '';
        return `<p>${url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noreferrer">附件</a>` : '附件'} ${inline}</p>`;
      }
      case 24: {
        const token = block.image?.token;
        if (!token || this.imageCount >= MAX_IMAGES_PER_DOC) {
          return '<p class="kb-image-placeholder">［图片］</p>';
        }
        this.imageCount += 1;
        const src = await this.loadImage(String(token));
        return src
          ? `<p><img src="${src}" alt="${escapeHtml(block.image?.caption ?? '')}" style="max-width:100%" /></p>`
          : '<p class="kb-image-placeholder">［图片，需在飞书中查看］</p>';
      }
      case 28: {
        // table：children 是 table_cell，按 column_size 分行
        const columnSize = Number(block.table?.property?.column_size) || 0;
        const cellIds: string[] = block.children ?? [];
        if (!cellIds.length) return this.renderChildren(block, depth);
        const cols = columnSize || cellIds.length;
        const rows: string[] = [];
        for (let i = 0; i < cellIds.length; i += cols) {
          const cells: string[] = [];
          for (const id of cellIds.slice(i, i + cols)) {
            const cell = this.byId.get(String(id));
            cells.push(`<td>${cell ? await this.renderChildren(cell, depth + 1) : ''}</td>`);
          }
          rows.push(`<tr>${cells.join('')}</tr>`);
        }
        return `<table>${rows.join('')}</table>`;
      }
      default: {
        const inner = await this.renderChildren(block, depth);
        if (inner) return inner;
        return inline ? `<p>${inline}</p>` : '';
      }
    }
  }
}
