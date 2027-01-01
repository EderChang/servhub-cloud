import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Empty, Input, Pagination, Select, Space, Spin, Tag, Typography } from 'antd';
import {
  CloudSyncOutlined,
  FileTextOutlined,
  FolderAddOutlined,
  PlusOutlined,
  SearchOutlined,
  StarFilled,
} from '@ant-design/icons';
import {
  knowledgeApi,
  type KnowledgeListItem,
  type KnowledgeProjectStat,
} from '../../api';
import { formatDateTime } from '../../utils';

/** 历史文档可能保存过 emoji 图标，界面统一过滤为系统文件图标，不展示 emoji */
const PICTO_ICON = /\p{Extended_Pictographic}|\uFE0F|\u200D/u;
const safeDocIcon = (icon?: string | null) => {
  const text = (icon ?? '').trim();
  return text && !PICTO_ICON.test(text) ? text : '';
};

const { Text } = Typography;

interface DocLibraryProps {
  projects: KnowledgeProjectStat[];
  projectFilter: string;
  onProjectFilterChange: (value: string) => void;
  onOpenDoc: (id: string) => void;
  onCreateDoc: () => void;
  /** 外部数据变化（如导入完成）时刷新 */
  revision: number;
}

const PAGE_SIZE = 12;

export default function DocLibrary({
  projects,
  projectFilter,
  onProjectFilterChange,
  onOpenDoc,
  onCreateDoc,
  revision,
}: DocLibraryProps) {
  const [keyword, setKeyword] = useState('');
  const [search, setSearch] = useState('');
  const [source, setSource] = useState('all');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [tagOptions, setTagOptions] = useState<Array<{ value: string; label: string }>>([]);
  const [orderBy, setOrderBy] = useState<'updatedAt' | 'createdAt' | 'title'>('updatedAt');
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<KnowledgeListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);

  // 标签云：用于筛选（以前标签只是展示，服务端没法按标签过滤）
  useEffect(() => {
    knowledgeApi
      .tags()
      .then((list) =>
        setTagOptions(list.map((item) => ({ value: item.tag, label: `${item.tag} (${item.count})` }))),
      )
      .catch(() => setTagOptions([]));
  }, [revision]);

  // 搜索防抖
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(keyword.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [keyword]);

  const projectMap = useMemo(
    () => new Map(projects.map((project) => [project.id, project])),
    [projects],
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await knowledgeApi.list({
        page,
        pageSize: PAGE_SIZE,
        search: search || undefined,
        projectId: projectFilter === 'all' ? undefined : projectFilter,
        source: source === 'all' ? undefined : source,
        tags: selectedTags.length > 0 ? selectedTags : undefined,
      });
      const sorted = [...result.items];
      if (orderBy === 'title') {
        sorted.sort((a, b) => a.title.localeCompare(b.title, 'zh-Hans-CN'));
      }
      setItems(sorted);
      setTotal(result.pagination?.total ?? result.items.length);
    } catch {
      setItems([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [orderBy, page, projectFilter, search, selectedTags, source]);

  useEffect(() => {
    void load();
  }, [load, revision]);

  return (
    <div className="kb-library">
      <div className="kb-library__bar">
        <Input
          allowClear
          prefix={<SearchOutlined style={{ color: 'var(--servhub-muted-foreground)' }} />}
          placeholder="搜索标题、正文、分类"
          style={{ width: 260 }}
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
        />
        <Select
          style={{ width: 170 }}
          value={projectFilter}
          onChange={(value) => {
            onProjectFilterChange(value);
            setPage(1);
          }}
          options={[
            { value: 'all', label: '全部项目' },
            { value: 'shared', label: '公共知识' },
            ...projects.map((project) => ({
              value: project.id,
              label: `${project.name}${project.count ? ` (${project.count})` : ''}`,
            })),
          ]}
        />
        <Select
          style={{ width: 130 }}
          value={source}
          onChange={(value) => {
            setSource(value);
            setPage(1);
          }}
          options={[
            { value: 'all', label: '全部来源' },
            { value: 'local', label: '平台内创建' },
            { value: 'feishu', label: '飞书同步' },
          ]}
        />
        <Select
          mode="multiple"
          allowClear
          style={{ width: 180 }}
          placeholder="按标签筛选"
          value={selectedTags}
          onChange={(value) => {
            setSelectedTags(value);
            setPage(1);
          }}
          options={tagOptions}
          maxTagCount="responsive"
        />
        <Select
          style={{ width: 140 }}
          value={orderBy}
          onChange={(value) => setOrderBy(value)}
          options={[
            { value: 'updatedAt', label: '最近更新' },
            { value: 'createdAt', label: '创建时间' },
            { value: 'title', label: '标题排序' },
          ]}
        />
        <div style={{ flex: 1 }} />
        <Space size={8}>
          <Text type="secondary" style={{ fontSize: 12 }}>共 {total} 篇</Text>
          <Button icon={<PlusOutlined />} type="primary" onClick={onCreateDoc}>
            新建文档
          </Button>
        </Space>
      </div>

      {loading ? (
        <div style={{ padding: 60, textAlign: 'center' }}>
          <Spin />
        </div>
      ) : items.length === 0 ? (
        <div style={{ padding: 60 }}>
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={search ? '没有匹配的文档' : '还没有文档，先新建一篇吧'}
          >
            <Button type="primary" icon={<FolderAddOutlined />} onClick={onCreateDoc}>
              新建文档
            </Button>
          </Empty>
        </div>
      ) : (
        <>
          <div className="kb-library__grid">
            {items.map((item) => {
              const project = item.projectId ? projectMap.get(item.projectId) : undefined;
              return (
                <div key={item.id} className="kb-card" onClick={() => onOpenDoc(item.id)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}>
                  <div className="kb-card__title">
                    <span style={{ width: 18, textAlign: 'center' }}>
                      {safeDocIcon(item.icon) || <FileTextOutlined style={{ color: 'var(--servhub-muted-foreground)' }} />}
                    </span>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.title}</span>
                    {item.isPinned && <StarFilled style={{ color: '#ffd000', fontSize: 12 }} />}
                  </div>
                  <div className="kb-card__excerpt">
                    {item.excerpt || <span style={{ opacity: 0.6 }}>暂无内容</span>}
                  </div>
                  <div className="kb-card__foot">
                    <span className="kb-project-badge">
                      <span
                        className="kb-project-dot"
                        style={{ background: project?.color ?? 'var(--servhub-muted-foreground)' }}
                      />
                      {project?.name ?? '公共知识'}
                    </span>
                    {item.source === 'feishu' && (
                      <Tag color="blue" bordered={false} icon={<CloudSyncOutlined />} style={{ margin: 0 }}>
                        飞书
                      </Tag>
                    )}
                    {item.category && <span>{item.category}</span>}
                    <span style={{ marginLeft: 'auto' }}>{formatDateTime(item.updatedAt)}</span>
                  </div>
                </div>
              );
            })}
          </div>
          {total > PAGE_SIZE && (
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 16 }}>
              <Pagination
                size="small"
                current={page}
                pageSize={PAGE_SIZE}
                total={total}
                showSizeChanger={false}
                onChange={setPage}
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}
