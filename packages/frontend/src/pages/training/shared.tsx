// 培训学院共享小组件与常量
import { Modal, Tag } from 'antd';
import { StarFilled, TrophyOutlined } from '@ant-design/icons';

export const LEVEL_COLORS = ['#8c8c8c', '#1677ff', '#13c2c2', '#7c3aed', '#ea580c', '#dc2626'];

export const KIND_LABELS: Record<string, string> = {
  reading: '图文',
  video: '视频',
  audio: '音频',
  slides: 'HTML PPT',
  dialogue: '演练',
  quiz: '测验',
};

export const QUESTION_TYPE_LABELS: Record<string, string> = {
  single: '单选题',
  judge: '判断题',
  fill: '填空题',
};

/** 经验等级标签 */
export function LevelTag({ level, size }: { level: { level: number; name: string }; size?: 'small' }) {
  const color = LEVEL_COLORS[Math.min(level.level - 1, LEVEL_COLORS.length - 1)] ?? '#1677ff';
  return (
    <Tag color={color} style={size === 'small' ? { marginInlineEnd: 0 } : undefined}>
      Lv.{level.level} {level.name}
    </Tag>
  );
}

/** 星级展示 */
export function Stars({ value, size = 14 }: { value: number; size?: number }) {
  return (
    <span style={{ color: '#d97706', fontSize: size, letterSpacing: 2 }}>
      {Array.from({ length: value }).map((_, i) => <StarFilled key={i} />)}
      <span style={{ color: '#d9d9d9' }}>
        {Array.from({ length: Math.max(0, 3 - value) }).map((_, i) => <StarFilled key={`e-${i}`} />)}
      </span>
    </span>
  );
}

/** 弹窗提示本次新获得的徽章 */
export function celebrateBadges(newBadges: string[], badgeNames: Map<string, string>) {
  if (!newBadges.length) return;
  Modal.success({
    title: '恭喜解锁新徽章',
    icon: <TrophyOutlined style={{ color: '#d97706' }} />,
    content: (
      <div style={{ marginTop: 12, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {newBadges.map((key) => (
          <Tag color="gold" key={key} style={{ fontSize: 14, padding: '4px 10px' }}>
            <TrophyOutlined style={{ marginRight: 6 }} />{badgeNames.get(key) ?? key}
          </Tag>
        ))}
      </div>
    ),
    okText: '继续加油',
  });
}

/** 所有徽章名称映射（与后端 BADGES 定义一致） */
export const BADGE_NAME_MAP = new Map<string, string>([
  ['lesson1', '初窥门径'],
  ['lesson10', '学而不倦'],
  ['course1', '毕业首证'],
  ['practice50', '百炼成钢'],
  ['perfect', '完美答卷'],
  ['exam', '持证上岗'],
  ['exam90', '状元及第'],
  ['train3', '实战精英'],
  ['trainall', '全能战士'],
  ['xp500', '经验丰富'],
  ['post', '乐于分享'],
  ['popular', '人气之星'],
]);

export const BADGE_DESCRIPTIONS: Record<string, string> = {
  lesson1: '完成第 1 个课时',
  lesson10: '累计完成 10 个课时',
  course1: '完整学完 1 门课程',
  practice50: '累计练习答题 50 道',
  perfect: '练习中拿过一次全对（5 题以上）',
  exam: '首次通过一场认证考试',
  exam90: '考试取得 90 分以上',
  train3: '实战训练获得 3 星评价',
  trainall: '全部实战训练达到 2 星以上',
  xp500: '累计经验值达到 500',
  post: '在社区发布第一个帖子',
  popular: '帖子获得 10 个以上点赞',
};

/** 课程难度 */
export const LEVEL_NAMES: Record<number, string> = {
  1: 'L1 入门',
  2: 'L2 进阶',
  3: 'L3 高阶',
  4: 'L4 专家',
};

export function formatDateTime(value?: string | null) {
  if (!value) return '-';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString('zh-CN', { hour12: false });
}
