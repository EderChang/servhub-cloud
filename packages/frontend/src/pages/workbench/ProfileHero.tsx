import { Button, Tooltip } from 'antd';
import { FileTextOutlined, PlusOutlined, RightOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import type { WorkbenchAttendance, WorkbenchHr, WorkbenchProfile } from '../../api';
import { useAuthStore } from '../../stores/auth';
import AvatarUploader from './AvatarUploader';
import DailyQuote from './DailyQuote';

interface ProfileHeroProps {
  profile: WorkbenchProfile | null;
  attendance: WorkbenchAttendance | null;
  hr: WorkbenchHr | null;
  canCompose: boolean;
  onCompose: () => void;
  onAddNote: () => void;
  onClock: () => void;
  onAvatarUpdated: (avatar: string | null) => void;
}

/**
 * 顶部问候区：问候语 + 一行副标题（每日一言 · 职位/工号）。
 * 考勤数据统一由「考勤」卡片承载，这里不再重复。
 */
export default function ProfileHero({
  profile,
  hr,
  canCompose,
  onCompose,
  onAddNote,
  onAvatarUpdated,
}: ProfileHeroProps) {
  const navigate = useNavigate();
  // 会话里的头像与工作台 profile 互为兜底：任一接口慢/失败也能立刻显示
  const sessionAvatar = useAuthStore((state) => state.user?.avatar ?? null);
  // 性别只取会话用户（/auth/me 下发）的明确值，不从姓名推断
  const sessionGender = useAuthStore((state) => state.user?.gender ?? null);
  const name = profile?.name || profile?.username || '同事';
  const positionName = profile?.positionName || hr?.employee?.positionName || '';
  const employeeNo = profile?.employeeNo || hr?.employee?.employeeNo || '';
  const teams = profile?.teams ?? [];
  const metaParts = [
    positionName,
    employeeNo ? `工号 ${employeeNo}` : '',
    teams.map((team) => team.name).join(' / '),
  ].filter(Boolean);

  return (
    <section className="wb-hero">
      <AvatarUploader
        avatar={profile?.avatar ?? sessionAvatar}
        gender={sessionGender}
        name={name}
        size={56}
        onUpdated={onAvatarUpdated}
      />
      <div className="wb-hero__main">
        <div className="wb-hero__greeting">
          您好，<span className="wb-hero__greeting-name">{name}</span>，欢迎回来
        </div>
        <div className="wb-hero__subtitle">
          <DailyQuote />
          {metaParts.length > 0 && (
            <>
              <span className="wb-hero__subtitle-dot">·</span>
              <span className="wb-hero__subtitle-meta">{metaParts.join(' · ')}</span>
            </>
          )}
        </div>
      </div>

      <div className="wb-hero__actions">
        <Tooltip title="写一条便签">
          <Button icon={<PlusOutlined />} onClick={onAddNote}>
            便签
          </Button>
        </Tooltip>
        {canCompose && (
          <Button icon={<FileTextOutlined />} onClick={onCompose}>
            发布通知
          </Button>
        )}
        <Button type="text" icon={<RightOutlined />} onClick={() => navigate('/knowledge')}>
          知识库
        </Button>
      </div>
    </section>
  );
}
