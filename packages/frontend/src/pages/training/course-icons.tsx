// 课程图标集：统一用 antd 的 SVG 图标，避免在图标里填字母
import type { CSSProperties, ReactNode } from 'react';
import {
  BarChartOutlined,
  BookOutlined,
  BulbOutlined,
  CustomerServiceOutlined,
  FileTextOutlined,
  GiftOutlined,
  GlobalOutlined,
  MessageOutlined,
  PlayCircleOutlined,
  RocketOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
  StarOutlined,
  TagsOutlined,
  TeamOutlined,
  TrophyOutlined,
} from '@ant-design/icons';

export interface CourseIconDef {
  key: string;
  label: string;
  Comp: React.ComponentType<{ style?: CSSProperties; className?: string }>;
}

/** 可选的课程图标（全部是 SVG 图标组件） */
export const COURSE_ICONS: CourseIconDef[] = [
  { key: 'book', label: '教材', Comp: BookOutlined },
  { key: 'headset', label: '客服', Comp: CustomerServiceOutlined },
  { key: 'chat', label: '沟通', Comp: MessageOutlined },
  { key: 'ticket', label: '工单', Comp: TagsOutlined },
  { key: 'search', label: '排查', Comp: SearchOutlined },
  { key: 'safety', label: '安全', Comp: SafetyCertificateOutlined },
  { key: 'gift', label: '权益', Comp: GiftOutlined },
  { key: 'chart', label: '数据', Comp: BarChartOutlined },
  { key: 'rocket', label: '进阶', Comp: RocketOutlined },
  { key: 'trophy', label: '认证', Comp: TrophyOutlined },
  { key: 'team', label: '团队', Comp: TeamOutlined },
  { key: 'bulb', label: '技巧', Comp: BulbOutlined },
  { key: 'star', label: '精品', Comp: StarOutlined },
  { key: 'video', label: '视频', Comp: PlayCircleOutlined },
  { key: 'file', label: '文档', Comp: FileTextOutlined },
  { key: 'global', label: '平台', Comp: GlobalOutlined },
];

/** 历史数据里的字母图标（A-J）映射成等价 SVG 图标，避免列表里出现裸字母 */
const LEGACY_LETTER_ICONS: Record<string, string> = {
  A: 'book',
  B: 'headset',
  C: 'chat',
  D: 'ticket',
  E: 'search',
  F: 'safety',
  G: 'gift',
  H: 'chart',
  I: 'rocket',
  J: 'trophy',
};

/** emoji 直接渲染（内置课程的图标是 emoji，保留原样） */
const EMOJI_ONLY = /^(?:\p{Extended_Pictographic}|\uFE0F|\u200D|\u20E3)+$/u;

const ICON_MAP = new Map(COURSE_ICONS.map((item) => [item.key, item]));

/** Select 选项：图标 + 名称，选的时候能直接看到图形 */
export const COURSE_ICON_OPTIONS = COURSE_ICONS.map((item) => ({
  value: item.key,
  label: (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
      <item.Comp style={{ fontSize: 16 }} />
      {item.label}
    </span>
  ) as ReactNode,
}));

/** 主题色选项：色块 + 色值，只有色值太抽象 */
export const THEME_COLOR_OPTIONS = [
  '#1677ff',
  '#13c2c2',
  '#722ed1',
  '#fa8c16',
  '#52c41a',
  '#eb2f96',
  '#f5222d',
  '#faad14',
].map((value) => ({
  value,
  label: (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
      <span
        style={{
          width: 14,
          height: 14,
          borderRadius: 4,
          background: value,
          border: '1px solid rgba(0, 0, 0, 0.08)',
          display: 'inline-block',
        }}
      />
      {value}
    </span>
  ) as ReactNode,
}));

/** 是否是可渲染的 emoji 图标 */
export function isEmojiIcon(value?: string | null): boolean {
  const text = (value ?? '').trim();
  return Boolean(text) && EMOJI_ONLY.test(text);
}

/** 统一渲染课程图标：SVG 图标 / 历史字母 / emoji 都能显示 */
export function CourseIcon({
  name,
  color,
  size = 24,
  style,
}: {
  name?: string | null;
  color?: string;
  size?: number;
  style?: CSSProperties;
}) {
  const raw = (name ?? '').trim();
  if (isEmojiIcon(raw)) {
    return <span style={{ fontSize: size, lineHeight: 1, ...style }}>{raw}</span>;
  }
  const key = LEGACY_LETTER_ICONS[raw.toUpperCase()] ?? raw;
  const Comp = ICON_MAP.get(key)?.Comp ?? BookOutlined;
  return <Comp style={{ fontSize: size, color, ...style }} />;
}
