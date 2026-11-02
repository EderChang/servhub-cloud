import { useCallback, useEffect, useState } from 'react';
import {
  Avatar,
  Button,
  Drawer,
  Empty,
  Input,
  Popconfirm,
  Progress,
  Segmented,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  BellOutlined,
  CheckCircleOutlined,
  DeleteOutlined,
  EyeOutlined,
  PlusOutlined,
  ReloadOutlined,
  StopOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import {
  announcementsApi,
  type AnnouncementManageItem,
  type AnnouncementStats,
} from '../../api';
import { useAuthStore } from '../../stores/auth';
import { formatDateTime, initials, relativeTime } from './format';
import AnnouncementComposer from './AnnouncementComposer';
import { LEVEL_META } from './AnnouncementPanel';
import './workbench.css';

const { Title, Text } = Typography;

type ReadFilter = 'all' | 'acked' | 'pending';

const AUDIENCE_LABEL: Record<string, string> = {
  all: '全体员工',
  teams: '指定团队',
  users: '指定人员',
};

const STATUS_LABEL: Record<string, { text: string; color: string }> = {
  published: { text: '进行中', color: 'green' },
  revoked: { text: '已撤回', color: 'default' },
  draft: { text: '草稿', color: 'blue' },
};

export default function AnnouncementManage() {
  const { hasPermission, hasRole } = useAuthStore();
  const isAdmin = hasRole('admin');

  const [items, setItems] = useState<AnnouncementManageItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [loading, setLoading] = useState(false);

  const [composerOpen, setComposerOpen] = useState(false);

  const [statsTarget, setStatsTarget] = useState<AnnouncementManageItem | null>(null);
  const [stats, setStats] = useState<AnnouncementStats | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [readFilter, setReadFilter] = useState<ReadFilter>('all');
  const [readSearch, setReadSearch] = useState('');
  const [statsPage, setStatsPage] = useState(1);

  const canCreate = isAdmin || hasPermission('Announcement', 'create');
  const canUpdate = isAdmin || hasPermission('Announcement', 'update');
  const canDelete = isAdmin || hasPermission('Announcement', 'delete');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await announcementsApi.list({
        page,
        pageSize,
        status: statusFilter === 'all' ? undefined : statusFilter,
      });
      setItems(res.items);
      setTotal(res.total);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '通知列表加载失败');
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadStatsWith = useCallback(
    async (id: string, status: ReadFilter, search: string, nextPage: number) => {
      setStatsLoading(true);
      try {
        const res = await announcementsApi.stats(id, {
          page: nextPage,
          pageSize: 20,
          status,
          search: search.trim() || undefined,
        });
        setStats(res);
        setStatsPage(nextPage);
      } catch (error) {
        message.error(error instanceof Error ? error.message : '阅读状态加载失败');
      } finally {
        setStatsLoading(false);
      }
    },
    [],
  );

  const openStats = (record: AnnouncementManageItem) => {
    setStatsTarget(record);
    setReadFilter('all');
    setReadSearch('');
    setStats(null);
    void loadStatsWith(record.id, 'all', '', 1);
  };

  const revoke = async (record: AnnouncementManageItem) => {
    try {
      await announcementsApi.revoke(record.id);
      message.success('已撤回，员工端不再展示');
      void load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '撤回失败');
    }
  };

  const remove = async (record: AnnouncementManageItem) => {
    try {
      await announcementsApi.remove(record.id);
      message.success('已删除');
      void load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '删除失败');
    }
  };

  const columns: ColumnsType<AnnouncementManageItem> = [
    {
      title: '通知',
      dataIndex: 'title',
      key: 'title',
      render: (_value, record) => {
        const level = LEVEL_META[record.level] ?? LEVEL_META.normal;
        return (
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              {record.pinned && (
                <Tag color="blue" bordered={false}>
                  置顶
                </Tag>
              )}
              <span style={{ fontWeight: 500 }}>{record.title}</span>
              {record.level !== 'normal' && (
                <Tag color={level.color} bordered={false}>
                  {level.label}
                </Tag>
              )}
              {record.requireAck && (
                <Tag color="red" bordered={false} icon={<CheckCircleOutlined />}>
                  强通知
                </Tag>
              )}
            </div>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {record.summary || ''}
            </Text>
          </div>
        );
      },
    },
    {
      title: '接收范围',
      dataIndex: 'audienceType',
      key: 'audienceType',
      width: 120,
      render: (value: string, record) => {
        const count =
          value === 'teams' ? record.teamIds.length : value === 'users' ? record.userIds.length : 0;
        return (
          <span style={{ fontSize: 12 }}>
            {AUDIENCE_LABEL[value] ?? value}
            {count > 0 ? `（${count}）` : ''}
          </span>
        );
      },
    },
    {
      title: '确认进度',
      key: 'ack',
      width: 170,
      render: (_value, record) => {
        if (!record.requireAck) {
          return <Text type="secondary" style={{ fontSize: 12 }}>无需确认</Text>;
        }
        const rate = record.recipientCount
          ? Math.round((record.ackCount / record.recipientCount) * 100)
          : 0;
        return (
          <div>
            <div style={{ fontSize: 12, marginBottom: 2 }}>
              <span style={{ fontWeight: 600 }}>{record.ackCount}</span>
              <Text type="secondary"> / {record.recipientCount} 人</Text>
            </div>
            <Progress
              percent={rate}
              size="small"
              showInfo={false}
              strokeColor={rate >= 100 ? 'var(--servhub-success, #34a853)' : 'var(--servhub-primary, #4285f4)'}
            />
          </div>
        );
      },
    },
    {
      title: '发布时间',
      dataIndex: 'publishAt',
      key: 'publishAt',
      width: 160,
      render: (value: string) => (
        <Tooltip title={relativeTime(value)}>
          <span style={{ fontSize: 12 }}>{formatDateTime(value)}</span>
        </Tooltip>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 90,
      render: (value: string) => {
        const meta = STATUS_LABEL[value] ?? { text: value, color: 'default' };
        return <Tag color={meta.color} bordered={false}>{meta.text}</Tag>;
      },
    },
    {
      title: '操作',
      key: 'action',
      width: 190,
      render: (_value, record) => (
        <Space size={2}>
          <Button size="small" type="link" icon={<EyeOutlined />} onClick={() => openStats(record)}>
            阅读状态
          </Button>
          {canUpdate && record.status === 'published' && (
            <Popconfirm
              title="撤回这条通知？"
              description="撤回后员工端不再展示，已确认记录保留。"
              okText="撤回"
              cancelText="取消"
              onConfirm={() => void revoke(record)}
            >
              <Button size="small" type="link" icon={<StopOutlined />}>
                撤回
              </Button>
            </Popconfirm>
          )}
          {canDelete && (
            <Popconfirm
              title="删除这条通知？"
              description="将同时删除所有投递记录，不可恢复。"
              okText="删除"
              okButtonProps={{ danger: true }}
              cancelText="取消"
              onConfirm={() => void remove(record)}
            >
              <Button size="small" type="link" danger icon={<DeleteOutlined />} />
            </Popconfirm>
          )}
        </Space>
      ),
    },
  ];

  const statColumns: ColumnsType<AnnouncementStats['items'][number]> = [
    {
      title: '员工',
      key: 'name',
      render: (_value, record) => (
        <Space size={8}>
          <Avatar size={26} src={record.avatar || undefined} style={{ background: 'var(--servhub-primary, #4285f4)' }}>
            {initials(record.name || record.username)}
          </Avatar>
          <span style={{ fontSize: 13 }}>{record.name || record.username}</span>
        </Space>
      ),
    },
    {
      title: '部门',
      dataIndex: 'department',
      key: 'department',
      width: 140,
      render: (value: string) => <span style={{ fontSize: 12 }}>{value || '—'}</span>,
    },
    {
      title: '状态',
      key: 'state',
      width: 110,
      render: (_value, record) =>
        record.acknowledgedAt ? (
          <Tag color="green" bordered={false} icon={<CheckCircleOutlined />}>
            已确认
          </Tag>
        ) : record.isRead ? (
          <Tag color="blue" bordered={false}>已读未确认</Tag>
        ) : (
          <Tag bordered={false}>未读</Tag>
        ),
    },
    {
      title: '确认时间',
      dataIndex: 'acknowledgedAt',
      key: 'acknowledgedAt',
      width: 160,
      render: (value: string | null) => (
        <span style={{ fontSize: 12 }}>{value ? formatDateTime(value) : '—'}</span>
      ),
    },
  ];

  return (
    <div className="wb-page">
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <span className="wb-card__head-icon" style={{ width: 32, height: 32, fontSize: 16 }}>
          <BellOutlined />
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <Title level={4} style={{ margin: 0 }}>
            通知管理
          </Title>
          <Text type="secondary" style={{ fontSize: 12 }}>
            下发通知动态、查看员工阅读与确认状态。强通知要求员工逐条确认，无法通过「全部已读」跳过。
          </Text>
        </div>
        <Space>
          <Button icon={<ReloadOutlined />} onClick={() => void load()}>
            刷新
          </Button>
          {canCreate && (
            <Button type="primary" icon={<PlusOutlined />} onClick={() => setComposerOpen(true)}>
              下发通知
            </Button>
          )}
        </Space>
      </div>

      <div className="wb-card">
        <div className="wb-card__head">
          <span className="wb-card__head-icon"><TeamOutlined /></span>
          <span className="wb-card__title">通知列表</span>
          <div className="wb-card__extra">
            <Segmented
              size="small"
              value={statusFilter}
              onChange={(value) => {
                setStatusFilter(String(value));
                setPage(1);
              }}
              options={[
                { label: '全部', value: 'all' },
                { label: '进行中', value: 'published' },
                { label: '已撤回', value: 'revoked' },
              ]}
            />
          </div>
        </div>
        <Table<AnnouncementManageItem>
          rowKey="id"
          size="middle"
          loading={loading}
          columns={columns}
          dataSource={items}
          locale={{
            emptyText: (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={canCreate ? '还没有下发过通知' : '暂无通知'}
              />
            ),
          }}
          pagination={{
            current: page,
            pageSize,
            total,
            showSizeChanger: true,
            pageSizeOptions: [10, 20, 50],
            showTotal: (value) => `共 ${value} 条`,
            onChange: (nextPage, nextPageSize) => {
              setPage(nextPage);
              setPageSize(nextPageSize ?? pageSize);
            },
          }}
        />
      </div>

      <AnnouncementComposer
        open={composerOpen}
        onClose={() => setComposerOpen(false)}
        onCreated={() => {
          setPage(1);
          void load();
        }}
      />

      <Drawer
        open={Boolean(statsTarget)}
        onClose={() => setStatsTarget(null)}
        width={720}
        title={statsTarget ? `阅读状态 · ${statsTarget.title}` : '阅读状态'}
        destroyOnClose
      >
        {stats && (
          <>
            <div className="wb-readstat__summary">
              <div className="wb-readstat__cell">
                <div className="wb-readstat__cell-label">接收人数</div>
                <div className="wb-readstat__cell-value">{stats.total}</div>
              </div>
              <div className="wb-readstat__cell">
                <div className="wb-readstat__cell-label">已确认</div>
                <div className="wb-readstat__cell-value" style={{ color: 'var(--servhub-success, #34a853)' }}>
                  {stats.acked}
                </div>
              </div>
              <div className="wb-readstat__cell">
                <div className="wb-readstat__cell-label">未确认</div>
                <div className="wb-readstat__cell-value" style={{ color: 'var(--servhub-error, #ea4335)' }}>
                  {stats.pending}
                </div>
              </div>
              <div className="wb-readstat__cell">
                <div className="wb-readstat__cell-label">确认率</div>
                <div className="wb-readstat__cell-value">{Math.round(stats.ackRate * 100)}%</div>
              </div>
            </div>

            <Space style={{ marginBottom: 12, flexWrap: 'wrap' }}>
              <Segmented
                value={readFilter}
                onChange={(value) => {
                  const next = value as ReadFilter;
                  setReadFilter(next);
                  if (statsTarget) void loadStatsWith(statsTarget.id, next, readSearch, 1);
                }}
                options={[
                  { label: `全部 ${stats.total}`, value: 'all' },
                  { label: `已确认 ${stats.acked}`, value: 'acked' },
                  { label: `未确认 ${stats.pending}`, value: 'pending' },
                ]}
              />
              <Input.Search
                allowClear
                placeholder="搜索姓名"
                style={{ width: 200 }}
                onSearch={(value) => {
                  setReadSearch(value);
                  if (statsTarget) void loadStatsWith(statsTarget.id, readFilter, value, 1);
                }}
              />
            </Space>

            <Table
              rowKey="id"
              size="small"
              loading={statsLoading}
              columns={statColumns}
              dataSource={stats.items}
              pagination={{
                current: statsPage,
                pageSize: stats.pageSize,
                total: stats.total,
                showSizeChanger: false,
                showTotal: (value) => `共 ${value} 人`,
                onChange: (nextPage) => {
                  if (statsTarget) void loadStatsWith(statsTarget.id, readFilter, readSearch, nextPage);
                },
              }}
            />
          </>
        )}
      </Drawer>
    </div>
  );
}
