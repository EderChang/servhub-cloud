/**
 * 子路径部署（VITE_BASE_PATH）路径工具。
 *
 * 应用默认部署在站点根路径 `/`；当部署在子路径（如 `/servhub-cloud/`）时：
 * - 路由 basename、静态资源、API baseURL 已由 Vite 的 BASE_URL 自动处理；
 * - 代码里以 `/` 开头的站内绝对地址（`/api/...`、`/uploads/...`、`/embed/...`、
 *   `/login` 等）不会自动带上前缀，必须经过本模块处理，避免落到主站根路径。
 */

/** 应用基础路径（无末尾斜杠）：根路径部署为 ''，子路径部署如 '/servhub-cloud' */
export const APP_BASE = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '');

/**
 * 给站内根相对地址补上应用基础路径。
 * 外链（http/https/协议相对地址）、data/blob URL、已带前缀的地址原样返回。
 */
export function withBase(path?: string | null): string {
  if (!path) return '';
  if (!path.startsWith('/') || path.startsWith('//')) return path;
  if (!APP_BASE) return path;
  if (
    path === APP_BASE
    || path.startsWith(`${APP_BASE}/`)
    || path.startsWith(`${APP_BASE}?`)
    || path.startsWith(`${APP_BASE}#`)
  ) {
    return path;
  }
  return `${APP_BASE}${path}`;
}

/** HTML 属性 / CSS url() 中需要补前缀的站内资源路径 */
const HTML_INTERNAL_URL_RE = /(\b(?:src|href|poster|data-src)\s*=\s*["'])\/(api|uploads|embed)\//gi;
const CSS_INTERNAL_URL_RE = /(url\(\s*["']?)\/(api|uploads|embed)\//gi;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 富文本 HTML 展示前处理：把历史/后端返回的 `/api/...`、`/uploads/...`、`/embed/...`
 * 根相对地址补上应用基础路径（存储内容本身保持与部署路径无关）。
 */
export function prefixHtmlInternalUrls(html: string): string {
  if (!html || !APP_BASE) return html;
  return html
    .replace(HTML_INTERNAL_URL_RE, `$1${APP_BASE}/$2/`)
    .replace(CSS_INTERNAL_URL_RE, `$1${APP_BASE}/$2/`);
}

/**
 * 富文本 HTML 入库前还原：去掉展示时补上的应用基础路径，
 * 保证保存到数据库的内容仍是与部署路径无关的 `/api/...` 形式。
 */
export function stripHtmlInternalBase(html: string): string {
  if (!html || !APP_BASE) return html;
  const base = escapeRegExp(APP_BASE);
  return html
    .replace(new RegExp(`(\\b(?:src|href|poster|data-src)\\s*=\\s*["'])${base}/(api|uploads|embed)/`, 'gi'), '$1/$2/')
    .replace(new RegExp(`(url\\(\\s*["']?)${base}/(api|uploads|embed)/`, 'gi'), '$1/$2/');
}
