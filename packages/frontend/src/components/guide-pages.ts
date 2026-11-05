import { BUILT_IN_NAVIGATION_ITEMS } from '../navigation/config';

/**
 * 流程编排的「页面选项」。
 *
 * 管理端不应该让运营手填 /tickets/:id 这种路径——既看不懂也容易写错。
 * 这里把系统里的页面整理成可选项：常用业务页附上该页可用的控件锚点，
 * 其余页面从导航配置自动补齐，避免以后加菜单还要改代码。
 */
export interface GuideAnchorOption {
  value: string;
  label: string;
}

export interface GuidePageOption {
  value: string;
  label: string;
  group: string;
  /** 该页面上已埋点的控件，供步骤选择 */
  anchors?: GuideAnchorOption[];
}

/** 常用业务页：带锚点，建流程时最常选 */
const BUSINESS_PAGES: GuidePageOption[] = [
  {
    value: '/tickets',
    label: '工单列表',
    group: '工单',
  },
  {
    value: '/tickets/:id',
    label: '工单详情',
    group: '工单',
    anchors: [
      { value: 'ticket-status', label: '工单状态标签' },
      { value: 'ticket-knowledge', label: '知识速查按钮' },
      { value: 'ticket-comment-input', label: '回复输入框' },
    ],
  },
  {
    value: '/knowledge',
    label: '知识库',
    group: '知识库',
    anchors: [
      { value: 'kb-search', label: '知识库搜索框' },
      { value: 'kb-new', label: '新建按钮' },
      { value: 'kb-new-doc', label: '新建文档菜单项' },
      { value: 'kb-new-title', label: '新建弹窗-标题' },
      { value: 'kb-new-submit', label: '新建弹窗-创建' },
      { value: 'kb-doc-title', label: '文档标题' },
      { value: 'kb-doc-content', label: '文档正文' },
      { value: 'kb-trash', label: '回收站' },
    ],
  },
  {
    value: '/guide',
    label: '我的流程',
    group: '流程',
  },
];

/** 从导航配置补齐其它页面（排除已在上面的、以及非路由项） */
function navigationPages(): GuidePageOption[] {
  const known = new Set(BUSINESS_PAGES.map((page) => page.value));
  const seen = new Set<string>();
  const result: GuidePageOption[] = [];
  for (const item of BUILT_IN_NAVIGATION_ITEMS) {
    if (!item.key.startsWith('/') || seen.has(item.key) || known.has(item.key)) continue;
    seen.add(item.key);
    result.push({ value: item.key, label: item.label, group: '其他页面' });
  }
  return result;
}

export const GUIDE_PAGE_OPTIONS: GuidePageOption[] = [...BUSINESS_PAGES, ...navigationPages()];

/** 下拉用的扁平选项：label 显示中文名，副标题显示路径，运营能对上号 */
export function guidePageSelectOptions(): Array<{
  value: string;
  label: string;
  group: string;
}> {
  return GUIDE_PAGE_OPTIONS.map((page) => ({
    value: page.value,
    label: `${page.label}（${page.value}）`,
    group: page.group,
  }));
}

/** 某页面可用的控件锚点 */
export function guideAnchorsOf(route?: string): GuideAnchorOption[] {
  if (!route) return [];
  return GUIDE_PAGE_OPTIONS.find((page) => page.value === route)?.anchors ?? [];
}

/** 页面展示名：窗内、列表里都用中文，而不是路径 */
export function guidePageLabel(route?: string): string {
  if (!route) return '当前页面';
  return GUIDE_PAGE_OPTIONS.find((page) => page.value === route)?.label ?? route;
}
