import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert,
  Button,
  Input,
  Modal,
  Popconfirm,
  Radio,
  Select,
  Spin,
  Tooltip,
  message,
} from 'antd';
import {
  CloudUploadOutlined,
  CopyOutlined,
  DashboardOutlined,
  DeleteOutlined,
  EditOutlined,
  EyeOutlined,
  FundOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  ShareAltOutlined,
} from '@ant-design/icons';
import { biCenterApi, errorText } from '../../api/biCenter';
import type { BoardDetail, BoardSummary } from './types';
import { CANVAS_PRESETS, getBoardTheme } from './themes';
import { ThemePicker } from './ThemePicker';
import { formatRelative } from './format';
import { EmptyHint } from './ui';
import BoardRenderer from './BoardRenderer';

type KindFilter = 'all' | 'dashboard' | 'screen';

function BoardThumb({ board }: { board: BoardSummary }) {
  const theme = getBoardTheme(board.theme);
  const blocks = Math.max(1, Math.min(board.widgetCount || 3, 6));
  return (
    <div className="bic-thumb" style={{ background: board.background || theme.canvas }}>
      <div className="bic-thumb-inner" style={{ width: '100%', height: '100%' }}>
        {Array.from({ length: blocks }).map((_, index) => (
          <span
            key={index}
            className="bic-thumb-block"
            style={{
              flex: index === 0 ? '0 0 100%' : '1 1 38%',
              height: index === 0 ? 20 : 34,
              background: `${theme.palette[index % theme.palette.length]}55`,
            }}
          />
        ))}
      </div>
    </div>
  );
}

export default function BoardList() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [loading, setLoading] = useState(true);
  const [list, setList] = useState<BoardSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [kind, setKind] = useState<KindFilter>(() => {
    const initial = searchParams.get('kind');
    return initial === 'screen' || initial === 'dashboard' ? initial : 'all';
  });
  const [keyword, setKeyword] = useState('');
  const [publishingId, setPublishingId] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newKind, setNewKind] = useState<'dashboard' | 'screen'>('dashboard');
  const [newSize, setNewSize] = useState<string>('1440x900');
  const [newTheme, setNewTheme] = useState('classic');
  const [newDesc, setNewDesc] = useState('');
  const [creating, setCreating] = useState(false);

  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewBoard, setPreviewBoard] = useState<BoardDetail | null>(null);

  const load = useCallback(async (kindFilter: KindFilter, search?: string) => {
    setLoading(true);
    try {
      const rows = await biCenterApi.listBoards({
        kind: kindFilter === 'all' ? undefined : kindFilter,
        search: search?.trim() || undefined,
      });
      setList(rows);
      setError(null);
    } catch (e) {
      setError(errorText(e, '看板列表加载失败'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(kind, keyword);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, load]);

  useEffect(() => {
    if (searchParams.get('create') === '1') {
      openCreate();
      searchParams.delete('create');
      setSearchParams(searchParams, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const changeKind = (next: KindFilter) => {
    setKind(next);
    void load(next, keyword);
  };

  const refresh = () => load(kind, keyword);

  const openCreate = () => {
    setNewName('');
    setNewKind('dashboard');
    setNewSize('1440x900');
    setNewTheme('classic');
    setNewDesc('');
    setCreateOpen(true);
  };

  const changeNewKind = (next: 'dashboard' | 'screen') => {
    setNewKind(next);
    if (next === 'screen') {
      setNewSize('1920x1080');
      setNewTheme('tech');
    } else {
      setNewSize('1440x900');
      setNewTheme('classic');
    }
  };

  const submitCreate = async () => {
    if (!newName.trim()) {
      message.warning('请填写看板名称');
      return;
    }
    const [width, height] = newSize.split('x').map((value) => Number(value));
    setCreating(true);
    try {
      const created = await biCenterApi.createBoard({
        name: newName.trim(),
        kind: newKind,
        width,
        height,
        theme: newTheme,
        description: newDesc.trim() || undefined,
      });
      message.success(newKind === 'screen' ? '数据大屏已创建' : '仪表板已创建');
      setCreateOpen(false);
      navigate(`/bi-center/boards/${created.id}`);
    } catch (e) {
      message.error(errorText(e, '创建看板失败'));
    } finally {
      setCreating(false);
    }
  };

  const publish = async (board: BoardSummary) => {
    setPublishingId(board.id);
    try {
      await biCenterApi.publishBoard(board.id);
      message.success(`「${board.name}」已发布，分享链接将展示本次发布的内容`);
      void refresh();
    } catch (e) {
      message.error(errorText(e, '发布失败'));
    } finally {
      setPublishingId(null);
    }
  };

  const duplicate = async (board: BoardSummary) => {
    try {
      const copy = await biCenterApi.duplicateBoard(board.id);
      message.success(`已复制为「${copy.name}」`);
      void refresh();
    } catch (e) {
      message.error(errorText(e, '复制看板失败'));
    }
  };

  const remove = async (board: BoardSummary) => {
    try {
      await biCenterApi.deleteBoard(board.id);
      message.success('看板已删除');
      void refresh();
    } catch (e) {
      message.error(errorText(e, '删除看板失败'));
    }
  };

  const openPreview = async (board: BoardSummary) => {
    setPreviewOpen(true);
    setPreviewBoard(null);
    setPreviewLoading(true);
    try {
      const detail = await biCenterApi.getBoard(board.id);
      setPreviewBoard(detail);
    } catch (e) {
      message.error(errorText(e, '加载看板预览失败'));
      setPreviewOpen(false);
    } finally {
      setPreviewLoading(false);
    }
  };

  const previewContent = previewBoard ? (previewBoard.publishedContent ?? previewBoard.content) : null;
  const previewIsDraft = Boolean(previewBoard && !previewBoard.publishedContent);

  return (
    <div className="bic-page">
      <div className="bic-toolbar">
        <div className="bic-filter-tabs">
          {([
            { key: 'all', label: '全部' },
            { key: 'dashboard', label: '仪表板' },
            { key: 'screen', label: '数据大屏' },
          ] as Array<{ key: KindFilter; label: string }>).map((tab) => (
            <button
              key={tab.key}
              type="button"
              className={`bic-filter-tab${kind === tab.key ? ' is-active' : ''}`}
              onClick={() => changeKind(tab.key)}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <span className="bic-inline-note">共 {list.length} 个</span>
        <div className="bic-toolbar-spacer" />
        <Input
          allowClear
          prefix={<SearchOutlined style={{ color: 'var(--bic-muted)' }} />}
          placeholder="搜索看板名称"
          style={{ width: 200 }}
          value={keyword}
          onChange={(e) => { setKeyword(e.target.value); if (!e.target.value) void load(kind, ''); }}
          onPressEnter={() => load(kind, keyword)}
        />
        <Button icon={<ReloadOutlined />} onClick={refresh} loading={loading}>刷新</Button>
        <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>新建看板</Button>
      </div>

      {error && <Alert type="error" showIcon message={error} action={<Button size="small" onClick={refresh}>重试</Button>} />}

      {loading && list.length === 0 ? (
        <div className="bic-loading-block"><Spin tip="正在加载看板..." /></div>
      ) : list.length === 0 ? (
        <div className="bic-card">
          <EmptyHint
            text={keyword
              ? `没有找到名称包含「${keyword}」的看板`
              : '还没有看板。新建一个空白看板，或到「BI 工作台」的模板中心一键套用示例模板（含示例数据与图表）。'}
          >
            <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>新建看板</Button>
          </EmptyHint>
        </div>
      ) : (
        <div className="bic-entity-grid">
          {list.map((board) => {
            const theme = getBoardTheme(board.theme);
            return (
              <div
                key={board.id}
                className="bic-entity-card"
                role="button"
                tabIndex={0}
                onClick={() => navigate(`/bi-center/boards/${board.id}`)}
                onKeyDown={(e) => { if (e.key === 'Enter') navigate(`/bi-center/boards/${board.id}`); }}
              >
                <BoardThumb board={board} />
                <div className="bic-entity-card-head" style={{ marginTop: 2 }}>
                  <span className="bic-entity-icon">
                    {board.kind === 'screen' ? <FundOutlined /> : <DashboardOutlined />}
                  </span>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="bic-entity-name" title={board.name}>{board.name}</div>
                    <div className="bic-entity-sub">
                      {board.kind === 'screen' ? '数据大屏' : '仪表板'} · {board.width} × {board.height} · {theme.label}
                    </div>
                  </div>
                </div>
                <div className="bic-entity-desc">{board.description || '暂无说明'}</div>
                <div className="bic-entity-meta">
                  <span>{board.widgetCount} 个组件</span>
                  <span>{board.shareCount} 个分享</span>
                  <span>更新于 {formatRelative(board.updatedAt)}</span>
                </div>
                <div className="bic-entity-foot">
                  <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap' }}>
                    {!board.isPublished ? (
                      <span className="bic-tag">草稿</span>
                    ) : board.hasDraftChanges ? (
                      <span className="bic-tag is-warn">有草稿改动</span>
                    ) : (
                      <span className="bic-tag is-green">已发布 v{board.version}</span>
                    )}
                    {board.isPublished && board.hasDraftChanges && (
                      <span className="bic-tag">已发布 v{board.version}</span>
                    )}
                  </div>
                  <div className="bic-entity-actions" onClick={(e) => e.stopPropagation()} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}>
                    <Tooltip title="编辑画布">
                      <Button type="text" size="small" icon={<EditOutlined />} onClick={() => navigate(`/bi-center/boards/${board.id}`)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }} />
                    </Tooltip>
                    <Tooltip title="预览">
                      <Button type="text" size="small" icon={<EyeOutlined />} onClick={() => openPreview(board)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }} />
                    </Tooltip>
                    <Tooltip title="发布当前草稿为分享快照">
                      <Button
                        type="text"
                        size="small"
                        icon={<CloudUploadOutlined />}
                        loading={publishingId === board.id}
                        onClick={() => publish(board)}
                      />
                    </Tooltip>
                    <Tooltip title="分享管理">
                      <Button
                        type="text"
                        size="small"
                        icon={<ShareAltOutlined />}
                        onClick={() => navigate(`/bi-center/shares?boardId=${board.id}&create=1`)}
                      />
                    </Tooltip>
                    <Tooltip title="复制看板">
                      <Button type="text" size="small" icon={<CopyOutlined />} onClick={() => duplicate(board)} />
                    </Tooltip>
                    <Popconfirm
                      title="删除看板"
                      description="删除看板会同时删除其下的所有分享链接，且不可恢复。确定删除吗？"
                      okText="删除"
                      cancelText="取消"
                      okButtonProps={{ danger: true }}
                      onConfirm={() => remove(board)}
                    >
                      <Tooltip title="删除">
                        <Button type="text" size="small" danger icon={<DeleteOutlined />} />
                      </Tooltip>
                    </Popconfirm>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 新建看板 */}
      <Modal
        open={createOpen}
        title="新建看板"
        width={660}
        okText="创建并开始设计"
        cancelText="取消"
        confirmLoading={creating}
        onOk={submitCreate}
        onCancel={() => { if (!creating) setCreateOpen(false); }}
        maskClosable={false}
        destroyOnClose
      >
        <div className="bic-form-stack">
          <div className="bic-form-row">
            <label className="bic-form-label">看板名称</label>
            <Input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder={newKind === 'screen' ? '例如：电商实时大屏' : '例如：销售运营看板'}
              maxLength={60}
            />
          </div>
          <div className="bic-form-row">
            <label className="bic-form-label">类型</label>
            <Radio.Group
              value={newKind}
              onChange={(e) => changeNewKind(e.target.value)}
              optionType="button"
              buttonStyle="solid"
              options={[
                { value: 'dashboard', label: '仪表板（分析汇报）' },
                { value: 'screen', label: '数据大屏（投屏展示）' },
              ]}
            />
          </div>
          <div className="bic-form-row">
            <label className="bic-form-label">画布尺寸</label>
            <Select
              value={newSize}
              onChange={setNewSize}
              options={CANVAS_PRESETS.map((preset) => ({
                value: `${preset.width}x${preset.height}`,
                label: preset.label,
              }))}
            />
          </div>
          <div className="bic-form-row">
            <label className="bic-form-label">主题风格</label>
            <ThemePicker value={newTheme} onChange={setNewTheme} compact />
          </div>
          <div className="bic-form-row">
            <label className="bic-form-label">说明</label>
            <Input
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder="可选：描述看板用途"
              maxLength={200}
            />
          </div>
          <div className="bic-inline-note">
            创建后进入画布设计器：从左侧选择已有图表添加到画布，拖动组件调整位置，拖动右下角调整大小；主题、背景与画布尺寸可在设计器顶部随时修改。
          </div>
        </div>
      </Modal>

      {/* 预览弹窗 */}
      <Modal
        open={previewOpen}
        title={previewBoard ? `${previewBoard.name} · ${previewIsDraft ? '草稿预览（未发布）' : '已发布版本预览'}` : '看板预览'}
        width="88vw"
        style={{ maxWidth: 1440, top: 24 }}
        footer={<Button onClick={() => setPreviewOpen(false)}>关闭</Button>}
        onCancel={() => setPreviewOpen(false)}
        destroyOnClose
      >
        {previewLoading || !previewBoard || !previewContent ? (
          <div className="bic-loading-block"><Spin tip="正在加载看板..." /></div>
        ) : (
          <div style={{ padding: '4px 0 8px' }}>
            <BoardRenderer
              content={previewContent}
              width={previewBoard.width}
              height={previewBoard.height}
              themeKey={previewBoard.theme}
              background={previewBoard.background || undefined}
            />
          </div>
        )}
      </Modal>
    </div>
  );
}
