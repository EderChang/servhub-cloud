import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Drawer,
  Dropdown,
  Empty,
  Input,
  Modal,
  Select,
  Space,
  Spin,
  Tag,
  Tooltip,
  TreeSelect,
  Typography,
  message,
} from 'antd';
import {
  CloudSyncOutlined,
  DeleteOutlined,
  EditOutlined,
  HistoryOutlined,
  RollbackOutlined,
  FileAddOutlined,
  FileTextOutlined,
  FolderAddOutlined,
  LinkOutlined,
  MoreOutlined,
  StarFilled,
  StarOutlined,
  CheckOutlined,
  SettingOutlined,
} from '@ant-design/icons';
import {
  knowledgeApi,
  type KnowledgeDocDetail,
  type KnowledgeProjectStat,
  type KnowledgeTreeNode,
  type KnowledgeVersionDetail,
  type KnowledgeVersionItem,
} from '../../api';
import RichTextEditor from '../../components/RichTextEditor';
import { formatDateTime } from '../../utils';
import { prefixHtmlInternalUrls } from '../../utils/basePath';
import { buildParentOptions, collectSelfAndDescendantIds, findNode, findPath, withHeadingIds } from './treeUtils';

const { Text } = Typography;

type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error';

interface DocEditorProps {
  docId: string;
  tree: KnowledgeTreeNode[];
  projects: KnowledgeProjectStat[];
  onOpenDoc: (id: string) => void;
  onDocUpdated: (id: string, patch: Partial<KnowledgeTreeNode>) => void;
  onTreeChanged: () => void;
  onDeleted: (id: string) => void;
  onCreated: (id: string) => void;
}

/** 后端 409 与错误文案双重判定，避免包装层吞掉 status */
function isVersionConflict(error: any): boolean {
  const status = error?.response?.status ?? error?.status;
  if (status === 409) return true;
  const text = String(error?.message ?? '');
  return text.includes('已被他人修改') || text.includes('请刷新后再编辑');
}

const EMOJIS: string[] = [];

export default function DocEditor({
  docId,
  tree,
  projects,
  onOpenDoc,
  onDocUpdated,
  onTreeChanged,
  onDeleted,
  onCreated,
}: DocEditorProps) {
  const [doc, setDoc] = useState<KnowledgeDocDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [editMode, setEditMode] = useState(false);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveTarget, setMoveTarget] = useState<string | undefined>(undefined);
  const [metaOpen, setMetaOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  // 历史版本
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [versions, setVersions] = useState<KnowledgeVersionItem[]>([]);
  const [versionPreview, setVersionPreview] = useState<KnowledgeVersionDetail | null>(null);
  // 并发冲突：别人先保存了，当前编辑内容可能覆盖对方
  const [conflict, setConflict] = useState(false);

  const pendingRef = useRef<Record<string, unknown> | null>(null);
  const timerRef = useRef<number | undefined>(undefined);
  const docIdRef = useRef(docId);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  // 服务端版本号，保存时回传做乐观锁
  const versionRef = useRef<number>(1);
  const conflictPatchRef = useRef<Record<string, unknown> | null>(null);

  // 标题多行自适应高度
  useEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [title, docId]);

  const flushSave = useCallback(async () => {
    const patch = pendingRef.current;
    const current = docIdRef.current;
    if (!patch || !current) return;
    pendingRef.current = null;
    setSaveState('saving');
    try {
      const updated = await knowledgeApi.update(current, {
        ...patch,
        expectedVersion: versionRef.current,
      });
      versionRef.current = updated.version ?? versionRef.current + 1;
      setDoc((prev) => (prev ? { ...prev, ...updated, content: prev.content } : prev));
      setSaveState('saved');
      setSavedAt(new Date());
    } catch (error: any) {
      setSaveState('error');
      if (isVersionConflict(error)) {
        // 保留这次改动，供用户选择「覆盖」时回放
        conflictPatchRef.current = patch;
        setConflict(true);
      }
    }
  }, []);

  /** 重新拉取最新内容（冲突后二选一：放弃本地改动） */
  const reloadDoc = useCallback(async () => {
    const current = docIdRef.current;
    if (!current) return;
    try {
      const fresh = await knowledgeApi.get(current);
      versionRef.current = fresh.version ?? 1;
      setDoc(fresh);
      setTitle(fresh.title);
      setContent(fresh.content ?? '');
      pendingRef.current = null;
      conflictPatchRef.current = null;
      setConflict(false);
      setSaveState('saved');
      message.success('已加载最新内容');
    } catch (error: any) {
      message.error(error?.message ?? '刷新失败');
    }
  }, []);

  /** 冲突后选择用自己的版本覆盖（不带版本号强写） */
  const overwriteDoc = useCallback(async () => {
    const current = docIdRef.current;
    const patch = conflictPatchRef.current;
    if (!current) return;
    try {
      const updated = await knowledgeApi.update(current, {
        ...(patch ?? {}),
        ...(patch?.content === undefined ? { content } : {}),
        ...(patch?.title === undefined ? { title } : {}),
        expectedVersion: undefined,
      });
      versionRef.current = updated.version ?? versionRef.current + 1;
      setDoc((prev) => (prev ? { ...prev, ...updated } : prev));
      conflictPatchRef.current = null;
      setConflict(false);
      setSaveState('saved');
      setSavedAt(new Date());
      message.success('已用当前内容覆盖');
    } catch (error: any) {
      message.error(error?.message ?? '保存失败');
    }
  }, [content, title]);

  const openHistory = useCallback(async () => {
    setHistoryOpen(true);
    setVersionPreview(null);
    setHistoryLoading(true);
    try {
      const list = await knowledgeApi.versions(docIdRef.current);
      setVersions(list);
    } catch (error: any) {
      message.error(error?.message ?? '历史版本加载失败');
      setVersions([]);
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  const previewVersion = useCallback(async (versionId: string) => {
    try {
      const detail = await knowledgeApi.versionDetail(docIdRef.current, versionId);
      setVersionPreview(detail);
    } catch (error: any) {
      message.error(error?.message ?? '版本详情加载失败');
    }
  }, []);

  const rollbackVersion = useCallback(
    (version: KnowledgeVersionItem) => {
      Modal.confirm({
        title: `回滚到 v${version.version}？`,
        content: '当前内容会先存成一份历史版本，然后再写回该版本内容，可再次回滚。',
        okText: '回滚',
        cancelText: '取消',
        onOk: async () => {
          try {
            const updated = await knowledgeApi.rollback(docIdRef.current, version.id);
            versionRef.current = updated.version ?? versionRef.current + 1;
            setDoc(updated);
            setTitle(updated.title);
            setContent(updated.content ?? '');
            setHistoryOpen(false);
            onTreeChanged();
            message.success(`已回滚到 v${version.version}`);
          } catch (error: any) {
            message.error(error?.message ?? '回滚失败');
          }
        },
      });
    },
    [onTreeChanged],
  );

  const scheduleSave = useCallback(
    (patch: Record<string, unknown>) => {
      pendingRef.current = { ...(pendingRef.current ?? {}), ...patch };
      setSaveState('dirty');
      if (timerRef.current) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        void flushSave();
      }, 1000);
    },
    [flushSave],
  );

  // 切文档前先把待写内容落库
  useEffect(() => {
    if (docIdRef.current !== docId) {
      if (timerRef.current) window.clearTimeout(timerRef.current);
      void flushSave();
      docIdRef.current = docId;
    }
  }, [docId, flushSave]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setEditMode(false);
    setSaveState('idle');
    knowledgeApi
      .get(docId)
      .then((data) => {
        if (cancelled) return;
        setDoc(data);
        setTitle(data.title);
        setContent(data.content ?? '');
        versionRef.current = data.version ?? 1;
        // 刚建的空文档直接进编辑态：新建的目的就是写内容，
        // 否则打开是只读空状态，还得再点一次「编辑」。
        if (!(data.content ?? '').trim() && data.type !== 'folder') setEditMode(true);
      })
      .catch((error) => {
        if (!cancelled) message.error(error?.message ?? '文档加载失败');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [docId]);

  // 离开页面时尽量保存
  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      if (!pendingRef.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => {
      window.removeEventListener('beforeunload', handler);
      // 组件卸载（切换路由）时把未落库的修改提交掉
      if (timerRef.current) window.clearTimeout(timerRef.current);
      void flushSave();
    };
  }, [flushSave]);

  const path = useMemo(() => findPath(tree, docId), [tree, docId]);
  const node = useMemo(() => findNode(tree, docId), [tree, docId]);
  const project = useMemo(
    () => projects.find((item) => item.id === doc?.projectId),
    [projects, doc?.projectId],
  );
  const parentOptions = useMemo(() => {
    const selfNode = findNode(tree, docId);
    return buildParentOptions(tree, selfNode ? collectSelfAndDescendantIds(selfNode) : []);
  }, [tree, docId]);

  const rendered = useMemo(() => withHeadingIds(content), [content]);

  const handleTitleChange = (value: string) => {
    setTitle(value);
    setDoc((prev) => (prev ? { ...prev, title: value } : prev));
    onDocUpdated(docId, { title: value });
    scheduleSave({ title: value });
  };

  const handleContentChange = (html: string) => {
    setContent(html);
    scheduleSave({ content: html });
  };

  const handleTogglePin = async () => {
    if (!doc) return;
    const next = !doc.isPinned;
    setDoc({ ...doc, isPinned: next });
    onDocUpdated(docId, { isPinned: next });
    try {
      await knowledgeApi.update(docId, { isPinned: next });
      message.success(next ? '已收藏' : '已取消收藏');
    } catch {
      setDoc({ ...doc, isPinned: !next });
      onDocUpdated(docId, { isPinned: !next });
    }
  };

  const handleDelete = async () => {
    try {
      await knowledgeApi.remove(docId);
      message.success('已删除');
      onDeleted(docId);
    } catch (error: any) {
      message.error(error?.message ?? '删除失败');
    }
  };

  const handleDuplicate = async () => {
    try {
      const copy = await knowledgeApi.duplicate(docId);
      message.success('已复制');
      onTreeChanged();
      onOpenDoc(copy.id);
    } catch (error: any) {
      message.error(error?.message ?? '复制失败');
    }
  };

  const handleMove = async () => {
    if (moveTarget === undefined) return;
    try {
      await knowledgeApi.move(docId, moveTarget ?? null);
      message.success('已移动');
      setMoveOpen(false);
      onTreeChanged();
    } catch (error: any) {
      message.error(error?.message ?? '移动失败');
    }
  };

  const handleCreateChild = async (type: 'document' | 'folder') => {
    try {
      const created = await knowledgeApi.create({
        title: type === 'folder' ? '新建文件夹' : '未命名文档',
        type,
        parentId: docId,
        projectId: doc?.projectId ?? null,
      });
      onTreeChanged();
      if (type === 'document') onCreated(created.id);
    } catch (error: any) {
      message.error(error?.message ?? '创建失败');
    }
  };

  const handleSyncFeishu = async () => {
    setSyncing(true);
    try {
      const result = await knowledgeApi.feishu.syncDoc(docId);
      const fresh = await knowledgeApi.get(docId);
      setDoc(fresh);
      setTitle(fresh.title);
      setContent(fresh.content ?? '');
      onDocUpdated(docId, { title: fresh.title, syncedAt: fresh.syncedAt });
      // 飞书里可能挪过目录，同步后刷新左侧树让层级跟着变
      onTreeChanged();
      message.success(`已从飞书同步：${result.title}`);
    } catch (error: any) {
      message.error(error?.message ?? '同步失败');
    } finally {
      setSyncing(false);
    }
  };

  const handleUpdateMeta = async (patch: {
    projectId?: string | null;
    category?: string;
    tags?: string[];
    icon?: string;
  }) => {
    try {
      await knowledgeApi.update(docId, patch);
      setDoc((prev) => (prev ? { ...prev, ...patch } : prev));
      onDocUpdated(docId, patch as Partial<KnowledgeTreeNode>);
      setMetaOpen(false);
      message.success('已更新文档属性');
      onTreeChanged();
    } catch (error: any) {
      message.error(error?.message ?? '更新失败');
    }
  };

  if (loading) {
    return (
      <div className="kb-main__empty">
        <Spin />
      </div>
    );
  }

  if (!doc) {
    return (
      <div className="kb-main__empty">
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="文档不存在或已被删除" />
      </div>
    );
  }

  const saveLabel =
    saveState === 'saving'
      ? '保存中…'
      : saveState === 'dirty'
        ? '有未保存修改'
        : saveState === 'error'
          ? '保存失败，请重试'
          : savedAt
            ? `已保存 ${savedAt.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`
            : '已保存';
  const saveClass =
    saveState === 'saving'
      ? 'is-saving'
      : saveState === 'saved'
        ? 'is-saved'
        : saveState === 'error'
          ? 'is-error'
          : '';

  return (
    <div className="kb-doc">
      <div className="kb-doc__head">
        <div className="kb-doc__crumb">
          <a onClick={() => onOpenDoc('__library__')} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}>全部文档</a>
          {path.slice(0, -1).map((item) => (
            <span key={item.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <span>/</span>
              <a onClick={() => onOpenDoc(item.id)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}>{item.title}</a>
            </span>
          ))}
        </div>
        <div className="kb-doc__title-row">
          <textarea
            data-tour="kb-doc-title"
            ref={titleRef}
            className="kb-doc__title"
            value={title}
            rows={1}
            placeholder="文档标题"
            readOnly={!editMode}
            onChange={(e) => handleTitleChange(e.target.value)}
            onInput={(e) => {
              const el = e.currentTarget;
              el.style.height = 'auto';
              el.style.height = `${el.scrollHeight}px`;
            }}
          />
          <div className="kb-doc__actions">
            {editMode ? (
              <Button
                type="primary"
                size="small"
                icon={<CheckOutlined />}
                onClick={() => {
                  if (timerRef.current) window.clearTimeout(timerRef.current);
                  void flushSave();
                  setEditMode(false);
                }}
              >
                完成
              </Button>
            ) : (
              <Button type="primary" size="small" icon={<EditOutlined />} onClick={() => setEditMode(true)}>
                编辑
              </Button>
            )}
            <Tooltip title={doc.isPinned ? '取消收藏' : '收藏'}>
              <Button
                type="text"
                size="small"
                icon={doc.isPinned ? <StarFilled style={{ color: '#ffd000' }} /> : <StarOutlined />}
                onClick={handleTogglePin}
              />
            </Tooltip>
            {doc.source === 'feishu' && (
              <Tooltip title="从飞书重新同步内容">
                <Button
                  type="text"
                  size="small"
                  icon={<CloudSyncOutlined />}
                  loading={syncing}
                  onClick={handleSyncFeishu}
                />
              </Tooltip>
            )}
            {doc.sourceUrl && (
              <Tooltip title="在飞书中打开">
                <Button
                  type="text"
                  size="small"
                  icon={<LinkOutlined />}
                  onClick={() => window.open(doc.sourceUrl as string, '_blank', 'noreferrer')}
                />
              </Tooltip>
            )}
            <Dropdown
              trigger={['click']}
              menu={{
                items: [
                  { key: 'meta', label: '文档属性', icon: <SettingOutlined /> },
                  { key: 'history', label: '历史版本', icon: <HistoryOutlined /> },
                  { key: 'duplicate', label: '创建副本' },
                  { key: 'move', label: '移动到…' },
                  { key: 'child-doc', label: '新建子文档', icon: <FileAddOutlined /> },
                  { key: 'child-folder', label: '新建子文件夹', icon: <FolderAddOutlined /> },
                  { type: 'divider' },
                  { key: 'delete', label: '删除文档', danger: true, icon: <DeleteOutlined /> },
                ],
                onClick: ({ key, domEvent }) => {
                  domEvent.stopPropagation();
                  if (key === 'meta') setMetaOpen(true);
                  if (key === 'history') void openHistory();
                  if (key === 'duplicate') void handleDuplicate();
                  if (key === 'move') {
                    setMoveTarget(doc.parentId ?? undefined);
                    setMoveOpen(true);
                  }
                  if (key === 'child-doc') void handleCreateChild('document');
                  if (key === 'child-folder') void handleCreateChild('folder');
                  if (key === 'delete') {
                    Modal.confirm({
                      title: '删除文档',
                      content: `确定删除「${doc.title}」及其子项？删除后不可恢复。`,
                      okText: '删除',
                      okType: 'danger',
                      cancelText: '取消',
                      onOk: handleDelete,
                    });
                  }
                },
              }}
            >
              <Button type="text" size="small" icon={<MoreOutlined />} />
            </Dropdown>
          </div>
        </div>
        <div className="kb-doc__meta">
          {project ? (
            <span className="kb-card__foot" style={{ display: 'inline-flex' }}>
              <span className="kb-project-badge">
                <span className="kb-project-dot" style={{ background: project.color ?? 'var(--servhub-primary)' }} />
                {project.name}
              </span>
            </span>
          ) : (
            <span className="kb-tag-soft">公共知识</span>
          )}
          {doc.category && <Tag bordered={false}>{doc.category}</Tag>}
          {doc.source === 'feishu' && <Tag color="blue" bordered={false}>飞书同步</Tag>}
          {doc.tags?.map((tag) => (
            <Tag key={tag} bordered={false}>{tag}</Tag>
          ))}
          <span className="kb-dot" />
          <span>更新于 {formatDateTime(doc.updatedAt)}</span>
          <span className="kb-dot" />
          <span className={`kb-save-state ${saveClass}`}>{saveLabel}</span>
        </div>
      </div>

      {conflict && (
        <Alert
          type="warning"
          showIcon
          style={{ margin: '0 24px 12px' }}
          message="这篇文档刚刚被其他人保存过"
          description="直接保存会覆盖对方的修改。建议先刷新查看最新内容，再决定是否保留自己的版本。"
          action={
            <Space direction="vertical" size={6}>
              <Button size="small" type="primary" onClick={() => void reloadDoc()}>
                刷新最新内容
              </Button>
              <Button size="small" danger onClick={() => void overwriteDoc()}>
                用我的版本覆盖
              </Button>
            </Space>
          }
          closable
          onClose={() => setConflict(false)}
        />
      )}

      <div className="kb-doc__body">
        <div className={`kb-doc__content ${editMode ? 'kb-doc__content--edit' : ''}`}>
          {editMode ? (
            <div data-tour="kb-doc-content">
            <RichTextEditor
              value={content}
              onChange={handleContentChange}
              onSave={() => {
                if (timerRef.current) window.clearTimeout(timerRef.current);
                void flushSave();
              }}
              minHeight={420}
              borderless
              extraToolbar={
                <Button size="small" type="text" onClick={() => void flushSave()}>
                  立即保存
                </Button>
              }
            />
            </div>
          ) : content?.trim() ? (
            <div
              className="kb-rich-text kb-doc__readonly"
              dangerouslySetInnerHTML={{ __html: prefixHtmlInternalUrls(rendered.html) }}
              onDoubleClick={() => setEditMode(true)}
            />
          ) : (
            <div className="kb-main__empty" style={{ minHeight: 240 }}>
              <FileTextOutlined className="kb-main__empty-icon" />
              <Text type="secondary">这篇文档还是空的</Text>
              <Button type="primary" icon={<EditOutlined />} onClick={() => setEditMode(true)}>
                开始编辑
              </Button>
            </div>
          )}
          {!editMode && content?.trim() && (
            <div className="kb-doc__hint">双击正文或点右上角「编辑」即可修改，编辑内容会自动保存。</div>
          )}
        </div>

        {!editMode && rendered.headings.length >= 2 && (
          <div className="kb-doc__outline">
            <div className="kb-doc__outline-title">大纲</div>
            {rendered.headings.map((heading) => (
              <a
                key={heading.id}
                className={`level-${heading.level}`}
                onClick={() => {
                  document.getElementById(heading.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
              >
                {heading.text}
              </a>
            ))}
          </div>
        )}
      </div>

      <Drawer
        open={historyOpen}
        onClose={() => {
          setHistoryOpen(false);
          setVersionPreview(null);
        }}
        title="历史版本"
        width={620}
        destroyOnHidden
      >
        {historyLoading ? (
          <div style={{ padding: 40, textAlign: 'center' }}>
            <Spin />
          </div>
        ) : versions.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description="还没有历史版本，内容修改后会自动留档"
          />
        ) : (
          <Space direction="vertical" size={8} style={{ width: '100%' }}>
            {versions.map((item) => (
              <div
                key={item.id}
                style={{
                  border: '1px solid var(--servhub-border, #f0f0f0)',
                  borderRadius: 8,
                  padding: '10px 12px',
                  background: versionPreview?.id === item.id ? 'rgba(22, 119, 255,0.06)' : undefined,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Tag color="blue" bordered={false}>v{item.version}</Tag>
                  <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {item.title}
                  </span>
                  <span style={{ color: 'var(--servhub-muted-foreground)', fontSize: 12 }}>
                    {formatDateTime(item.createdAt)}
                  </span>
                </div>
                <div style={{ marginTop: 6, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Text type="secondary" style={{ flex: 1, fontSize: 12 }}>
                    {item.editorName || '未知编辑者'}
                  </Text>
                  <Button size="small" type="link" onClick={() => void previewVersion(item.id)}>
                    查看
                  </Button>
                  <Button
                    size="small"
                    type="link"
                    icon={<RollbackOutlined />}
                    onClick={() => rollbackVersion(item)}
                  >
                    回滚
                  </Button>
                </div>
                {versionPreview?.id === item.id && (
                  <div
                    className="kb-rich-text"
                    style={{
                      marginTop: 8,
                      maxHeight: 260,
                      overflow: 'auto',
                      borderTop: '1px dashed var(--servhub-border, #f0f0f0)',
                      paddingTop: 8,
                    }}
                    dangerouslySetInnerHTML={{ __html: prefixHtmlInternalUrls(versionPreview.content) }}
                  />
                )}
              </div>
            ))}
          </Space>
        )}
      </Drawer>

      <Modal
        open={moveOpen}
        title="移动到"
        okText="移动"
        cancelText="取消"
        onCancel={() => setMoveOpen(false)}
        onOk={handleMove}
        destroyOnHidden
      >
        <TreeSelect
          style={{ width: '100%' }}
          value={moveTarget}
          onChange={setMoveTarget}
          treeData={parentOptions}
          treeDefaultExpandAll
          allowClear
          placeholder="选择目标位置（留空=根级）"
          showSearch
          treeNodeFilterProp="title"
        />
      </Modal>

      <DocMetaModal
        open={metaOpen}
        doc={doc}
        projects={projects}
        onCancel={() => setMetaOpen(false)}
        onSubmit={handleUpdateMeta}
      />
    </div>
  );
}

function DocMetaModal({
  open,
  doc,
  projects,
  onCancel,
  onSubmit,
}: {
  open: boolean;
  doc: KnowledgeDocDetail;
  projects: KnowledgeProjectStat[];
  onCancel: () => void;
  onSubmit: (patch: { projectId?: string | null; category?: string; tags?: string[]; icon?: string }) => void;
}) {
  const [projectId, setProjectId] = useState<string | null>(doc.projectId);
  const [category, setCategory] = useState(doc.category ?? '');
  const [tags, setTags] = useState<string[]>(doc.tags ?? []);
  const [icon, setIcon] = useState(doc.icon ?? '');

  useEffect(() => {
    if (!open) return;
    setProjectId(doc.projectId);
    setCategory(doc.category ?? '');
    setTags(doc.tags ?? []);
    setIcon(doc.icon ?? '');
  }, [open, doc]);

  return (
    <Modal
      open={open}
      title="文档属性"
      okText="保存"
      cancelText="取消"
      onCancel={onCancel}
      onOk={() => onSubmit({ projectId, category, tags, icon })}
      destroyOnHidden
    >
      <Space direction="vertical" style={{ width: '100%' }} size={14}>
        <div>
          <Text type="secondary" style={{ fontSize: 12 }}>所属项目</Text>
          <Select
            style={{ width: '100%', marginTop: 4 }}
            value={projectId ?? '__shared__'}
            onChange={(value) => setProjectId(value === '__shared__' ? null : value)}
            options={[
              { value: '__shared__', label: '公共知识（所有项目可见）' },
              ...projects.map((project) => ({ value: project.id, label: project.name })),
            ]}
          />
        </div>
        <div>
          <Text type="secondary" style={{ fontSize: 12 }}>分类</Text>
          <Input
            style={{ marginTop: 4 }}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            placeholder="如：售后流程、产品知识"
          />
        </div>
        <div>
          <Text type="secondary" style={{ fontSize: 12 }}>标签</Text>
          <Select
            mode="tags"
            style={{ width: '100%', marginTop: 4 }}
            value={tags}
            onChange={setTags}
            placeholder="回车添加标签"
          />
        </div>
        <div>
          <Text type="secondary" style={{ fontSize: 12 }}>图标</Text>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
            {['', ...EMOJIS].map((item) => (
              <button
                key={item || 'none'}
                type="button"
                onClick={() => setIcon(item)}
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: 8,
                  cursor: 'pointer',
                  lineHeight: '28px',
                  border: `1px solid ${icon === item ? 'var(--servhub-primary)' : 'var(--servhub-divider)'}`,
                  background: icon === item ? 'var(--servhub-primary-light)' : 'transparent',
                }}
              >
                {item || '无'}
              </button>
            ))}
          </div>
        </div>
      </Space>
    </Modal>
  );
}
