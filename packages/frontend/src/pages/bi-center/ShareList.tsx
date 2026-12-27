import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert,
  Button,
  DatePicker,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Switch,
  Table,
  message,
} from 'antd';
import {
  CopyOutlined,
  DeleteOutlined,
  EditOutlined,
  LinkOutlined,
  PlusOutlined,
  ReloadOutlined,
  ShareAltOutlined,
} from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { biCenterApi, errorText } from '../../api/biCenter';
import type { BoardSummary, ShareItem } from './types';
import { formatTime } from './format';
import { EmptyHint } from './ui';
import { withBase } from '../../utils/basePath';

function shareUrl(token: string): string {
  return `${window.location.origin}${withBase(`/bi-center/share/${token}`)}`;
}

async function copyText(text: string) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      message.success('分享链接已复制');
      return;
    }
    throw new Error('clipboard unavailable');
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.top = '-1000px';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    try {
      document.execCommand('copy');
      message.success('分享链接已复制');
    } catch {
      message.error('复制失败，请手动选择链接复制');
    }
    area.remove();
  }
}

export default function ShareList() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [loading, setLoading] = useState(true);
  const [shares, setShares] = useState<ShareItem[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [boards, setBoards] = useState<BoardSummary[]>([]);
  const [boardsLoading, setBoardsLoading] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [newBoardId, setNewBoardId] = useState<string | undefined>();
  const [newPassword, setNewPassword] = useState('');
  const [newExpire, setNewExpire] = useState<Dayjs | null>(null);
  const [creating, setCreating] = useState(false);

  const [editing, setEditing] = useState<ShareItem | null>(null);
  const [editPassword, setEditPassword] = useState('');
  const [editClearPassword, setEditClearPassword] = useState(false);
  const [editExpire, setEditExpire] = useState<Dayjs | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await biCenterApi.listShares();
      setShares(rows);
      setError(null);
    } catch (e) {
      setError(errorText(e, '分享列表加载失败'));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadBoards = useCallback(async () => {
    setBoardsLoading(true);
    try {
      const rows = await biCenterApi.listBoards();
      setBoards(rows);
    } catch (e) {
      message.error(errorText(e, '看板列表加载失败'));
    } finally {
      setBoardsLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const publishedBoards = useMemo(() => boards.filter((board) => board.isPublished), [boards]);

  const openCreate = useCallback((boardId?: string) => {
    setNewBoardId(boardId);
    setNewPassword('');
    setNewExpire(null);
    setCreateOpen(true);
    void loadBoards();
  }, [loadBoards]);

  useEffect(() => {
    if (searchParams.get('create') === '1') {
      const boardId = searchParams.get('boardId') || undefined;
      openCreate(boardId);
      searchParams.delete('create');
      searchParams.delete('boardId');
      setSearchParams(searchParams, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submitCreate = async () => {
    if (!newBoardId) {
      message.warning('请选择要分享的看板');
      return;
    }
    const password = newPassword.trim();
    if (password && (password.length < 4 || password.length > 32)) {
      message.warning('访问密码长度需为 4-32 位');
      return;
    }
    setCreating(true);
    try {
      const created = await biCenterApi.createShare({
        boardId: newBoardId,
        password: password || undefined,
        expireAt: newExpire ? newExpire.toISOString() : undefined,
      });
      message.success('分享链接已创建');
      setCreateOpen(false);
      void load();
      void copyText(shareUrl(created.token));
    } catch (e) {
      message.error(errorText(e, '创建分享失败'));
    } finally {
      setCreating(false);
    }
  };

  const toggleEnabled = async (item: ShareItem, enabled: boolean) => {
    setTogglingId(item.id);
    try {
      await biCenterApi.updateShare(item.id, { enabled });
      message.success(enabled ? '分享链接已启用' : '分享链接已停用');
      void load();
    } catch (e) {
      message.error(errorText(e, '操作失败'));
    } finally {
      setTogglingId(null);
    }
  };

  const openEdit = (item: ShareItem) => {
    setEditing(item);
    setEditPassword('');
    setEditClearPassword(false);
    setEditExpire(item.expireAt ? dayjs(item.expireAt) : null);
  };

  const submitEdit = async () => {
    if (!editing) return;
    const password = editPassword.trim();
    if (!editClearPassword && password && (password.length < 4 || password.length > 32)) {
      message.warning('访问密码长度需为 4-32 位');
      return;
    }
    const payload: { password?: string | null; expireAt?: string | null } = {
      expireAt: editExpire ? editExpire.toISOString() : null,
    };
    if (editClearPassword) payload.password = null;
    else if (password) payload.password = password;
    setSavingEdit(true);
    try {
      await biCenterApi.updateShare(editing.id, payload);
      message.success('分享设置已更新');
      setEditing(null);
      void load();
    } catch (e) {
      message.error(errorText(e, '更新分享设置失败'));
    } finally {
      setSavingEdit(false);
    }
  };

  const remove = async (item: ShareItem) => {
    try {
      await biCenterApi.deleteShare(item.id);
      message.success('分享链接已删除');
      void load();
    } catch (e) {
      message.error(errorText(e, '删除分享失败'));
    }
  };

  const columns = [
    {
      title: '看板',
      dataIndex: 'boardName',
      width: 162,
      render: (_: any, item: ShareItem) => (
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 600, color: 'var(--bic-ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {item.boardName || '（看板已删除）'}
          </div>
          <div style={{ display: 'flex', gap: 4, marginTop: 2 }}>
            <span className={`bic-tag${item.boardKind === 'screen' ? ' is-green' : ' is-primary'}`}>
              {item.boardKind === 'screen' ? '数据大屏' : '仪表板'}
            </span>
          </div>
        </div>
      ),
    },
    {
      title: '分享链接',
      key: 'link',
      width: 258,
      render: (_: any, item: ShareItem) => {
        const url = shareUrl(item.token);
        return (
          <div className="bic-link-box">
            <LinkOutlined style={{ color: 'var(--bic-muted)', flexShrink: 0 }} />
            <span className="bic-link-text" title={url}>{url}</span>
            <Button type="text" size="small" icon={<CopyOutlined />} onClick={() => copyText(url)} />
          </div>
        );
      },
    },
    {
      title: '访问保护',
      key: 'protect',
      width: 162,
      render: (_: any, item: ShareItem) => (
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          <span className={`bic-tag${item.hasPassword ? ' is-primary' : ''}`}>
            {item.hasPassword ? '需要密码' : '无密码'}
          </span>
          {item.expireAt ? (
            <span className={`bic-tag${dayjs(item.expireAt).isBefore(dayjs()) ? ' is-danger' : ''}`}>
              {dayjs(item.expireAt).isBefore(dayjs()) ? '已过期 ' : '有效期至 '}
              {dayjs(item.expireAt).format('MM-DD HH:mm')}
            </span>
          ) : (
            <span className="bic-tag">长期有效</span>
          )}
        </div>
      ),
    },
    {
      title: '状态',
      key: 'status',
      width: 100,
      render: (_: any, item: ShareItem) => {
        const expired = Boolean(item.expireAt && dayjs(item.expireAt).isBefore(dayjs()));
        if (expired) return <span className="bic-tag is-danger">已过期</span>;
        return (
          <Space size={8}>
            <Switch
              size="small"
              checked={item.enabled}
              loading={togglingId === item.id}
              onChange={(checked) => toggleEnabled(item, checked)}
            />
            <span style={{ color: item.enabled ? 'var(--bic-success)' : 'var(--bic-muted)', fontSize: 12 }}>
              {item.enabled ? '已启用' : '已停用'}
            </span>
          </Space>
        );
      },
    },
    {
      title: '访问次数',
      dataIndex: 'visitCount',
      width: 72,
      align: 'right' as const,
      render: (count: number) => <span style={{ fontVariantNumeric: 'tabular-nums' }}>{count}</span>,
    },
    {
      title: '创建时间',
      dataIndex: 'createdAt',
      width: 136,
      render: (value: string) => <span style={{ color: 'var(--bic-muted)', whiteSpace: 'nowrap' }}>{formatTime(value)}</span>,
    },
    {
      title: '操作',
      key: 'actions',
      width: 200,
      render: (_: any, item: ShareItem) => {
        const url = shareUrl(item.token);
        return (
          <Space size={2}>
            <Button type="link" size="small" icon={<ShareAltOutlined />} onClick={() => window.open(url, '_blank', 'noopener')}>
              打开
            </Button>
            <Button type="link" size="small" icon={<EditOutlined />} onClick={() => openEdit(item)}>
              设置
            </Button>
            <Popconfirm
              title="删除分享链接"
              description="删除后该链接将立即失效，且无法恢复。确定删除吗？"
              okText="删除"
              cancelText="取消"
              okButtonProps={{ danger: true }}
              onConfirm={() => remove(item)}
            >
              <Button type="link" size="small" danger icon={<DeleteOutlined />}>删除</Button>
            </Popconfirm>
          </Space>
        );
      },
    },
  ];

  return (
    <div className="bic-page">
      <div className="bic-toolbar">
        <div className="bic-toolbar-spacer" />
        <Button icon={<ReloadOutlined />} onClick={load} loading={loading}>刷新</Button>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => openCreate(undefined)}>新建分享</Button>
      </div>

      {error && <Alert type="error" showIcon message={error} action={<Button size="small" onClick={load}>重试</Button>} />}

      <div className="bic-card">
        <Table<ShareItem>
          className="bic-project-table"
          rowKey="id"
          size="middle"
          loading={loading}
          dataSource={shares}
          columns={columns as any}
          pagination={false}
          scroll={{ x: 1090 }}
          locale={{
            emptyText: (
              <EmptyHint text="还没有分享链接。先发布看板，再点击「新建分享」生成免登录访问链接，可设置访问密码与有效期。">
                <Button type="primary" icon={<PlusOutlined />} onClick={() => openCreate(undefined)}>新建分享</Button>
              </EmptyHint>
            ),
          }}
        />
      </div>

      {/* 新建分享 */}
      <Modal
        open={createOpen}
        title="新建分享链接"
        width={540}
        okText="创建并复制链接"
        cancelText="取消"
        confirmLoading={creating}
        onOk={submitCreate}
        onCancel={() => { if (!creating) setCreateOpen(false); }}
        maskClosable={false}
        destroyOnClose
      >
        <div className="bic-form-stack">
          <div className="bic-form-row">
            <label className="bic-form-label">分享的看板（仅已发布看板可分享）</label>
            <Select
              showSearch
              loading={boardsLoading}
              optionFilterProp="label"
              value={newBoardId}
              placeholder="请选择已发布的看板"
              onChange={setNewBoardId}
              options={publishedBoards.map((board) => ({
                value: board.id,
                label: `${board.name}（${board.kind === 'screen' ? '数据大屏' : '仪表板'} · v${board.version}）`,
              }))}
              notFoundContent={boardsLoading ? '加载中...' : '暂无已发布看板，请先到看板编辑器发布'}
            />
            {!boardsLoading && publishedBoards.length === 0 && (
              <div className="bic-inline-note">还没有已发布的看板：请在看板编辑器或看板列表中先点击「发布」。</div>
            )}
          </div>
          <div className="bic-form-row">
            <label className="bic-form-label">访问密码（可选，4-32 位）</label>
            <Input.Password
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="留空表示访客无需密码即可查看"
              maxLength={32}
              autoComplete="new-password"
            />
          </div>
          <div className="bic-form-row">
            <label className="bic-form-label">有效期（可选）</label>
            <DatePicker
              showTime={{ format: 'HH:mm' }}
              format="YYYY-MM-DD HH:mm"
              value={newExpire}
              onChange={(value) => setNewExpire(value)}
              placeholder="留空表示长期有效"
              style={{ width: '100%' }}
              disabledDate={(current) => Boolean(current && current.isBefore(dayjs().startOf('day')))}
            />
          </div>
          <div className="bic-inline-note">
            分享链接只展示看板最近一次「发布」的内容快照，草稿修改不会影响分享页面；停用或过期后访客将无法访问。
          </div>
        </div>
      </Modal>

      {/* 编辑分享 */}
      <Modal
        open={Boolean(editing)}
        title={editing ? `分享设置 · ${editing.boardName || '看板'}` : '分享设置'}
        width={520}
        okText="保存"
        cancelText="取消"
        confirmLoading={savingEdit}
        onOk={submitEdit}
        onCancel={() => { if (!savingEdit) setEditing(null); }}
        maskClosable={false}
        destroyOnClose
      >
        <div className="bic-form-stack">
          {editing && (
            <div className="bic-form-row">
              <label className="bic-form-label">当前链接</label>
              <div className="bic-link-box" style={{ maxWidth: '100%' }}>
                <span className="bic-link-text" title={shareUrl(editing.token)}>{shareUrl(editing.token)}</span>
                <Button type="text" size="small" icon={<CopyOutlined />} onClick={() => copyText(shareUrl(editing.token))} />
              </div>
            </div>
          )}
          <div className="bic-form-row">
            <label className="bic-form-label">访问密码</label>
            <Input.Password
              value={editPassword}
              onChange={(e) => { setEditPassword(e.target.value); if (e.target.value) setEditClearPassword(false); }}
              disabled={editClearPassword}
              placeholder={editing?.hasPassword ? '留空表示保持原密码不变' : '留空表示无需密码'}
              maxLength={32}
              autoComplete="new-password"
            />
            {editing?.hasPassword && (
              <div className="bic-prop-row" style={{ justifyContent: 'flex-start', gap: 8 }}>
                <Switch size="small" checked={editClearPassword} onChange={(checked) => { setEditClearPassword(checked); if (checked) setEditPassword(''); }} />
                <span className="bic-inline-note">清除访问密码，访客无需密码即可访问</span>
              </div>
            )}
          </div>
          <div className="bic-form-row">
            <label className="bic-form-label">有效期</label>
            <DatePicker
              showTime={{ format: 'HH:mm' }}
              format="YYYY-MM-DD HH:mm"
              value={editExpire}
              onChange={(value) => setEditExpire(value)}
              placeholder="留空表示长期有效"
              style={{ width: '100%' }}
              disabledDate={(current) => Boolean(current && current.isBefore(dayjs().startOf('day')))}
            />
            {editExpire && (
              <div className="bic-inline-note">
                到期后链接自动失效。当前有效期：{editExpire.format('YYYY-MM-DD HH:mm')}
                <Button type="link" size="small" onClick={() => setEditExpire(null)}>设为长期有效</Button>
              </div>
            )}
          </div>
          <div className="bic-inline-note">修改密码或有效期会立即生效，无需重新发布看板。</div>
        </div>
      </Modal>
    </div>
  );
}
