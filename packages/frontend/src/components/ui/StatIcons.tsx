/**
 * 工作台卡片的识别图标：顶部四张 KPI 概览卡 + 下方所有面板标题栏。
 *
 * 这里刻意不用 @ant-design/icons：这些是手绘内联 SVG，不带 .anticon 类名，
 * 因此不受「设置 → 显示 SVG 图标」全局开关影响。开关只负责隐藏界面操作图标，
 * 卡片自己的品牌图形应当始终保留，否则关闭开关后卡片会出现一个空洞。
 *
 * 统一规格：24×24 视框、1.7 描边、currentColor 取色，颜色由外层容器传入。
 */
import type { SVGProps } from 'react';

export type StatIconProps = SVGProps<SVGSVGElement>;

const BASE = {
  width: 24,
  height: 24,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.7,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const;

function withClassName(className?: string) {
  return `servhub-stat-svg${className ? ` ${className}` : ''}`;
}

/** 待办工单：折角单据 + 两行明细 */
export function TicketIcon({ className, ...rest }: StatIconProps) {
  return (
    <svg {...BASE} {...rest} className={withClassName(className)}>
      <path d="M13.5 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9.5L13.5 3Z" />
      <path d="M13.5 3v6.5H20" />
      <path d="M8 13h8M8 16.5h5" />
    </svg>
  );
}

/** 待我审批：剪贴板 + 对勾 */
export function ApprovalIcon({ className, ...rest }: StatIconProps) {
  return (
    <svg {...BASE} {...rest} className={withClassName(className)}>
      <path d="M9 4.5H7a2 2 0 0 0-2 2V19a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V6.5a2 2 0 0 0-2-2h-2" />
      <rect x="9" y="2.5" width="6" height="4" rx="1" />
      <path d="m8.5 14 2.4 2.4 4.6-5" />
    </svg>
  );
}

/** 本月出勤率：日历 + 对勾 */
export function AttendanceIcon({ className, ...rest }: StatIconProps) {
  return (
    <svg {...BASE} {...rest} className={withClassName(className)}>
      <rect x="3.5" y="5" width="17" height="15" rx="2" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
      <path d="m9 15 2.1 2.1 4.4-4.6" />
    </svg>
  );
}

/** 我的日程：时钟 + 指针 */
export function ScheduleIcon({ className, ...rest }: StatIconProps) {
  return (
    <svg {...BASE} {...rest} className={withClassName(className)}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.2v5l3.4 2" />
    </svg>
  );
}

/* ---------------- 下方 9 块面板的标题栏图标（同一套线性语言） ---------------- */

/** 考勤：打卡钟 + 底座 */
export function ClockPanelIcon({ className, ...rest }: StatIconProps) {
  return (
    <svg {...BASE} {...rest} className={withClassName(className)}>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 7.5v5l3.2 1.9M8.5 20.5h7" />
    </svg>
  );
}

/** 日程：日历格 + 待办点 */
export function CalendarPanelIcon({ className, ...rest }: StatIconProps) {
  return (
    <svg {...BASE} {...rest} className={withClassName(className)}>
      <rect x="3.5" y="5" width="17" height="15" rx="2" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
      <path d="M8 14h2M12 14h2M16 14h1M8 17.5h2" />
    </svg>
  );
}

/** 我的待办：清单 + 对勾 */
export function TodoPanelIcon({ className, ...rest }: StatIconProps) {
  return (
    <svg {...BASE} {...rest} className={withClassName(className)}>
      <rect x="3.5" y="4" width="17" height="16" rx="2" />
      <path d="m7 9 1.4 1.4L10.6 8M7 15l1.4 1.4L10.6 14M13 9.5h5M13 15.5h5" />
    </svg>
  );
}

/** 通知动态：铃铛 */
export function BellPanelIcon({ className, ...rest }: StatIconProps) {
  return (
    <svg {...BASE} {...rest} className={withClassName(className)}>
      <path d="M18 15.5V11a6 6 0 1 0-12 0v4.5L4.5 18h15L18 15.5Z" />
      <path d="M10 21h4" />
    </svg>
  );
}

/** 我的班表：一周七列 */
export function WeekPanelIcon({ className, ...rest }: StatIconProps) {
  return (
    <svg {...BASE} {...rest} className={withClassName(className)}>
      <rect x="3" y="5" width="18" height="15" rx="2" />
      <path d="M3 10h18M8.1 10v10M12.9 10v10M17.7 10v10" />
    </svg>
  );
}

/** 我的请假：单据 + 外出箭头 */
export function LeavePanelIcon({ className, ...rest }: StatIconProps) {
  return (
    <svg {...BASE} {...rest} className={withClassName(className)}>
      <path d="M13.5 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h7" />
      <path d="M13.5 3v5.5H19" />
      <path d="M15.5 15.5h5m0 0-2.3-2.3M20.5 15.5l-2.3 2.3" />
    </svg>
  );
}

/** 我的薪酬：钱包 */
export function PayrollPanelIcon({ className, ...rest }: StatIconProps) {
  return (
    <svg {...BASE} {...rest} className={withClassName(className)}>
      <rect x="3" y="6" width="18" height="13" rx="2" />
      <path d="M3 10h18M16 14.5h2" />
      <path d="M6 6V4.5A1.5 1.5 0 0 1 7.5 3H16" />
    </svg>
  );
}

/** 知识库更新：打开的书 */
export function KnowledgePanelIcon({ className, ...rest }: StatIconProps) {
  return (
    <svg {...BASE} {...rest} className={withClassName(className)}>
      <path d="M12 6.5C9.8 4.9 7 4.4 4 4.8v13c3-.4 5.8.1 8 1.7 2.2-1.6 5-2.1 8-1.7v-13c-3-.4-5.8.1-8 1.7Z" />
      <path d="M12 6.5v13" />
    </svg>
  );
}

/** 便签：折角纸 + 两行字 */
export function NotesPanelIcon({ className, ...rest }: StatIconProps) {
  return (
    <svg {...BASE} {...rest} className={withClassName(className)}>
      <path d="M13.5 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h8l6-6V9.5L13.5 3Z" />
      <path d="M14 21v-5h6M8 12h6M8 15.5h4" />
    </svg>
  );
}
