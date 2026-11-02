import { CalendarOutlined } from '@ant-design/icons';
import { Skeleton, Tooltip } from 'antd';
import type { WorkbenchHrScheduleItem } from '../../api';
import { formatDayLabel } from './format';

interface WeekSchedulePanelProps {
  items: WorkbenchHrScheduleItem[];
  loading?: boolean;
  hasEmployee: boolean;
}

const WEEK_LABEL = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

function mondayOfToday(): Date {
  const now = new Date();
  const local = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const offset = (local.getDay() + 6) % 7;
  return new Date(local.getTime() - offset * 86_400_000);
}

function keyOf(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** 本周班表：请假审批通过后，对应日期会被标记为「请假」，与考勤口径一致 */
export default function WeekSchedulePanel({
  items,
  loading,
  hasEmployee,
}: WeekSchedulePanelProps) {
  const monday = mondayOfToday();
  const map = new Map(items.map((item) => [item.date, item]));
  const todayKey = keyOf(new Date());
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(monday.getTime() + index * 86_400_000);
    return { key: keyOf(date), label: WEEK_LABEL[index], date };
  });

  return (
    <section className="wb-card">
      <header className="wb-card__head">
        <span className="wb-card__head-icon">
          <CalendarOutlined />
        </span>
        <span className="wb-card__title">我的班表</span>
        <div className="wb-card__extra">
          <span className="wb-card__hint">本周</span>
        </div>
      </header>

      <div className="wb-card__body">
        {loading ? (
          <Skeleton active paragraph={{ rows: 3 }} title={false} />
        ) : !hasEmployee ? (
          <div className="wb-empty">未绑定员工档案，暂无班表</div>
        ) : (
          <div className="wb-week">
            {days.map((day) => {
              const shift = map.get(day.key);
              const isToday = day.key === todayKey;
              const isLeave =
                shift?.status === 'cancelled' && (shift.note ?? '').includes('请假');
              const isRest = !shift || shift.isRest;
              return (
                <div
                  key={day.key}
                  className={`wb-week__day${isToday ? ' wb-week__day--today' : ''}${
                    isRest ? ' wb-week__day--rest' : ''
                  }`}
                >
                  <div className="wb-week__label">{day.label}</div>
                  <div className="wb-week__date">{day.key.slice(5)}</div>
                  {shift && !isRest ? (
                    <Tooltip title={shift.note ?? ''}>
                      <div className="wb-week__shift" style={{ borderColor: shift.color }}>
                        <span className="wb-week__dot" style={{ background: shift.color }} />
                        <span className="wb-week__name">
                          {isLeave ? shift.note?.replace('（已审批）', '') || '请假' : shift.shiftName}
                        </span>
                        {shift.startTime && shift.endTime && (
                          <span className="wb-week__time">
                            {shift.startTime}
                            <br />
                            {shift.endTime}
                          </span>
                        )}
                      </div>
                    </Tooltip>
                  ) : (
                    <div className="wb-week__rest">{isRest ? '休息' : '—'}</div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {hasEmployee && items.length > 0 && (
        <footer className="wb-card__foot">
          <span>{items.filter((item) => item.status === 'scheduled' && !item.isRest).length} 个在班日</span>
          <span>{formatDayLabel(new Date().toISOString())}</span>
        </footer>
      )}
    </section>
  );
}
