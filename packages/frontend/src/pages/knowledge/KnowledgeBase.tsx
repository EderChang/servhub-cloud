import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Button,
  Dropdown,
  Empty,
  Input,
  Modal,
  Select,
  Space,
  Spin,
  Tooltip,
  Tree,
  Typography,
  message,
} from 'antd';
import type { DataNode } from 'antd/es/tree';
import {
  AppstoreOutlined,
  BarChartOutlined,
  BookOutlined,
  CloudSyncOutlined,
  DeleteOutlined,
  FileAddOutlined,
  RestOutlined,
  FileTextOutlined,
  FolderAddOutlined,
  FolderOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  StarFilled,
  TableOutlined,
} from '@ant-design/icons';
import {
  knowledgeApi,
  type KnowledgeInsights,
  type KnowledgeProjectOverview,
  type KnowledgeTreeNode,
} from '../../api';
import DocEditor from './DocEditor';
import DocLibrary from './DocLibrary';
import FeishuSyncModal from './FeishuSyncModal';
import TrashDrawer from './TrashDrawer';
import { countDocuments, findNode, groupRootsByProject } from './treeUtils';
import './knowledge.css';

/** 历史文档可能保存过 emoji 图标，界面统一过滤为系统文件图标，不展示 emoji */
const PICTO_ICON = /\p{Extended_Pictographic}|\uFE0F|\u200D/u;
const safeDocIcon = (icon?: string | null) => {
  const text = (icon ?? '').trim();
  return text && !PICTO_ICON.test(text) ? text : '';
};

const { Text } = Typography;

const LIBRARY_KEY = '__library__';

/** 左侧树栏宽度：可拖拽调整，记忆到本地，默认比原来宽一些，避免深层目录被压成省略号 */
const SIDEBAR_WIDTH_KEY = 'kb.sidebar.width';
const SIDEBAR_DEFAULT = 340;
const SIDEBAR_MIN = 260;
const SIDEBAR_MAX = 640;

function readSidebarWidth(): number {
  try {
    const value = Number(window.localStorage.getItem(SIDEBAR_WIDTH_KEY));
    if (Number.isFinite(value) && value >= SIDEBAR_MIN && value <= SIDEBAR_MAX) return value;
  } catch {
    /* localStorage 不可用时用默认值 */
  }
  return SIDEBAR_DEFAULT;
}

interface NewNodeState {
  open: boolean;
  type: 'document' | 'folder';
  parentId: string | null;
  projectId: string | null;
  title: string;
  category: string;
}

export default function KnowledgeBase() {
  const [searchParams] = useSearchParams();
  // 支持从工作台等位置深链到某一篇文档：/knowledge?doc=<id>
  const deepLinkDocRef = useRef<string | null>(searchParams.get('doc'));
  const [tree, setTree] = useState<KnowledgeTreeNode[]>([]);
  const [overview, setOverview] = useState<KnowledgeProjectOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [projectFilter, setProjectFilter] = useState<string>('all');
  const [selectedId, setSelectedId] = useState<string>(LIBRARY_KEY);
  const [expandedKeys, setExpandedKeys] = useState<React.Key[]>([]);
  const [keyword, setKeyword] = useState('');
  const [feishuOpen, setFeishuOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const [insightsOpen, setInsightsOpen] = useState(false);
  const [insights, setInsights] = useState<KnowledgeInsights | null>(null);
  const [insightsLoading, setInsightsLoading] = useState(false);
  const [libraryRevision, setLibraryRevision] = useState(0);
  const [newNode, setNewNode] = useState<NewNodeState>({
    open: false,
    type: 'document',
    parentId: null,
    projectId: null,
    title: '',
    category: '',
  });
  const [sidebarWidth, setSidebarWidth] = useState<number>(readSidebarWidth);

  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_WIDTH_KEY, String(sidebarWidth));
    } catch {
      /* 忽略隐私模式下的写入失败 */
    }
  }, [sidebarWidth]);

  /** 拖拽分栏：限制在 [260, 640] 且给右侧正文至少留 420px */
  const startSidebarResize = (event: {
    clientX: number;
    preventDefault: () => void;
  }) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = sidebarWidth;
    document.body.classList.add('kb-resizing');

    const handleMove = (moveEvent: MouseEvent) => {
      const upper = Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, window.innerWidth - 420));
      const next = Math.min(Math.max(startWidth + moveEvent.clientX - startX, SIDEBAR_MIN), upper);
      setSidebarWidth(next);
    };
    const handleUp = () => {
      document.body.classList.remove('kb-resizing');
      document.removeEventListener('mousemove', handleMove);
      document.removeEventListener('mouseup', handleUp);
    };
    document.addEventListener('mousemove', handleMove);
    document.addEventListener('mouseup', handleUp);
  };

  // 同一页面内 URL 上的 doc 变化（例如从页眉全局搜索再选一篇）也要跟着切换
  const handledDocParamRef = useRef<string | null>(searchParams.get('doc'));
  useEffect(() => {
    const docId = searchParams.get('doc');
    if (!docId || docId === handledDocParamRef.current) return;
    handledDocParamRef.current = docId;
    deepLinkDocRef.current = docId;
    const target = findNode(tree, docId);
    if (target) {
      setSelectedId(docId);
      deepLinkDocRef.current = null;
    }
  }, [searchParams, tree]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [treeData, overviewData] = await Promise.all([
        knowledgeApi.tree(projectFilter === 'all' ? undefined : projectFilter),
        knowledgeApi.projects(),
      ]);
      setTree(treeData || []);
      setOverview(overviewData);

      // 默认展开所有目录，但折叠节点过多时只展开第一层
      const keys: React.Key[] = [];
      const collect = (nodes: KnowledgeTreeNode[], depth: number) => {
        nodes.forEach((node) => {
          if (node.children?.length && depth < 2) {
            keys.push(node.id);
            collect(node.children, depth + 1);
          }
        });
      };
      collect(treeData || [], 0);
      // 「全部项目」视图下按项目分组，分组本身也要默认展开
      (treeData || []).forEach((node) => {
        keys.push(`group:${node.projectId ?? 'shared'}`);
      });
      setExpandedKeys((prev) => Array.from(new Set([...prev, ...keys])));

      // 深链：树加载完成后定位到目标文档
      const deepLink = deepLinkDocRef.current;
      if (deepLink) {
        const target = findNode(treeData || [], deepLink);
        if (target) {
          setSelectedId(deepLink);
          deepLinkDocRef.current = null;
        }
      }
    } catch (error: any) {
      message.error(error?.message ?? '加载知识库失败');
    } finally {
      setLoading(false);
    }
  }, [projectFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const projects = overview?.projects ?? [];
  const sharedCount = overview?.shared.count ?? 0;
  const feishuCount = overview?.feishuCount ?? 0;

  /** 标题搜索：保留命中节点及其祖先 */
  const filteredTree = useMemo(() => {
    const query = keyword.trim().toLowerCase();
    if (!query) return tree;
    const filter = (nodes: KnowledgeTreeNode[]): KnowledgeTreeNode[] =>
      nodes
        .map((node) => {
          const children = node.children?.length ? filter(node.children) : [];
          const hit = node.title.toLowerCase().includes(query);
          if (hit || children.length) return { ...node, children };
          return null;
        })
        .filter((node): node is KnowledgeTreeNode => Boolean(node));
    return filter(tree);
  }, [tree, keyword]);

  const treeData = useMemo<DataNode[]>(() => {
    const renderNode = (node: KnowledgeTreeNode): DataNode => {
      const isFolder = node.type === 'folder';
      const hasChildren = Boolean(node.children?.length);
      return {
        key: node.id,
        title: (
          <div className="kb-tree-node">
            <span className="kb-tree-node__icon">
              {safeDocIcon(node.icon) ? (
                <span>{safeDocIcon(node.icon)}</span>
              ) : isFolder ? (
                <FolderOutlined style={{ color: '#ffd000' }} />
              ) : node.sourceObjType === 'sheet' || node.sourceObjType === 'bitable' ? (
                <TableOutlined style={{ color: '#5e9a22' }} />
              ) : (
                <FileTextOutlined style={{ color: 'var(--servhub-muted-foreground)' }} />
              )}
            </span>
            {/* 窄栏 + 深层缩进时标题必被截断，统一用 Tooltip 悬浮展示完整名称 */}
            <Tooltip
              title={node.source === 'feishu' ? `飞书同步 · ${node.title}` : node.title}
              placement="right"
              mouseEnterDelay={0.35}
              overlayStyle={{ maxWidth: 460 }}
            >
              <span className="kb-tree-node__label">{node.title}</span>
            </Tooltip>
            {node.source === 'feishu' && <span className="kb-tree-node__badge">飞书</span>}
            {node.isPinned && <StarFilled style={{ color: '#ffd000', fontSize: 11, flex: 'none' }} />}
            <span className="kb-tree-node__actions" onClick={(e) => e.stopPropagation()} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}>
              {isFolder && (
                <Tooltip title="新建子文档">
                  <Button
                    type="text"
                    size="small"
                    icon={<PlusOutlined />}
                    onClick={() =>
                      openNewNode('document', node.id, node.projectId ?? null)
                    } role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
                  />
                </Tooltip>
              )}
              <Tooltip title="删除">
                <Button
                  type="text"
                  size="small"
                  danger
                  icon={<DeleteOutlined />}
                  onClick={() => confirmDelete(node)}
                />
              </Tooltip>
            </span>
          </div>
        ),
        isLeaf: !hasChildren,
        children: hasChildren ? node.children.map(renderNode) : undefined,
      };
    };

    // 未搜索时按项目分组：既支持「全部项目」总览，也能在单项目下把公共知识单独成组
    if (!keyword.trim() && projectFilter !== 'shared') {
      const groups = groupRootsByProject(filteredTree, projects);
      return groups.map((group) => ({
        key: `group:${group.projectId ?? 'shared'}`,
        selectable: false,
        title: (
          <span className="kb-sidebar__group-title">
            <span
              className="kb-project-dot"
              style={{ background: group.color ?? 'var(--servhub-muted-foreground)', marginRight: 6 }}
            />
            {group.name}
            <span style={{ marginLeft: 6, opacity: 0.7 }}>{countDocuments(group.nodes)}</span>
          </span>
        ),
        children: group.nodes.map(renderNode),
      }));
    }
    return filteredTree.map(renderNode);
  }, [filteredTree, projectFilter, projects, keyword]);

  const selectedNode = useMemo(
    () => (selectedId === LIBRARY_KEY ? null : findNode(tree, selectedId)),
    [tree, selectedId],
  );

  const openNewNode = (type: 'document' | 'folder', parentId: string | null, projectId: string | null) => {
    setNewNode({
      open: true,
      type,
      parentId,
      projectId: projectId ?? (projectFilter !== 'all' && projectFilter !== 'shared' ? projectFilter : null),
      title: '',
      category: '',
    });
  };

  const handleCreate = async () => {
    const title = newNode.title.trim() || (newNode.type === 'folder' ? '新建文件夹' : '未命名文档');
    try {
      const created = await knowledgeApi.create({
        title,
        type: newNode.type,
        parentId: newNode.parentId,
        projectId: newNode.projectId,
        category: newNode.category || undefined,
      });
      setNewNode((prev) => ({ ...prev, open: false }));
      await loadData();
      if (newNode.parentId) {
        setExpandedKeys((prev) => Array.from(new Set([...prev, newNode.parentId as string])));
      }
      if (newNode.type === 'document') setSelectedId(created.id);
      message.success(newNode.type === 'folder' ? '文件夹已创建' : '文档已创建');
    } catch (error: any) {
      message.error(error?.message ?? '创建失败');
    }
  };

  const confirmDelete = (node: KnowledgeTreeNode) => {
    Modal.confirm({
      title: `删除${node.type === 'folder' ? '文件夹' : '文档'}`,
      content:
        node.type === 'folder'
          ? `确定删除「${node.title}」及其所有子项？删除后不可恢复。`
          : `确定删除「${node.title}」？删除后不可恢复。`,
      okText: '删除',
      okType: 'danger',
      cancelText: '取消',
      onOk: async () => {
        try {
          await knowledgeApi.remove(node.id);
          message.success('已删除');
          if (selectedId === node.id) setSelectedId(LIBRARY_KEY);
          await loadData();
        } catch (error: any) {
          message.error(error?.message ?? '删除失败');
        }
      },
    });
  };

  const patchTreeNode = (id: string, patch: Partial<KnowledgeTreeNode>) => {
    const apply = (nodes: KnowledgeTreeNode[]): KnowledgeTreeNode[] =>
      nodes.map((node) => {
        if (node.id === id) return { ...node, ...patch };
        if (node.children?.length) return { ...node, children: apply(node.children) };
        return node;
      });
    setTree((prev) => apply(prev));
  };

  const handleDocUpdated = (id: string, patch: Partial<KnowledgeTreeNode>) => {
    patchTreeNode(id, patch);
    if (patch.title) setLibraryRevision((value) => value + 1);
  };

  const handleOpenDoc = (id: string) => {
    if (id === LIBRARY_KEY) {
      setSelectedId(LIBRARY_KEY);
      return;
    }
    setSelectedId(id);
    const path: string[] = [];
    const walk = (nodes: KnowledgeTreeNode[], trail: string[]): boolean => {
      for (const node of nodes) {
        if (node.id === id) {
          path.push(...trail);
          return true;
        }
        if (node.children?.length && walk(node.children, [...trail, node.id])) return true;
      }
      return false;
    };
    walk(tree, []);
    if (path.length) setExpandedKeys((prev) => Array.from(new Set([...prev, ...path])));
  };

  const openInsights = async () => {
    setInsightsOpen(true);
    setInsightsLoading(true);
    try {
      setInsights(await knowledgeApi.insights(30));
    } catch (error: any) {
      message.error(error?.message ?? '运营数据加载失败');
      setInsights(null);
    } finally {
      setInsightsLoading(false);
    }
  };

  const totalDocs = countDocuments(tree);

  return (
    <div className="kb-page">
      <aside
        className="kb-sidebar"
        style={{ width: sidebarWidth, minWidth: sidebarWidth, maxWidth: sidebarWidth }}
      >
        <div className="kb-sidebar__head">
          <span className="kb-sidebar__title">
            <BookOutlined style={{ color: 'var(--servhub-primary)' }} />
            知识库
          </span>
          <Space size={2}>
            <Tooltip title="刷新">
              <Button type="text" size="small" icon={<ReloadOutlined />} loading={loading} onClick={() => void loadData()} />
            </Tooltip>
            <Tooltip title="从飞书同步">
              <Button type="text" size="small" icon={<CloudSyncOutlined />} onClick={() => setFeishuOpen(true)} />
            </Tooltip>
            <Tooltip title="运营数据">
              <Button type="text" size="small" icon={<BarChartOutlined />} onClick={() => void openInsights()} />
            </Tooltip>
            <Tooltip title="回收站">
              <Button data-tour="kb-trash" type="text" size="small" icon={<RestOutlined />} onClick={() => setTrashOpen(true)} />
            </Tooltip>
            <Dropdown
              trigger={['click']}
              menu={{
                items: [
                  {
                    key: 'doc',
                    label: <span data-tour="kb-new-doc">新建文档</span>,
                    icon: <FileAddOutlined />,
                  },
                  { key: 'folder', label: '新建文件夹', icon: <FolderAddOutlined /> },
                ],
                // 菜单 key 是 'doc' / 'folder'，而记录类型是 'document' / 'folder'。
                // 以前直接把 key 当类型传，新建出来的文档 type='doc'，后续判断全不成立
                // （典型表现：创建后不进编辑器）。
                onClick: ({ key }) =>
                  openNewNode(key === 'folder' ? 'folder' : 'document', null, null),
              }}
            >
              <Button data-tour="kb-new" type="primary" size="small" icon={<PlusOutlined />} />
            </Dropdown>
          </Space>
        </div>

        <div className="kb-sidebar__filters">
          <Input
            data-tour="kb-search"
            allowClear
            size="small"
            prefix={<SearchOutlined style={{ color: 'var(--servhub-muted-foreground)' }} />}
            placeholder="搜索标题，回车全文搜索"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            onPressEnter={() => {
              setKeyword('');
              setSelectedId(LIBRARY_KEY);
            }}
          />
          <Select
            size="small"
            value={projectFilter}
            onChange={(value) => {
              setProjectFilter(value);
              setSelectedId(LIBRARY_KEY);
            }}
            options={[
              { value: 'all', label: `全部项目（${projects.length}）` },
              { value: 'shared', label: `公共知识（${sharedCount}）` },
              ...projects.map((project) => ({
                value: project.id,
                label: `${project.name}${project.count ? `（${project.count}）` : ''}`,
              })),
            ]}
          />
          <div style={{ display: 'flex', gap: 6 }}>
            <Button
              size="small"
              block
              type={selectedId === LIBRARY_KEY ? 'primary' : 'default'}
              icon={<AppstoreOutlined />}
              onClick={() => setSelectedId(LIBRARY_KEY)}
            >
              全部文档
            </Button>
          </div>
        </div>

        <div className="kb-sidebar__scroll kb-tree">
          {loading && tree.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 40 }}>
              <Spin />
            </div>
          ) : treeData.length === 0 ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={keyword ? '没有匹配的标题' : '还没有知识内容'}
              style={{ marginTop: 40 }}
            >
              <Button size="small" type="primary" icon={<PlusOutlined />} onClick={() => openNewNode('document', null, null)}>
                新建文档
              </Button>
            </Empty>
          ) : (
            <Tree
              blockNode
              showLine={{ showLeafIcon: false }}
              treeData={treeData}
              selectedKeys={selectedId === LIBRARY_KEY ? [] : [selectedId]}
              expandedKeys={expandedKeys}
              onExpand={(keys) => setExpandedKeys(keys)}
              onSelect={(keys) => {
                const key = keys[0];
                if (typeof key === 'string' && !key.startsWith('group:')) {
                  setSelectedId(key);
                }
              }}
            />
          )}
        </div>

        <div className="kb-sidebar__foot">
          <span>共 {totalDocs} 篇文档</span>
          <span>飞书同步 {feishuCount} 篇</span>
        </div>

        <div
          className="kb-sidebar__resizer"
          role="separator"
          aria-orientation="vertical"
          aria-label="调整知识库侧栏宽度"
          title="拖动调整宽度，双击恢复默认"
          onMouseDown={startSidebarResize}
          onDoubleClick={() => setSidebarWidth(SIDEBAR_DEFAULT)}
        />
      </aside>

      <main className="kb-main">
        {selectedId === LIBRARY_KEY ? (
          <DocLibrary
            projects={projects}
            projectFilter={projectFilter}
            onProjectFilterChange={setProjectFilter}
            onOpenDoc={handleOpenDoc}
            onCreateDoc={() => openNewNode('document', null, null)}
            revision={libraryRevision}
          />
        ) : selectedNode && selectedNode.type === 'folder' ? (
          <FolderView
            folder={selectedNode}
            onOpenDoc={handleOpenDoc}
            onCreateDoc={() => openNewNode('document', selectedNode.id, selectedNode.projectId)}
            onCreateFolder={() => openNewNode('folder', selectedNode.id, selectedNode.projectId)}
            onDelete={() => confirmDelete(selectedNode)}
          />
        ) : selectedId ? (
          <DocEditor
            docId={selectedId}
            tree={tree}
            projects={projects}
            onOpenDoc={handleOpenDoc}
            onDocUpdated={handleDocUpdated}
            onTreeChanged={() => void loadData()}
            onDeleted={(id) => {
              if (selectedId === id) setSelectedId(LIBRARY_KEY);
              void loadData();
            }}
            onCreated={(id) => {
              void loadData();
              setSelectedId(id);
            }}
          />
        ) : (
          <div className="kb-main__empty">
            <BookOutlined className="kb-main__empty-icon" />
            <Text type="secondary">从左侧选择文档，或新建一篇</Text>
            <Space>
              <Button type="primary" icon={<PlusOutlined />} onClick={() => openNewNode('document', null, null)}>
                新建文档
              </Button>
              <Button icon={<CloudSyncOutlined />} onClick={() => setFeishuOpen(true)}>
                从飞书同步
              </Button>
            </Space>
          </div>
        )}
      </main>

      <Modal
        open={newNode.open}
        title={newNode.type === 'folder' ? '新建文件夹' : '新建文档'}
        okText="创建"
        okButtonProps={{ ...({ 'data-tour': 'kb-new-submit' } as any) }}
        cancelText="取消"
        onCancel={() => setNewNode((prev) => ({ ...prev, open: false }))}
        onOk={handleCreate}
        destroyOnHidden
      >
        <Space direction="vertical" style={{ width: '100%' }} size={12}>
          <div>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {newNode.type === 'folder' ? '文件夹名称' : '文档标题'}
            </Text>
            <Input
              data-tour="kb-new-title"
              autoFocus
              style={{ marginTop: 4 }}
              value={newNode.title}
              maxLength={100}
              placeholder={newNode.type === 'folder' ? '如：售后流程' : '如：大促话术规范'}
              onChange={(e) => setNewNode((prev) => ({ ...prev, title: e.target.value }))}
              onPressEnter={handleCreate}
            />
          </div>
          <div>
            <Text type="secondary" style={{ fontSize: 12 }}>所属项目</Text>
            <Select
              style={{ width: '100%', marginTop: 4 }}
              value={newNode.projectId ?? '__shared__'}
              onChange={(value) =>
                setNewNode((prev) => ({ ...prev, projectId: value === '__shared__' ? null : value }))
              }
              options={[
                { value: '__shared__', label: '公共知识（所有项目可见）' },
                ...projects.map((project) => ({ value: project.id, label: project.name })),
              ]}
            />
          </div>
          {newNode.type === 'document' && (
            <div>
              <Text type="secondary" style={{ fontSize: 12 }}>分类（可选）</Text>
              <Input
                style={{ marginTop: 4 }}
                value={newNode.category}
                placeholder="如：售后、物流"
                onChange={(e) => setNewNode((prev) => ({ ...prev, category: e.target.value }))}
              />
            </div>
          )}
          {newNode.parentId && (
            <Text type="secondary" style={{ fontSize: 12 }}>
              将创建在「{findNode(tree, newNode.parentId)?.title ?? '所选目录'}」下
            </Text>
          )}
        </Space>
      </Modal>

      <Modal
        open={insightsOpen}
        title="知识运营（近 30 天）"
        footer={null}
        width={720}
        onCancel={() => setInsightsOpen(false)}
        destroyOnHidden
      >
        {insightsLoading ? (
          <div style={{ padding: 40, textAlign: 'center' }}>
            <Spin />
          </div>
        ) : !insights ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无数据" />
        ) : (
          <div>
            <div style={{ display: 'flex', gap: 12 }}>
              {[
                { label: '文档总数', value: insights.docs.total },
                { label: '30 天内更新', value: `${insights.docs.freshness}%` },
                { label: '召回命中率', value: `${insights.usage.clickRate}%` },
                { label: '插入使用率', value: `${insights.usage.insertRate}%` },
              ].map((item) => (
                <div
                  key={item.label}
                  style={{
                    flex: 1,
                    border: '1px solid var(--servhub-border, #f0f0f0)',
                    borderRadius: 8,
                    padding: '12px 14px',
                    textAlign: 'center',
                  }}
                >
                  <div style={{ fontSize: 22, fontWeight: 600 }}>{item.value}</div>
                  <div style={{ fontSize: 12, color: 'var(--servhub-muted-foreground)' }}>
                    {item.label}
                  </div>
                </div>
              ))}
            </div>

            <div style={{ display: 'flex', gap: 16, marginTop: 16 }}>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 500, marginBottom: 8 }}>
                  搜不到的知识（Top 10）
                </div>
                {insights.topMisses.length === 0 ? (
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    这段时间没有检索落空，挺健康
                  </Text>
                ) : (
                  <Space direction="vertical" size={6} style={{ width: '100%' }}>
                    {insights.topMisses.map((item) => (
                      <div key={item.query} style={{ display: 'flex', gap: 8, fontSize: 12 }}>
                        <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {item.query}
                        </span>
                        <span style={{ color: 'var(--servhub-muted-foreground)' }}>{item.count} 次</span>
                      </div>
                    ))}
                  </Space>
                )}
              </div>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 500, marginBottom: 8 }}>被引用最多的知识</div>
                {insights.topInserted.length === 0 ? (
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    还没有坐席从工单里插入知识
                  </Text>
                ) : (
                  <Space direction="vertical" size={6} style={{ width: '100%' }}>
                    {insights.topInserted.map((item) => (
                      <div key={item.docId ?? item.title} style={{ display: 'flex', gap: 8, fontSize: 12 }}>
                        <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {item.title}
                        </span>
                        <span style={{ color: 'var(--servhub-muted-foreground)' }}>{item.count} 次</span>
                      </div>
                    ))}
                  </Space>
                )}
              </div>
            </div>

            <Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 16 }}>
              曝光 {insights.usage.exposes} · 点击 {insights.usage.clicks} · 插入{' '}
              {insights.usage.inserts} · 无结果 {insights.usage.misses}
            </Text>
          </div>
        )}
      </Modal>

      <TrashDrawer
        open={trashOpen}
        onClose={() => setTrashOpen(false)}
        onChanged={() => {
          void loadData();
          setLibraryRevision((value) => value + 1);
        }}
      />

      <FeishuSyncModal
        open={feishuOpen}
        projects={projects}
        tree={tree}
        defaultProjectId={projectFilter !== 'all' && projectFilter !== 'shared' ? projectFilter : null}
        onClose={() => setFeishuOpen(false)}
        onImported={() => {
          void loadData();
          setLibraryRevision((value) => value + 1);
        }}
      />
    </div>
  );
}

function FolderView({
  folder,
  onOpenDoc,
  onCreateDoc,
  onCreateFolder,
  onDelete,
}: {
  folder: KnowledgeTreeNode;
  onOpenDoc: (id: string) => void;
  onCreateDoc: () => void;
  onCreateFolder: () => void;
  onDelete: () => void;
}) {
  const children = folder.children ?? [];
  return (
    <div className="kb-doc">
      <div className="kb-doc__head">
        <div className="kb-doc__title-row">
          <div className="kb-doc__title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <FolderOutlined style={{ color: '#ffd000' }} />
            {folder.title}
          </div>
          <div className="kb-doc__actions">
            <Button size="small" icon={<FileAddOutlined />} onClick={onCreateDoc}>新建文档</Button>
            <Button size="small" icon={<FolderAddOutlined />} onClick={onCreateFolder}>新建子文件夹</Button>
            <Button size="small" danger icon={<DeleteOutlined />} onClick={onDelete} />
          </div>
        </div>
        <div className="kb-doc__meta">
          <span>{children.length} 个子项</span>
          <span className="kb-dot" />
          <span>含 {countDocuments(children)} 篇文档</span>
        </div>
      </div>
      <div className="kb-doc__body">
        <div className="kb-doc__content" style={{ maxWidth: 'none' }}>
          {children.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="该文件夹为空">
              <Button type="primary" icon={<FileAddOutlined />} onClick={onCreateDoc}>新建文档</Button>
            </Empty>
          ) : (
            <div className="kb-folder__grid">
              {children.map((child) => (
                <div key={child.id} className="kb-folder__item" onClick={() => onOpenDoc(child.id)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}>
                  <div className="kb-folder__item-title">
                    {safeDocIcon(child.icon) ? (
                      <span>{safeDocIcon(child.icon)}</span>
                    ) : child.type === 'folder' ? (
                      <FolderOutlined style={{ color: '#ffd000' }} />
                    ) : (
                      <FileTextOutlined style={{ color: 'var(--servhub-muted-foreground)' }} />
                    )}
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {child.title}
                    </span>
                  </div>
                  <div className="kb-folder__item-desc">
                    {child.type === 'folder'
                      ? `${child.children?.length ?? 0} 个子项`
                      : child.source === 'feishu'
                        ? '飞书同步文档'
                        : '平台内文档'}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
