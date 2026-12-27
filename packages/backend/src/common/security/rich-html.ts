import sanitizeHtml from 'sanitize-html';

/**
 * 等保二级/XSS 防护：富文本入库白名单净化。
 * 允许常见排版标签，移除 script/iframe/object/embed/form、事件属性与 javascript: 等危险协议。
 */
const OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
    'p', 'br', 'hr', 'div', 'span', 'strong', 'b', 'em', 'i', 'u', 's', 'del', 'ins',
    'sub', 'sup', 'mark', 'small', 'blockquote', 'pre', 'code',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'ul', 'ol', 'li', 'dl', 'dt', 'dd',
    'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'colgroup', 'col',
    'a', 'img', 'figure', 'figcaption', 'video', 'audio', 'source',
    'input', // 仅用于只读勾选框；属性由白名单限制
  ],
  allowedAttributes: {
    '*': ['style', 'class', 'title', 'align', 'dir'],
    a: ['href', 'name', 'target', 'rel'],
    img: ['src', 'alt', 'width', 'height', 'loading'],
    video: ['src', 'controls', 'poster', 'width', 'height', 'preload'],
    audio: ['src', 'controls', 'preload'],
    source: ['src', 'type'],
    td: ['colspan', 'rowspan', 'width', 'height'],
    th: ['colspan', 'rowspan', 'width', 'height'],
    col: ['span', 'width'],
    input: ['type', 'checked', 'disabled'],
  },
  allowedStyles: {
    '*': {
      color: [/^#[0-9a-fA-F]{3,8}$/, /^rgba?\([\d.,\s%]+\)$/, /^[a-zA-Z]+$/],
      'background-color': [/^#[0-9a-fA-F]{3,8}$/, /^rgba?\([\d.,\s%]+\)$/, /^[a-zA-Z]+$/],
      'text-align': [/^left$/, /^right$/, /^center$/, /^justify$/],
      'font-size': [/^\d+(?:\.\d+)?(?:px|em|rem|%|pt)$/],
      'font-weight': [/^(?:normal|bold|bolder|lighter|[1-9]00)$/],
      'text-decoration': [/^(?:none|underline|line-through)$/],
      width: [/^\d+(?:\.\d+)?(?:px|em|rem|%)$/],
      height: [/^\d+(?:\.\d+)?(?:px|em|rem|%)$/],
      'max-width': [/^\d+(?:\.\d+)?(?:px|em|rem|%)$/],
      'line-height': [/^\d+(?:\.\d+)?(?:px|em|rem|%)?$/],
    },
  },
  allowedSchemes: ['http', 'https', 'mailto', 'tel'],
  allowedSchemesByTag: { img: ['http', 'https', 'data'], source: ['http', 'https'], video: ['http', 'https'], audio: ['http', 'https'] },
  allowedSchemesAppliedToAttributes: ['href', 'src', 'poster'],
  allowProtocolRelative: false,
  disallowedTagsMode: 'discard',
  transformTags: {
    a: (tagName, attribs) => ({
      tagName,
      attribs: {
        ...attribs,
        ...(attribs.href && /^https?:/i.test(attribs.href)
          ? { target: '_blank', rel: 'noopener noreferrer nofollow' }
          : { rel: 'noopener noreferrer nofollow' }),
      },
    }),
  },
};

export function sanitizeRichHtml(input: unknown): string {
  if (input === undefined || input === null) return '';
  return sanitizeHtml(String(input), OPTIONS);
}
