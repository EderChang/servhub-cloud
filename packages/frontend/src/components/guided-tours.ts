import type { GuideTour } from './GuideTour';

/**
 * 流程指引剧本。
 *
 * 设计取向：只覆盖「新人最容易做错、又没人可问」的几步，不追求把整页讲完。
 * 关键操作步骤用 advanceOn: 'click'，必须真的点中控件才前进。
 */
export const GUIDE_TOURS: GuideTour[] = [
  {
    key: 'ticket-first-reply',
    name: '工单首次回复',
    route: '/tickets',
    description: '从看状态到发出第一条回复，4 步走完',
    steps: [
      {
        target: 'ticket-status',
        title: '先确认工单状态和优先级',
        content:
          '回复前先看一眼这里：状态是不是「待处理」、优先级有没有被标成紧急。\n紧急单别按普通单排队。',
        placement: 'bottom',
      },
      {
        target: 'ticket-knowledge',
        title: '先查知识库，别凭记忆回',
        content:
          '点这里打开「知识速查」，系统会自动用工单标题和问题描述去召回相关的 SOP / 话术。\n有标准口径就用标准口径，避免各人说法不一。',
        placement: 'bottom',
        advanceOn: 'click',
        advanceDelayMs: 420,
      },
      {
        target: 'knowledge-ai-reply',
        title: '让 AI 先出草稿',
        content:
          '召回结果不够顺手时，点「AI 建议回复」基于资料生成话术草稿。\n草稿必须自己过一遍：金额、时效、赔付口径不能有偏差。',
        placement: 'bottom',
      },
      {
        target: 'ticket-comment-input',
        title: '确认无误后发出',
        content:
          '把话术粘贴或插入到这里，改掉客户称呼后发送。\n发送前再确认一次：有没有承诺系统里查不到的事。',
        placement: 'top',
      },
    ],
  },
  {
    key: 'knowledge-quick-create',
    name: '没有答案时补知识',
    route: '/knowledge',
    description: '把这次的处理经验沉淀成下次能搜到的知识',
    steps: [
      {
        target: 'kb-search',
        title: '先搜一遍，避免重复造轮子',
        content: '搜标题、正文、分类、标签都行。搜不到，再补一篇。',
        placement: 'bottom',
      },
      {
        target: 'kb-new',
        title: '新建一篇知识',
        content: '点这里新建文档。标题写「客户会怎么问」，正文写「我们怎么答」。',
        placement: 'bottom',
        advanceOn: 'click',
        advanceDelayMs: 500,
      },
      {
        target: 'kb-doc-title',
        title: '标题按客户问法写',
        content:
          '比如「退款多久到账」「发票怎么开」。\n不要写成「售后流程规范 V2」——坐席搜不到这种标题。',
        placement: 'bottom',
      },
      {
        target: 'kb-doc-content',
        title: '正文第一句就给结论',
        content:
          '先写结论（72 小时原路退回），再写例外情况和升级边界。\n这段内容会同时被检索和 AI 引用，写得越具体，回答越准。',
        placement: 'right',
      },
    ],
  },
];

const SEEN_PREFIX = 'servhub.guide.seen.';

export function isTourSeen(key: string): boolean {
  try {
    return window.localStorage.getItem(`${SEEN_PREFIX}${key}`) === '1';
  } catch {
    return false;
  }
}

export function markTourSeen(key: string): void {
  try {
    window.localStorage.setItem(`${SEEN_PREFIX}${key}`, '1');
  } catch {
    // 隐私模式下 localStorage 可能不可写，忽略即可
  }
}

export function resetTourSeen(key?: string): void {
  try {
    if (key) {
      window.localStorage.removeItem(`${SEEN_PREFIX}${key}`);
      return;
    }
    GUIDE_TOURS.forEach((tour) => window.localStorage.removeItem(`${SEEN_PREFIX}${tour.key}`));
  } catch {
    // ignore
  }
}

/** 当前路由可用的剧本（route 前缀匹配，/tickets/xxx 也能命中） */
export function toursForPath(pathname: string): GuideTour[] {
  return GUIDE_TOURS.filter(
    (tour) => pathname === tour.route || pathname.startsWith(`${tour.route}/`),
  );
}
