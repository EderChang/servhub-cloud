import { useCallback, useEffect, useState } from 'react';
import { Button, Drawer, Empty, Space, Statistic, Table, Tag, Typography, message } from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { workbenchApi, type WorkbenchAttendanceDaily } from '../../api';
import AttendanceScreenshot from '../../components/AttendanceScreenshot';
import { formatClock, formatHours } from './format';

interface AttendanceDetailDrawerProps {
  open: boolean;
  month?: string;
  onClose: () => void;
  onClock: () => void;
}

const STATUS_LABEL: Record<string, { label: string; color: string }> = {
  normal: { label: '正常', color: 'green' },
  late: { label: '迟到', color: 'gold' },
  off_schedule: { label: '非排班日', color: 'default' },
  leave: { label: '请假', color: 'cyan' },
};

/**
 * 我的考勤明细：与人事管理同一份考勤会话数据，按自然日汇总，
 * 员工可以在这里看每天几点打卡、工时多少，以及自己上传过的打卡截图。
 */
export default function AttendanceDetailDrawer({
  open,
  month,
  onClose,
  onClock,
}: AttendanceDetailDrawerProps) {
  const [data, setData] = useState<WorkbenchAttendanceDaily | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await workbenchApi.attendanceDaily(month));
    } catch (error) {
      message.error(error instanceof Error ? error.message : '考勤明细加载失败');
    } finally {
      setLoading(false);
    }
  }, [month]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  return (
    <Drawer
      title={`我的考勤明细${data?.month ? ` · ${data.month}` : ''}`}
      width={760}
      open={open}
      onClose={onClose}
      destroyOnClose
      extra={
        <Space>
          <Button size="small" icon={<ReloadOutlined />} onClick={() => void load()}>
            刷新
          </Button>
          <Button size="small" type="primary" onClick={onClock}>
            去打卡
          </Button>
        </Space>
      }
    >
      {!data ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={loading ? '加载中…' : '暂无数据'} />
      ) : (
        <>
          <div className="wb-att__stats" style={{ gridTemplateColumns: 'repeat(5, minmax(0, 1fr))' }}>
            <div className="wb-att__stat">
              <Statistic title="出勤天数" value={data.summary.days} />
            </div>
            <div className="wb-att__stat">
              <Statistic title="累计工时" value={formatHours(data.summary.minutes)} />
            </div>
            <div className="wb-att__stat">
              <Statistic title="迟到" value={data.summary.lateDays} suffix="次" />
            </div>
            <div className="wb-att__stat">
              <Statistic title="请假" value={data.summary.leaveDays ?? 0} suffix="天" />
            </div>
            <div className="wb-att__stat">
              <Statistic
                title="缺上班截图"
                value={data.summary.missingScreenshots}
                suffix="天"
                valueStyle={
                  data.summary.missingScreenshots > 0
                    ? { color: 'var(--servhub-warning, #ffd000)' }
                    : undefined
                }
              />
            </div>
          </div>

          {data.summary.missingScreenshots > 0 && (
            <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 12 }}>
              有些工作日是用页头「签到」开始的，系统签到不采集照片。点右上角「去打卡」可以给今天补传截图；
              补传后人事管理的考勤记录里就能看到。
            </Typography.Paragraph>
          )}

          <Table
            rowKey="date"
            size="small"
            loading={loading}
            dataSource={data.days}
            pagination={{ pageSize: 15, showSizeChanger: false }}
            columns={[
              {
                title: '日期',
                dataIndex: 'date',
                width: 110,
                render: (value: string) => (
                  <span>
                    {dayjs(value).format('MM-DD')}
                    <span style={{ marginLeft: 6, fontSize: 11, color: 'var(--servhub-muted-foreground)' }}>
                      {dayjs(value).format('ddd')}
                    </span>
                  </span>
                ),
              },
              {
                title: '班次',
                dataIndex: 'shiftName',
                width: 120,
                render: (value: string | null, record) =>
                  value ? (
                    <Tag color={record.shiftColor ?? undefined} bordered={false}>
                      {value}
                    </Tag>
                  ) : (
                    <Typography.Text type="secondary">未排班</Typography.Text>
                  ),
              },
              { title: '上班', dataIndex: 'checkInAt', width: 100, render: (value: string | null) => formatClock(value) || '—' },
              { title: '下班', dataIndex: 'checkOutAt', width: 100, render: (value: string | null) => formatClock(value) || '—' },
              { title: '工时', dataIndex: 'minutes', width: 90, render: (value: number) => formatHours(value) },
              {
                title: '状态',
                dataIndex: 'status',
                width: 100,
                render: (value: string, record) => {
                  if (record.leaveName) return <Tag color="green">{record.leaveName}</Tag>;
                  const meta = STATUS_LABEL[value] ?? { label: value, color: 'default' };
                  return <Tag color={meta.color}>{meta.label}</Tag>;
                },
              },
              {
                title: '上班截图',
                width: 100,
                render: (_, record) => (
                  <AttendanceScreenshot
                    has={record.hasCheckInImage && Boolean(record.checkInSessionId)}
                    width={48}
                    emptyText={record.status === 'leave' ? '—' : '无截图'}
                    load={() => workbenchApi.attendanceImage(record.checkInSessionId ?? '', 'in')}
                  />
                ),
              },
              {
                title: '下班截图',
                width: 100,
                render: (_, record) => (
                  <AttendanceScreenshot
                    has={record.hasCheckOutImage && Boolean(record.checkOutSessionId)}
                    width={48}
                    emptyText={record.status === 'leave' ? '—' : '无截图'}
                    load={() => workbenchApi.attendanceImage(record.checkOutSessionId ?? '', 'out')}
                  />
                ),
              },
            ]}
          />
        </>
      )}
    </Drawer>
  );
}
