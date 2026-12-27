import { useCallback, useEffect, useMemo, useState } from 'react';
import { App, Button, Card, Empty, Modal, Select, Space, Spin, Tag, Tooltip, Typography } from 'antd';
import {
  AppstoreOutlined,
  EditOutlined,
  FullscreenOutlined,
  ReloadOutlined,
  SettingOutlined,
} from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import {
  customerOperationsApi,
  type WorkspaceBoardSection,
  type WorkspaceBoards,
} from '../../api';
import { biCenterApi } from '../../api/biCenter';
import { useAuthStore } from '../../stores/auth';
import BoardRenderer from '../bi-center/BoardRenderer';
import type { BoardDetail, BoardSummary } from '../bi-center/types';
import './customer-operations.css';

const SECTION_PERMISSION: Record<WorkspaceBoardSection, string> = {
  workbench: 'ProjectContract',
  projects: 'ProjectContract',
  quality: 'QualityInspection',
  performance: 'PerformanceSettlement',
  risk: 'RiskControl',
};

interface BoardEmbedProps {
  section: WorkspaceBoardSection;
  title?: string;
  hint?: string;
  className?: string;
}

/**
 * 内嵌新 BI 中心看板：读取「运营管理 → 各板块」绑定的 BI 看板并用只读渲染器展示。
 * 有更新权限的用户可切换/清除绑定（保存到 Setting customerOperations.boards），并可全屏预览。
 */
export default function BoardEmbed({ section, title = 'BI 看板', hint, className }: BoardEmbedProps) {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const { hasPermission, hasRole } = useAuthStore();
  const canUpdate =
    hasRole('admin') ||
    ['QualityInspection', 'ProjectContract', 'PerformanceSettlement', 'RiskControl'].some((entity) =>
      hasPermission(entity, 'update'),
    );
  const canReadBi = hasRole('admin') || hasPermission('BiDashboard', 'read');
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [boards, setBoards] = useState<BoardSummary[]>([]);
  const [bindings, setBindings] = useState<WorkspaceBoards | null>(null);
  const [detail, setDetail] = useState<BoardDetail | null>(null);
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState<string | undefined>(undefined);
  const [fullscreen, setFullscreen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  const boardId = bindings ? bindings[section] : null;
  const boardMeta = useMemo(() => {
    if (!boardId) return null;
    const listItem = boards.find((item) => item.id === boardId);
    if (detail && detail.id === boardId) {
      return {
        name: detail.name,
        kind: detail.kind,
        width: detail.width,
        height: detail.height,
        theme: detail.theme,
        background: detail.background,
        isPublished: detail.isPublished,
        hasDraftChanges: detail.hasDraftChanges,
      };
    }
    return listItem
      ? {
          name: listItem.name,
          kind: listItem.kind,
          width: listItem.width,
          height: listItem.height,
          theme: listItem.theme,
          background: listItem.background,
          isPublished: listItem.isPublished,
          hasDraftChanges: listItem.hasDraftChanges,
        }
      : null;
  }, [boardId, boards, detail]);

  const previewContent = useMemo(() => {
    if (!detail || detail.id !== boardId) return null;
    if (detail.isPublished && detail.publishedContent) return detail.publishedContent;
    return detail.content;
  }, [detail, boardId]);

  const isDraftPreview = Boolean(detail && detail.id === boardId && !(detail.isPublished && detail.publishedContent));

  const loadBinding = useCallback(async () => {
    setLoading(true);
    try {
      const [saved, boardRows] = await Promise.all([
        customerOperationsApi.getWorkspaceBoards(),
        canReadBi ? biCenterApi.listBoards().catch(() => [] as BoardSummary[]) : Promise.resolve([] as BoardSummary[]),
      ]);
      setBindings(saved);
      setBoards(boardRows);
      setSelected(saved[section] || undefined);
    } catch (error: any) {
      message.error(error?.message || '内嵌看板加载失败');
    } finally {
      setLoading(false);
    }
  }, [canReadBi, message, section]);

  useEffect(() => {
    void loadBinding();
  }, [loadBinding]);

  // 绑定变化后加载看板详情（发布版本优先）
  useEffect(() => {
    let cancelled = false;
    const targetId = bindings ? bindings[section] : null;
    if (!targetId) {
      setDetail(null);
      return undefined;
    }
    setDetailLoading(true);
    biCenterApi
      .getBoard(targetId)
      .then((row) => {
        if (!cancelled) setDetail(row);
      })
      .catch(() => {
        if (!cancelled) setDetail(null);
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [bindings, section, refreshKey]);

  const saveBinding = async (value: string | null) => {
    setSaving(true);
    try {
      const next = await customerOperationsApi.updateWorkspaceBoards({ [section]: value });
      setBindings(next);
      setSelected(next[section] || undefined);
      setEditing(false);
      message.success(value ? '内嵌看板已更新' : '已清除内嵌看板');
    } finally {
      setSaving(false);
    }
  };

  const options = useMemo(
    () => [
      { value: '', label: '不展示内嵌看板' },
      ...boards.map((item) => ({
        value: item.id,
        label: `${item.name} · ${item.kind === 'screen' ? '大屏' : '看板'}${item.isPublished ? '' : '（草稿未发布）'}`,
      })),
    ],
    [boards],
  );

  const entity = SECTION_PERMISSION[section];
  const showEdit = canUpdate && canReadBi && editing;

  const headerExtra = (
    <Space size={8} wrap>
      {boardMeta && (
        <Tag color={boardMeta.isPublished ? 'success' : 'warning'} style={{ marginInlineEnd: 0 }}>
          {boardMeta.isPublished ? '已发布版本' : '草稿预览'}
        </Tag>
      )}
      <Tooltip title="刷新数据">
        <Button
          size="small"
          icon={<ReloadOutlined />}
          loading={detailLoading}
          onClick={() => setRefreshKey((value) => value + 1)}
        />
      </Tooltip>
      {boardMeta && (
        <Button size="small" icon={<FullscreenOutlined />} onClick={() => setFullscreen(true)}>
          全屏
        </Button>
      )}
      {canUpdate && canReadBi && !editing && (
        <Button size="small" icon={<SettingOutlined />} onClick={() => setEditing(true)}>
          切换看板
        </Button>
      )}
      {canReadBi && (
        <Button size="small" type="link" style={{ paddingInline: 4 }} onClick={() => navigate('/bi-center/boards')}>
          前往 BI 中心
        </Button>
      )}
    </Space>
  );

  return (
    <Card
      size="small"
      className={['ops-board-card', 'ops-vi', className].filter(Boolean).join(' ')}
      title={
        <Space size={6}>
          <AppstoreOutlined />
          <span>{title}</span>
          {boardMeta && <Typography.Text type="secondary" style={{ fontWeight: 400 }}>{boardMeta.name}</Typography.Text>}
        </Space>
      }
      extra={headerExtra}
    >
      {hint && !editing && (
        <Typography.Paragraph type="secondary" style={{ marginTop: 0, marginBottom: 12 }}>
          {hint}
        </Typography.Paragraph>
      )}
      {editing && (
        <Space wrap style={{ marginBottom: 12 }}>
          <Typography.Text type="secondary">当前板块内嵌看板</Typography.Text>
          <Select
            style={{ minWidth: 320 }}
            value={selected ?? ''}
            options={options}
            onChange={(value) => setSelected(value || undefined)}
            placeholder="选择新 BI 中心的看板或大屏"
            showSearch
            optionFilterProp="label"
          />
          <Button type="primary" size="small" loading={saving} onClick={() => void saveBinding(selected || null)}>
            保存
          </Button>
          <Button
            size="small"
            loading={saving}
            onClick={() => {
              setSelected(undefined);
              void saveBinding(null);
            }}
          >
            清除绑定
          </Button>
          <Button
            size="small"
            onClick={() => {
              setSelected(boardId || undefined);
              setEditing(false);
            }}
          >
            取消
          </Button>
          {boards.length === 0 && (
            <Typography.Text type="warning">BI 中心暂无可选看板，请先在「数据看板 → 仪表板」中创建并发布。</Typography.Text>
          )}
        </Space>
      )}

      {!canReadBi ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前账号无 BI 看板查看权限" />
      ) : loading ? (
        <div className="ops-board-state"><Spin tip="正在加载内嵌看板..." /></div>
      ) : !bindings?.[section] ? (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={
            <Space direction="vertical" size={4}>
              <Typography.Text type="secondary">尚未绑定新 BI 中心的看板</Typography.Text>
              {canUpdate && (
                <Button
                  type="primary"
                  size="small"
                  icon={<EditOutlined />}
                  onClick={() => {
                    setEditing(true);
                    setSelected(undefined);
                  }}
                >
                  选择看板
                </Button>
              )}
            </Space>
          }
        />
      ) : detailLoading || !boardMeta || !previewContent ? (
        <div className="ops-board-state"><Spin tip="正在加载看板内容..." /></div>
      ) : (
        <>
          {isDraftPreview && (
            <Typography.Text type="warning" style={{ display: 'block', marginBottom: 8, fontSize: 12 }}>
              该看板尚未发布，当前展示的是草稿内容；发布后此处会显示正式版本。
            </Typography.Text>
          )}
          <div className="ops-board-frame">
            <BoardRenderer
              content={previewContent}
              width={boardMeta.width}
              height={boardMeta.height}
              themeKey={boardMeta.theme}
              background={boardMeta.background || undefined}
              refreshKey={refreshKey}
            />
          </div>
        </>
      )}
      {boardMeta && previewContent && (
        <Modal
          open={fullscreen}
          wrapClassName="ops-vi"
          title={`${boardMeta.name} · 内嵌看板预览`}
          width="96vw"
          style={{ top: 16, maxWidth: 1920, paddingBottom: 0 }}
          styles={{ body: { maxHeight: 'calc(100vh - 120px)', overflow: 'auto' } }}
          onCancel={() => setFullscreen(false)}
          footer={null}
          destroyOnClose
        >
          <div style={{ padding: '8px 4px' }}>
            <BoardRenderer
              content={previewContent}
              width={boardMeta.width}
              height={boardMeta.height}
              themeKey={boardMeta.theme}
              background={boardMeta.background || undefined}
              refreshKey={refreshKey}
            />
          </div>
        </Modal>
      )}
      {/* 保持实体权限依赖显式化，便于后续按板块细化 */}
      <span data-ops-board-entity={entity} style={{ display: 'none' }} />
    </Card>
  );
}
