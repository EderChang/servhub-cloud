import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Button,
  Dropdown,
  Empty,
  Input,
  Modal,
  Popconfirm,
  Space,
  Spin,
  Tree,
  Typography,
  message,
} from 'antd';
import type { DataNode, TreeProps } from 'antd/es/tree';
import {
  DeleteOutlined,
  EditOutlined,
  FileOutlined,
  FolderOutlined,
  PlusOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import { knowledgeApi, type KnowledgeTreeNode } from '../../api';
import RichTextEditor from '../../components/RichTextEditor';
import { formatDateTime } from '../../utils';

const { Title, Text } = Typography;

interface SelectedNode extends KnowledgeTreeNode {
  path: string[];
}

/** 将 KnowledgeTreeNode[] 转为 antd Tree DataNode[] */
function buildTreeData(
  nodes: KnowledgeTreeNode[],
  onEdit: (node: KnowledgeTreeNode) => void,
  onDelete: (node: KnowledgeTreeNode) => void,
  onAddChild: (parent: KnowledgeTreeNode) => void,
): DataNode[] {
  return nodes.map((node) => {
    const isFolder = node.type === 'folder';
    return {
      key: node.id,
      title: (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingRight: 8,
          }}
        >
          <span style={{ display: 'flex', alignItems: 'center', gap: 6, overflow: 'hidden' }}>
            {isFolder ? <FolderOutlined style={{ color: '#faad14' }} /> : <FileOutlined style={{ color: '#8c8c8c' }} />}
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {node.title}
            </span>
          </span>
          <span
            className="kb-tree-actions"
            style={{ display: 'none', gap: 4 }}
            onClick={(e) => e.stopPropagation()}
          >
            {isFolder && (
              <Button
                type="text"
                size="small"
                icon={<PlusOutlined />}
                onClick={() => onAddChild(node)}
                title="新建子项"
              />
            )}
            <Button
              type="text"
              size="small"
              icon={<EditOutlined />}
              onClick={() => onEdit(node)}
              title="编辑"
            />
            <Popconfirm
              title="删除"
              description={isFolder ? '确定删除该文件夹及其所有子项？' : '确定删除该文档？'}
              onConfirm={() => onDelete(node)}
              okText="删除"
              okType="danger"
              cancelText="取消"
            >
              <Button type="text" size="small" danger icon={<DeleteOutlined />} title="删除" />
            </Popconfirm>
          </span>
        </div>
      ),
      children: node.children?.length
        ? buildTreeData(node.children, onEdit, onDelete, onAddChild)
        : undefined,
      isLeaf: !isFolder,
    };
  });
}

export default function KnowledgeBase() {
  const [tree, setTree] = useState<KnowledgeTreeNode[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [selectedNode, setSelectedNode] = useState<SelectedNode | null>(null);
  const [expandedKeys, setExpandedKeys] = useState<React.Key[]>([]);

  // 编辑/创建 Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<'create' | 'edit'>('create');
  const [modalParent, setModalParent] = useState<KnowledgeTreeNode | null>(null);
  const [editingNode, setEditingNode] = useState<KnowledgeTreeNode | null>(null);
  const [modalTitle, setModalTitle] = useState('');
  const [modalType, setModalType] = useState<'folder' | 'document'>('document');
  const [modalContent, setModalContent] = useState('');
  const [modalCategory, setModalCategory] = useState('');
  const [saving, setSaving] = useState(false);

  // 文档编辑
  const [docContent, setDocContent] = useState('');
  const [docTitle, setDocTitle] = useState('');
  const [docSaving, setDocSaving] = useState(false);

  const loadTree = useCallback(async () => {
    setLoading(true);
    try {
      const data = await knowledgeApi.tree();
      setTree(data || []);
      // 自动展开所有文件夹
      const expandKeys: React.Key[] = [];
      const collect = (nodes: KnowledgeTreeNode[]) => {
        nodes.forEach((n) => {
          if (n.type === 'folder' && n.children?.length) {
            expandKeys.push(n.id);
            collect(n.children);
          }
        });
      };
      collect(data || []);
      setExpandedKeys(expandKeys);
    } catch (e: any) {
      message.error(e?.message ?? '加载知识树失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadTree();
  }, [loadTree]);

  /** 查找节点及其路径 */
  const findNodeWithPath = useCallback(
    (nodes: KnowledgeTreeNode[], id: string, path: string[] = []): SelectedNode | null => {
      for (const n of nodes) {
        const currentPath = [...path, n.title];
        if (n.id === id) return { ...n, path: currentPath };
        if (n.children?.length) {
          const found = findNodeWithPath(n.children, id, currentPath);
          if (found) return found;
        }
      }
      return null;
    },
    [],
  );

  const onSelect: TreeProps['onSelect'] = (keys) => {
    const key = keys[0] as string;
    if (!key) {
      setSelectedKey(null);
      setSelectedNode(null);
      return;
    }
    setSelectedKey(key);
    const node = findNodeWithPath(tree, key);
    setSelectedNode(node);
    if (node && node.type === 'document') {
      setDocTitle(node.title);
      setDocContent(node.content || '');
    }
  };

  // ---- 创建 ----
  const openCreate = (parent?: KnowledgeTreeNode | null) => {
    setModalMode('create');
    setModalParent(parent || null);
    setEditingNode(null);
    setModalTitle('');
    setModalType('document');
    setModalContent('');
    setModalCategory('');
    setModalOpen(true);
  };

  const openCreateFolder = (parent?: KnowledgeTreeNode | null) => {
    setModalMode('create');
    setModalParent(parent || null);
    setEditingNode(null);
    setModalTitle('');
    setModalType('folder');
    setModalContent('');
    setModalCategory('');
    setModalOpen(true);
  };

  // ---- 编辑 ----
  const openEdit = (node: KnowledgeTreeNode) => {
    setModalMode('edit');
    setEditingNode(node);
    setModalParent(null);
    setModalTitle(node.title);
    setModalType(node.type);
    setModalContent(node.content || '');
    setModalCategory(node.category || '');
    setModalOpen(true);
  };

  const handleSave = async () => {
    if (!modalTitle.trim()) {
      message.warning('请输入标题');
      return;
    }
    setSaving(true);
    try {
      if (modalMode === 'create') {
        await knowledgeApi.create({
          title: modalTitle.trim(),
          content: modalType === 'document' ? modalContent : '',
          category: modalCategory || undefined,
          parentId: modalParent?.id ?? null,
          type: modalType,
        });
        message.success(modalType === 'folder' ? '文件夹已创建' : '文档已创建');
      } else if (editingNode) {
        await knowledgeApi.update(editingNode.id, {
          title: modalTitle.trim(),
          content: modalType === 'document' ? modalContent : '',
          category: modalCategory || undefined,
          type: modalType,
        });
        message.success('已保存');
      }
      setModalOpen(false);
      await loadTree();
    } catch (e: any) {
      message.error(e?.message ?? '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (node: KnowledgeTreeNode) => {
    try {
      await knowledgeApi.remove(node.id);
      message.success('已删除');
      if (selectedKey === node.id) {
        setSelectedKey(null);
        setSelectedNode(null);
      }
      await loadTree();
    } catch (e: any) {
      message.error(e?.message ?? '删除失败');
    }
  };

  // ---- 文档内容实时保存 ----
  const handleSaveDoc = async () => {
    if (!selectedNode || selectedNode.type !== 'document') return;
    setDocSaving(true);
    try {
      await knowledgeApi.update(selectedNode.id, {
        title: docTitle.trim() || selectedNode.title,
        content: docContent,
      });
      message.success('文档已保存');
      await loadTree();
      // 保持选中
      setSelectedNode((prev) => prev ? { ...prev, title: docTitle, content: docContent } : null);
    } catch (e: any) {
      message.error(e?.message ?? '保存失败');
    } finally {
      setDocSaving(false);
    }
  };

  const treeData = useMemo(
    () => buildTreeData(tree, openEdit, handleDelete, openCreate),
    [tree],
  );

  // 根级新建菜单
  const rootMenuItems = [
    { key: 'folder', label: '新建文件夹', icon: <FolderOutlined /> },
    { key: 'document', label: '新建文档', icon: <FileOutlined /> },
  ];

  return (
    <div style={{ display: 'flex', gap: 0, height: 'calc(100vh - 140px)', minHeight: 500 }}>
      <style>{`
        .kb-tree .ant-tree-node-content-wrapper:hover .kb-tree-actions { display: flex !important; }
        .kb-tree .ant-tree-node-selected .kb-tree-actions { display: flex !important; }
      `}</style>

      {/* 左侧：文件树 */}
      <div
        style={{
          width: 280,
          minWidth: 280,
          borderRight: '1px solid var(--servhub-divider)',
          display: 'flex',
          flexDirection: 'column',
          background: 'var(--servhub-fill-soft)',
        }}
      >
        <div
          style={{
            padding: '10px 12px',
            borderBottom: '1px solid #f0f0f0',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <Text strong style={{ fontSize: 14 }}>
            <FolderOutlined style={{ color: '#faad14', marginRight: 6 }} />
            知识库
          </Text>
          <Space size={2}>
            <Button
              type="text"
              size="small"
              icon={<ReloadOutlined />}
              onClick={loadTree}
              loading={loading}
              title="刷新"
            />
            <Dropdown
              menu={{
                items: rootMenuItems,
                onClick: ({ key }) => {
                  if (key === 'folder') openCreateFolder(null);
                  else openCreate(null);
                },
              }}
              trigger={['click']}
            >
              <Button type="primary" size="small" icon={<PlusOutlined />} />
            </Dropdown>
          </Space>
        </div>
        <div style={{ flex: 1, overflow: 'auto', padding: '4px 8px' }} className="kb-tree">
          {loading && tree.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 40 }}>
              <Spin />
            </div>
          ) : tree.length === 0 ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="暂无知识"
              style={{ marginTop: 40 }}
            />
          ) : (
            <Tree
              treeData={treeData}
              selectedKeys={selectedKey ? [selectedKey] : []}
              expandedKeys={expandedKeys}
              onExpand={(keys) => setExpandedKeys(keys)}
              onSelect={onSelect}
              blockNode
              showLine
              style={{ background: 'transparent' }}
            />
          )}
        </div>
      </div>

      {/* 右侧：内容区 */}
      <div style={{ flex: 1, overflow: 'auto', padding: '16px 24px' }}>
        {!selectedNode ? (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', color: '#999' }}>
            <FileOutlined style={{ fontSize: 48, marginBottom: 16, color: '#d9d9d9' }} />
            <Text type="secondary">选择左侧的文档查看内容，或点击 + 新建</Text>
          </div>
        ) : selectedNode.type === 'folder' ? (
          <div>
            <div style={{ marginBottom: 16 }}>
              <Title level={4} style={{ margin: 0 }}>
                <FolderOutlined style={{ color: '#faad14', marginRight: 8 }} />
                {selectedNode.title}
              </Title>
              {selectedNode.path.length > 1 && (
                <Text type="secondary" style={{ fontSize: 12 }}>
                  路径：{selectedNode.path.slice(0, -1).join(' / ')}
                </Text>
              )}
            </div>
            <Space>
              <Button icon={<PlusOutlined />} onClick={() => openCreate(selectedNode)}>
                新建文档
              </Button>
              <Button icon={<FolderOutlined />} onClick={() => openCreateFolder(selectedNode)}>
                新建子文件夹
              </Button>
            </Space>
            {selectedNode.children?.length ? (
              <div style={{ marginTop: 16 }}>
                <Text type="secondary">包含 {selectedNode.children.length} 个子项</Text>
              </div>
            ) : (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="该文件夹为空" style={{ marginTop: 40 }} />
            )}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
            {/* 文档标题 */}
            <div style={{ marginBottom: 12 }}>
              <Input
                value={docTitle}
                onChange={(e) => setDocTitle(e.target.value)}
                placeholder="文档标题"
                style={{ fontSize: 18, fontWeight: 600, border: 'none', borderBottom: '2px solid #f0f0f0', borderRadius: 0, padding: '4px 0' }}
              />
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {selectedNode.path.length > 1 ? `路径：${selectedNode.path.slice(0, -1).join(' / ')}` : '根级文档'}
                  {'  ·  '}
                  更新于 {formatDateTime(selectedNode.updatedAt)}
                </Text>
                <Button
                  type="primary"
                  size="small"
                  icon={<EditOutlined />}
                  onClick={handleSaveDoc}
                  loading={docSaving}
                >
                  保存
                </Button>
              </div>
            </div>
            {/* 文档内容编辑器（富文本） */}
            <div style={{ flex: 1, minHeight: 300 }}>
              <RichTextEditor
                value={docContent}
                onChange={setDocContent}
                placeholder="在此输入文档内容..."
                minHeight={300}
              />
            </div>
          </div>
        )}
      </div>

      {/* 创建/编辑 Modal */}
      <Modal
        open={modalOpen}
        title={
          modalMode === 'create'
            ? `${modalType === 'folder' ? '新建文件夹' : '新建文档'}${modalParent ? ` - ${modalParent.title}` : ''}`
            : `编辑${modalType === 'folder' ? '文件夹' : '文档'}`
        }
        onCancel={() => setModalOpen(false)}
        onOk={handleSave}
        confirmLoading={saving}
        okText="保存"
        cancelText="取消"
        destroyOnHidden
        width={modalType === 'folder' ? 480 : 640}
      >
        <div style={{ marginBottom: 12 }}>
          <Text type="secondary" style={{ fontSize: 12 }}>类型</Text>
          <div style={{ marginTop: 4 }}>
            <Space>
              <Button
                size="small"
                type={modalType === 'folder' ? 'primary' : 'default'}
                icon={<FolderOutlined />}
                onClick={() => setModalType('folder')}
                disabled={modalMode === 'edit'}
              >
                文件夹
              </Button>
              <Button
                size="small"
                type={modalType === 'document' ? 'primary' : 'default'}
                icon={<FileOutlined />}
                onClick={() => setModalType('document')}
                disabled={modalMode === 'edit'}
              >
                文档
              </Button>
            </Space>
          </div>
        </div>
        <div style={{ marginBottom: 12 }}>
          <Text type="secondary" style={{ fontSize: 12 }}>标题</Text>
          <Input
            value={modalTitle}
            onChange={(e) => setModalTitle(e.target.value)}
            placeholder={modalType === 'folder' ? '文件夹名称' : '文档标题'}
            maxLength={100}
            autoFocus
            style={{ marginTop: 4 }}
          />
        </div>
        {modalType === 'document' && (
          <>
            <div style={{ marginBottom: 12 }}>
              <Text type="secondary" style={{ fontSize: 12 }}>分类（可选）</Text>
              <Input
                value={modalCategory}
                onChange={(e) => setModalCategory(e.target.value)}
                placeholder="如：售后、物流"
                maxLength={50}
                style={{ marginTop: 4 }}
              />
            </div>
            <div>
              <Text type="secondary" style={{ fontSize: 12 }}>内容</Text>
              <div style={{ marginTop: 4 }}>
                <RichTextEditor
                  value={modalContent}
                  onChange={setModalContent}
                  placeholder="文档内容..."
                  minHeight={200}
                />
              </div>
            </div>
          </>
        )}
      </Modal>
    </div>
  );
}
