/** 飞书文档块 → HTML 转换（与 Nest 服务解耦，便于单测） */

export const OBJ_TYPE_LABEL: Record<string, string> = {
  sheet: '飞书表格',
  bitable: '飞书多维表格',
  file: '飞书文件',
  mindnote: '飞书思维笔记',
  slides: '飞书幻灯片',
  doc: '飞书文档',
};

/**
 * 飞书 docx 的 block_type 枚举（官方 BlockType）。
 * 注意：不能按「看起来连续」猜，官方枚举在 15 与 18 之间跳过了 16，
 * 且 image=27 / sheet=30 / table=31 / table_cell=32。
 */
export const BLOCK_TYPE = {
  page: 1,
  text: 2,
  heading1: 3,
  heading2: 4,
  heading3: 5,
  heading4: 6,
  heading5: 7,
  heading6: 8,
  heading7: 9,
  heading8: 10,
  heading9: 11,
  bullet: 12,
  ordered: 13,
  code: 14,
  quote: 15,
  todo: 17,
  bitable: 18,
  callout: 19,
  chatCard: 20,
  diagram: 21,
  divider: 22,
  file: 23,
  grid: 24,
  gridColumn: 25,
  iframe: 26,
  image: 27,
  isv: 28,
  mindnote: 29,
  sheet: 30,
  table: 31,
  tableCell: 32,
  view: 33,
  quoteContainer: 34,
  task: 35,
  okr: 36,
} as const;

/** 字体颜色枚举（FontColor 1-7） */
const FONT_COLOR: Record<number, string> = {
  1: '#f54a45',
  2: '#ff8800',
  3: '#f5b800',
  4: '#34c724',
  5: '#245bdb',
  6: '#7f3bf5',
  7: '#8f959e',
};

/** 文字背景色枚举（BackgroundColor 1-7） */
const BACKGROUND_COLOR: Record<number, string> = {
  1: '#fde2e2',
  2: '#feead2',
  3: '#fff3d9',
  4: '#d9f5d6',
  5: '#e1eaff',
  6: '#f0e6ff',
  7: '#f2f3f5',
};

/** 高亮块背景色（CalloutBackgroundColor 1-14） */
const CALLOUT_BACKGROUND: Record<number, string> = {
  1: '#fde2e2',
  2: '#feead2',
  3: '#fff3d9',
  4: '#d9f5d6',
  5: '#e1eaff',
  6: '#f0e6ff',
  7: '#f2f3f5',
  8: '#f8c7c7',
  9: '#fbd7b0',
  10: '#f7e6a8',
  11: '#c2e8bd',
  12: '#c6d7f8',
  13: '#ddcdf7',
  14: '#dcdcdc',
};

export function escapeHtml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 飞书链接是 URL Encode 过的，部分场景还会二次编码 */
function decodeLink(raw: string): string {
  let value = String(raw ?? '');
  for (let i = 0; i < 2; i += 1) {
    try {
      const next = decodeURIComponent(value);
      if (next === value) break;
      value = next;
    } catch {
      break;
    }
  }
  return value;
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
    const page = blocks.find((block) => Number(block.block_type) === BLOCK_TYPE.page);
    this.rootId = page?.block_id ? String(page.block_id) : '';
  }

  async render(): Promise<string> {
    const root = this.rootId ? this.byId.get(this.rootId) : undefined;
    const topBlocks = root
      ? this.childBlocks(root)
      : this.blocks.filter(
          (block) =>
            Number(block.block_type) !== BLOCK_TYPE.page && !this.byId.has(String(block.parent_id)),
        );
    return this.renderFlow(topBlocks, 0);
  }

  private childBlocks(block: Record<string, any>): Array<Record<string, any>> {
    const ids: string[] = block?.children ?? [];
    const result: Array<Record<string, any>> = [];
    for (const id of ids) {
      const child = this.byId.get(String(id));
      if (child) result.push(child);
    }
    return result;
  }

  /** 取承载 elements 的 BlockData（text/headingN/bullet/ordered/code/quote/todo…） */
  private payloadOf(block: Record<string, any>): Record<string, any> | undefined {
    for (const key of Object.keys(block)) {
      if (key === 'block_id' || key === 'block_type' || key === 'parent_id' || key === 'children') {
        continue;
      }
      const payload = block[key];
      if (payload && typeof payload === 'object' && Array.isArray(payload.elements)) {
        return payload as Record<string, any>;
      }
    }
    return undefined;
  }

  private elementsOf(block: Record<string, any>): Array<Record<string, any>> {
    return this.payloadOf(block)?.elements ?? [];
  }

  private alignAttr(block: Record<string, any>): string {
    const align = Number(this.payloadOf(block)?.style?.align ?? 0);
    if (align === 2) return ' style="text-align:center"';
    if (align === 3) return ' style="text-align:right"';
    return '';
  }

  private renderInline(elements: Array<Record<string, any>>): string {
    return elements
      .map((element) => {
        if (element.text_run) {
          const run = element.text_run;
          const style = run.text_element_style ?? {};
          let text = escapeHtml(run.content ?? '').replace(/\n/g, '<br>');
          if (style.inline_code) text = `<code>${text}</code>`;
          if (style.bold) text = `<strong>${text}</strong>`;
          if (style.italic) text = `<em>${text}</em>`;
          if (style.underline) text = `<u>${text}</u>`;
          if (style.strikethrough) text = `<s>${text}</s>`;

          const color = FONT_COLOR[Number(style.text_color ?? 0)];
          const background = BACKGROUND_COLOR[Number(style.background_color ?? 0)];
          if (color || background) {
            const css = [color ? `color:${color}` : '', background ? `background-color:${background}` : '']
              .filter(Boolean)
              .join(';');
            text = `<span style="${css}">${text}</span>`;
          }

          const url = style.link?.url;
          if (url) {
            text = `<a href="${escapeHtml(decodeLink(String(url)))}" target="_blank" rel="noreferrer">${text}</a>`;
          }
          return text;
        }
        if (element.mention_user) {
          const name = element.mention_user.name ?? element.mention_user.user_id ?? '用户';
          return `<span class="kb-mention">@${escapeHtml(String(name))}</span>`;
        }
        if (element.mention_doc) {
          const title = element.mention_doc.title ?? element.mention_doc.token ?? '文档';
          const url = element.mention_doc.url;
          return url
            ? `<a href="${escapeHtml(decodeLink(String(url)))}" target="_blank" rel="noreferrer">${escapeHtml(String(title))}</a>`
            : `<span class="kb-mention">${escapeHtml(String(title))}</span>`;
        }
        if (element.equation) {
          return `<code class="kb-eq">${escapeHtml(element.equation.content ?? '')}</code>`;
        }
        if (element.file) {
          return `<span class="kb-inline-file">［附件］</span>`;
        }
        if (element.reminder) return '';
        return '';
      })
      .join('');
  }

  /**
   * 按文档顺序渲染一串同级 block。
   * 相邻的 bullet / ordered 会合并进同一个 <ul> / <ol>，否则每行都会生成一个独立列表。
   */
  private async renderFlow(
    blocks: Array<Record<string, any>>,
    depth: number,
  ): Promise<string> {
    const html: string[] = [];
    let buffer: { tag: 'ul' | 'ol'; items: string[] } | null = null;
    const flush = () => {
      if (!buffer) return;
      html.push(`<${buffer.tag}>${buffer.items.join('')}</${buffer.tag}>`);
      buffer = null;
    };

    for (const block of blocks) {
      const type = Number(block?.block_type);
      if (type === BLOCK_TYPE.bullet || type === BLOCK_TYPE.ordered) {
        const tag: 'ul' | 'ol' = type === BLOCK_TYPE.bullet ? 'ul' : 'ol';
        if (buffer && buffer.tag !== tag) flush();
        if (!buffer) buffer = { tag, items: [] };
        const inline = this.renderInline(this.elementsOf(block));
        const nested = await this.renderFlow(this.childBlocks(block), depth + 1);
        buffer.items.push(`<li>${inline || ''}${nested}</li>`);
        continue;
      }
      flush();
      html.push(await this.renderBlock(block, depth));
    }
    flush();
    return html.join('');
  }

  private async renderChildren(block: Record<string, any>, depth: number): Promise<string> {
    return this.renderFlow(this.childBlocks(block), depth + 1);
  }

  private async renderBlock(block: Record<string, any>, depth: number): Promise<string> {
    const type = Number(block.block_type);
    const inline = this.renderInline(this.elementsOf(block));
    const align = this.alignAttr(block);

    if (type === BLOCK_TYPE.text) {
      return `<p${align}>${inline || '<br>'}</p>`;
    }
    if (type >= BLOCK_TYPE.heading1 && type <= BLOCK_TYPE.heading9) {
      const level = type - BLOCK_TYPE.heading1 + 1; // 3 → 1
      const tag = level <= 6 ? `h${level}` : 'h6';
      const cls = level > 6 ? ' class="kb-h-long"' : '';
      return `<${tag}${cls}${align}>${inline || '<br>'}</${tag}>`;
    }

    switch (type) {
      case BLOCK_TYPE.bullet:
        return `<ul><li>${inline || ''}</li></ul>`;
      case BLOCK_TYPE.ordered:
        return `<ol><li>${inline || ''}</li></ol>`;
      case BLOCK_TYPE.code: {
        const lang = block.code?.style?.language;
        return `<pre><code${lang ? ` data-lang="${escapeHtml(String(lang))}"` : ''}>${inline || ''}</code></pre>`;
      }
      case BLOCK_TYPE.quote:
        return `<blockquote>${inline || ''}</blockquote>`;
      case BLOCK_TYPE.todo: {
        const done = Boolean(block.todo?.style?.done);
        return `<p class="kb-todo${done ? ' is-done' : ''}"><span class="kb-todo__box">${done ? '已办' : '待办'}</span>${inline}</p>`;
      }
      case BLOCK_TYPE.callout: {
        const bg = CALLOUT_BACKGROUND[Number(block.callout?.background_color ?? 0)];
        const inner = await this.renderChildren(block, depth);
        return `<div class="kb-callout"${bg ? ` style="background:${bg}"` : ''}>${
          inline ? `<p>${inline}</p>` : ''
        }${inner}</div>`;
      }
      case BLOCK_TYPE.divider:
        return '<hr>';
      case BLOCK_TYPE.grid: {
        const columns = Number(block.grid?.column_size ?? 2) || 2;
        const inner = await this.renderChildren(block, depth);
        return `<div class="kb-grid" style="grid-template-columns:repeat(${columns},minmax(0,1fr))">${inner}</div>`;
      }
      case BLOCK_TYPE.gridColumn: {
        const inner = await this.renderChildren(block, depth);
        return `<div class="kb-grid-col">${inner}</div>`;
      }
      case BLOCK_TYPE.image: {
        const token = block.image?.token;
        if (!token) return '<p class="kb-image-placeholder">［图片］</p>';
        const src = await this.loadImage(String(token));
        return src
          ? `<figure class="kb-figure"><img src="${escapeHtml(src)}" alt="" loading="lazy" /></figure>`
          : '<p class="kb-image-placeholder">［图片，需在飞书中查看］</p>';
      }
      case BLOCK_TYPE.table: {
        const cells: string[] = block.table?.cells ?? block.children ?? [];
        const colSize = Number(block.table?.property?.column_size ?? 0) || 0;
        const rowSize = Number(block.table?.property?.row_size ?? 0) || 0;
        if (!cells.length) return this.renderChildren(block, depth);
        const cols = colSize || 1;
        const merges: Array<Record<string, any>> = block.table?.property?.merge_info ?? [];
        const totalRows = rowSize || Math.ceil(cells.length / cols);
        const rows: string[] = [];
        let index = 0;
        for (let row = 0; row < totalRows; row += 1) {
          const tds: string[] = [];
          for (let col = 0; col < cols && index < cells.length; col += 1, index += 1) {
            const merge = merges[index] ?? {};
            const rowSpan = Number(merge.row_span ?? 1);
            const colSpan = Number(merge.col_span ?? 1);
            // 被合并覆盖的单元格不再输出
            if (rowSpan === 0 || colSpan === 0) continue;
            const cell = this.byId.get(String(cells[index]));
            const inner = cell ? await this.renderChildren(cell, depth) : '';
            const span =
              `${rowSpan > 1 ? ` rowspan="${rowSpan}"` : ''}${colSpan > 1 ? ` colspan="${colSpan}"` : ''}`;
            tds.push(`<td${span}>${inner}</td>`);
          }
          rows.push(`<tr>${tds.join('')}</tr>`);
        }
        return `<div class="kb-table-wrap"><table class="kb-table"><tbody>${rows.join('')}</tbody></table></div>`;
      }
      case BLOCK_TYPE.tableCell: {
        const inner = await this.renderChildren(block, depth);
        return `<td>${inner}</td>`;
      }
      case BLOCK_TYPE.file: {
        const name = block.file?.name ?? '附件';
        return `<p class="kb-file">[附件] ${escapeHtml(String(name))}</p>`;
      }
      case BLOCK_TYPE.iframe:
      case BLOCK_TYPE.bitable:
      case BLOCK_TYPE.sheet:
      case BLOCK_TYPE.mindnote:
      case BLOCK_TYPE.isv:
      case BLOCK_TYPE.chatCard:
      case BLOCK_TYPE.diagram: {
        const label =
          OBJ_TYPE_LABEL[type === BLOCK_TYPE.bitable ? 'bitable' : type === BLOCK_TYPE.sheet ? 'sheet' : type === BLOCK_TYPE.mindnote ? 'mindnote' : 'file'] ??
          '飞书组件';
        const inner = await this.renderChildren(block, depth);
        if (inner) return inner;
        return `<p class="kb-embed-placeholder">［${label}，需在飞书中查看］</p>`;
      }
      case BLOCK_TYPE.quoteContainer:
        return `<blockquote>${await this.renderChildren(block, depth)}</blockquote>`;
      default: {
        const inner = await this.renderChildren(block, depth);
        if (inner) return inner;
        return inline ? `<p${align}>${inline}</p>` : '';
      }
    }
  }
}
