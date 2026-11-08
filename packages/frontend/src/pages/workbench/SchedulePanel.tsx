import { CalendarPanelIcon } from '../../components/ui/StatIcons';
import { Button, Checkbox, DatePicker, Empty, Input, Popconfirm, Tooltip } from 'antd';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import dayjs, { Dayjs } from 'dayjs';
import { useMemo, useState } from 'react';
import type { WorkbenchSchedule } from '../../api';
import { formatClock, formatDayLabel } from './format';

interface SchedulePanelProps {
  schedules: WorkbenchSchedule[];
  loading: boolean;
  onCreate: (data: { title: string; note?: string; startAt: string }) => Promise<void>;
  onToggle: (id: string, done: boolean) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

export default function SchedulePanel({
  schedules,
  loading,
  onCreate,
  onToggle,
  onDelete,
}: SchedulePanelProps) {
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [startAt, setStartAt] = useState<Dayjs | null>(dayjs().add(1, 'hour').second(0));
  const [submitting, setSubmitting] = useState(false);

  const groups = useMemo(() => {
    const map = new Map<string, WorkbenchSchedule[]>();
    schedules.forEach((item) => {
      const key = formatDayLabel(item.startAt) || '未排期';
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(item);
    });
    return Array.from(map.entries());
  }, [schedules]);

  const reset = () => {
    setTitle('');
    setNote('');
    setStartAt(dayjs().add(1, 'hour').second(0));
    setAdding(false);
  };

  const submit = async () => {
    if (!title.trim()) return;
    if (!startAt) return;
    setSubmitting(true);
    try {
      await onCreate({
        title: title.trim(),
        note: note.trim() || undefined,
        startAt: startAt.toISOString(),
      });
      reset();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="wb-card">
      <div className="wb-card__head">
        <span className="wb-card__head-icon"><CalendarPanelIcon /></span>
        <span className="wb-card__title">日程</span>
        <div className="wb-card__extra">
          <Button
            size="small"
            type="text"
            icon={<PlusOutlined />}
            onClick={() => setAdding((value) => !value)}
          >
            新建
          </Button>
        </div>
      </div>

      <div className="wb-card__body wb-card__body--flush">
        {adding && (
          <div className="wb-sched__form" style={{ margin: '8px 8px 10px' }}>
            <Input
              autoFocus
              size="small"
              placeholder="日程标题"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              onPressEnter={() => void submit()}
              style={{ flex: 1, minWidth: 140 }}
            />
            <DatePicker
              size="small"
              showTime={{ format: 'HH:mm' }}
              format="MM-DD HH:mm"
              value={startAt}
              onChange={(value) => setStartAt(value)}
              placeholder="开始时间"
            />
            <Input
              size="small"
              placeholder="备注（可选）"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              style={{ flex: 1, minWidth: 120 }}
            />
            <Button size="small" type="primary" loading={submitting} onClick={() => void submit()}>
              添加
            </Button>
            <Button size="small" type="text" onClick={reset}>
              取消
            </Button>
          </div>
        )}

        {loading && !schedules.length ? (
          <div className="wb-empty">加载中…</div>
        ) : groups.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description="近期没有日程，点右上角新建"
            style={{ padding: '18px 0' }}
          />
        ) : (
          <div style={{ padding: '6px 8px 4px' }}>
            {groups.map(([label, items]) => (
              <div key={label} className="wb-sched__day">
                <div className="wb-sched__day-label">{label}</div>
                {items.map((item) => (
                  <div key={item.id} className={`wb-sched__item ${item.done ? 'wb-list__item--done' : ''}`}>
                    <Checkbox
                      checked={item.done}
                      onChange={(event) => void onToggle(item.id, event.target.checked)}
                    />
                    <span className="wb-sched__time">
                      {item.allDay ? '全天' : formatClock(item.startAt)}
                    </span>
                    <div className="wb-sched__title">
                      <span style={item.done ? { textDecoration: 'line-through', opacity: 0.6 } : undefined}>
                        {item.title}
                      </span>
                      {item.note && <span className="wb-sched__note">{item.note}</span>}
                    </div>
                    <Popconfirm
                      title="删除这条日程？"
                      okText="删除"
                      cancelText="取消"
                      onConfirm={() => void onDelete(item.id)}
                    >
                      <Tooltip title="删除">
                        <Button size="small" type="text" icon={<DeleteOutlined />} />
                      </Tooltip>
                    </Popconfirm>
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="wb-card__foot">
        <span>{schedules.filter((item) => !item.done).length} 项待完成</span>
        <span>未来 14 天</span>
      </div>
    </section>
  );
}
