import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Empty, Input, Modal, Spin, Tag, Tooltip, Typography } from 'antd';
import type { InputRef } from 'antd';
import { BookOutlined, EnterOutlined, SearchOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { knowledgeApi, type KnowledgeListItem } from '../api';
import { useAuthStore } from '../stores/auth';
import { formatDateTime } from '../utils';

const { Text } = Typography;

export interface SearchFeature {
  key: string;
  /** 菜单上的名字 */
  label: string;
  /** 跳转地址（菜单 key 就是路由） */
  path: string;
  /** 一级分组名，用于展示层级 */
  group: string;
  /** 完整面包屑，例如「运营管理 / 质检」 */
  breadcrumb: string;
}

/** 从 antd MenuItem 的 label（可能是 <Link>text</Link>）里取出纯文本 */
function reactNodeText(node: unknown): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(reactNodeText).join('');
  if (typeof node === 'object' && 'props' in (node as Record<string, unknown>)) {
    return reactNodeText((node as { props?: { children?: unknown } }).props?.children);
  }
  return '';
}

/**
 * 把侧边菜单拍平成可搜索的功能清单。
 * 直接复用 MainLayout 构造好的 menuItems，因此导航设置里的改名/隐藏、
 * 以及按权限过滤的结果都会自动同步，不需要维护第二份菜单表。
 */
export function flattenMenuFeatures(items: unknown[], trail: string[] = []): SearchFeature[] {
  const out: SearchFeature[] = [];
  for (const raw of items ?? []) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as { key?: unknown; label?: unknown; children?: unknown[] };
    const key = String(item.key ?? '');
    const label = reactNodeText(item.label).trim();
    if (Array.isArray(item.children) && item.children.length > 0) {
      out.push(...flattenMenuFeatures(item.children, [...trail, label].filter(Boolean)));
      continue;
    }
    if (!key.startsWith('/')) continue;
    out.push({
      key,
      label: label || key,
      path: key,
      group: trail[0] ?? '',
      breadcrumb: [...trail, label].filter(Boolean).join(' / ') || label,
    });
  }
  return out;
}

interface GlobalSearchProps {
  features: SearchFeature[];
  compact?: boolean;
}

/**
 * 页眉全局搜索：一个入口同时搜「功能菜单」和「知识库」。
 *
 * - ⌘K / Ctrl+K 唤起；↑↓ 选择，Enter 打开，Esc 关闭
 * - 功能：复用侧边菜单（已按权限过滤），回车直接跳转
 * - 知识：调用 /knowledge 列表接口（标题+正文+分类+标签），回车进知识库并打开该篇
 */
export default function GlobalSearch({ features, compact }: GlobalSearchProps) {
  const navigate = useNavigate();
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const canReadKnowledge = hasPermission('KnowledgeBase', 'read');

  const [open, setOpen] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [docs, setDocs] = useState<KnowledgeListItem[]>([]);
  const [docLoading, setDocLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<InputRef>(null);

  const close = useCallback(() => {
    setOpen(false);
    setKeyword('');
    setDocs([]);
    setActiveIndex(0);
  }, []);

  const openSearch = useCallback(() => {
    setOpen(true);
    setActiveIndex(0);
  }, []);

  // ⌘K / Ctrl+K
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpen((prev) => (prev ? false : true));
        setKeyword('');
        setDocs([]);
        setActiveIndex(0);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  useEffect(() => {
    if (open) {
      const timer = window.setTimeout(() => inputRef.current?.focus(), 30);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [open]);

  // 知识库检索（防抖）
  useEffect(() => {
    if (!open) return undefined;
    const kw = keyword.trim();
    if (!kw || !canReadKnowledge) {
      setDocs([]);
      setDocLoading(false);
      return undefined;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setDocLoading(true);
      knowledgeApi
        .list({ search: kw, pageSize: 6, page: 1 })
        .then((result) => {
          if (!cancelled) setDocs(result.items ?? []);
        })
        .catch(() => {
          if (!cancelled) setDocs([]);
        })
        .finally(() => {
          if (!cancelled) setDocLoading(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [keyword, open, canReadKnowledge]);

  const featureHits = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    const matched = kw
      ? features.filter(
          (item) =>
            item.breadcrumb.toLowerCase().includes(kw) ||
            item.path.toLowerCase().includes(kw),
        )
      : features;
    return matched.slice(0, 8);
  }, [features, keyword]);

  const total = featureHits.length + docs.length;

  const go = useCallback(
    (index: number) => {
      if (index < featureHits.length) {
        const target = featureHits[index];
        close();
        navigate(target.path);
        return;
      }
      const doc = docs[index - featureHits.length];
      if (doc) {
        close();
        navigate(`/knowledge?doc=${doc.id}`);
      }
    },
    [close, docs, featureHits, navigate],
  );

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((prev) => (total === 0 ? 0 : (prev + 1) % total));
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((prev) => (total === 0 ? 0 : (prev - 1 + total) % total));
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      go(activeIndex);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  };

  const itemStyle = (selected: boolean): React.CSSProperties => ({
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '9px 12px',
    borderRadius: 8,
    cursor: 'pointer',
    background: selected ? 'rgba(22, 119, 255,0.08)' : undefined,
  });

  return (
    <>
      {compact ? (
        <Tooltip title="搜索功能与知识库（⌘K）">
          <Button type="text" icon={<SearchOutlined />} aria-label="搜索" onClick={openSearch} />
        </Tooltip>
      ) : (
        <Button
          type="text"
          aria-label="搜索功能与知识库"
          onClick={openSearch}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            color: 'var(--servhub-muted-foreground, #8c8c8c)',
            paddingInline: 8,
          }}
        >
          <SearchOutlined />
          <span style={{ fontSize: 13 }}>搜索</span>
          <Tag
            bordered={false}
            style={{ marginInlineStart: 2, fontSize: 11, lineHeight: '16px', color: 'inherit' }}
          >
            ⌘K
          </Tag>
        </Button>
      )}

      <Modal
        open={open}
        onCancel={close}
        footer={null}
        closable={false}
        width={640}
        destroyOnHidden
        styles={{ body: { padding: 0 } }}
        style={{ top: 90 }}
      >
        <div style={{ borderBottom: '1px solid var(--servhub-border, #f0f0f0)' }}>
          <Input
            ref={inputRef}
            variant="borderless"
            size="large"
            value={keyword}
            onChange={(event) => {
              setKeyword(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder="搜索功能、知识库文档…"
            prefix={<SearchOutlined style={{ color: 'var(--servhub-muted-foreground)' }} />}
            suffix={
              <Tag bordered={false} style={{ fontSize: 11, color: 'var(--servhub-muted-foreground)' }}>
                ESC
              </Tag>
            }
            style={{ padding: '12px 14px' }}
          />
        </div>

        <div style={{ maxHeight: 420, overflow: 'auto', padding: 8 }}>
          {total === 0 && !docLoading ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={
                <span style={{ fontSize: 12 }}>
                  {keyword.trim() ? '没有匹配的功能或知识' : '输入关键词，例如「工单」「退款」「发票」'}
                </span>
              }
              style={{ padding: '24px 0' }}
            />
          ) : null}

          {featureHits.length > 0 && (
            <>
              <div style={{ padding: '6px 12px', fontSize: 12, color: 'var(--servhub-muted-foreground)' }}>
                功能
              </div>
              {featureHits.map((item, index) => (
                <div
                  key={item.key}
                  style={itemStyle(activeIndex === index)}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => go(index)}
                >
                  <span
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: 6,
                      background: 'rgba(22, 119, 255,0.1)',
                      color: '#0085d0',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: 12,
                      flexShrink: 0,
                    }}
                  >
                    <SearchOutlined />
                  </span>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {item.label}
                    </div>
                    {item.group && item.group !== item.label && (
                      <div style={{ fontSize: 12, color: 'var(--servhub-muted-foreground)' }}>
                        {item.breadcrumb}
                      </div>
                    )}
                  </div>
                  {activeIndex === index && (
                    <EnterOutlined style={{ color: 'var(--servhub-muted-foreground)', fontSize: 12 }} />
                  )}
                </div>
              ))}
            </>
          )}

          {canReadKnowledge && (docLoading || docs.length > 0) && (
            <>
              <div
                style={{
                  padding: '6px 12px',
                  fontSize: 12,
                  color: 'var(--servhub-muted-foreground)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <BookOutlined /> 知识库
                {docLoading && <Spin size="small" />}
              </div>
              {docs.map((doc, offset) => {
                const index = featureHits.length + offset;
                return (
                  <div
                    key={doc.id}
                    style={itemStyle(activeIndex === index)}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => go(index)}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span
                          style={{
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            fontWeight: 500,
                          }}
                        >
                          {doc.title}
                        </span>
                        {doc.category && (
                          <Tag bordered={false} style={{ margin: 0, fontSize: 11 }}>
                            {doc.category}
                          </Tag>
                        )}
                      </div>
                      <div
                        style={{
                          fontSize: 12,
                          color: 'var(--servhub-muted-foreground)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {doc.excerpt || '暂无摘要'}
                      </div>
                    </div>
                    <span style={{ fontSize: 11, color: 'var(--servhub-muted-foreground)', flexShrink: 0 }}>
                      {formatDateTime(doc.updatedAt)}
                    </span>
                  </div>
                );
              })}
            </>
          )}
        </div>

        <div
          style={{
            borderTop: '1px solid var(--servhub-border, #f0f0f0)',
            padding: '8px 12px',
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            fontSize: 12,
            color: 'var(--servhub-muted-foreground)',
          }}
        >
          <span>↑↓ 选择</span>
          <span>Enter 打开</span>
          <span>Esc 关闭</span>
          {keyword.trim() && canReadKnowledge && (
            <Text
              style={{ marginLeft: 'auto', fontSize: 12, cursor: 'pointer', color: '#0085d0' }}
              onClick={() => {
                close();
                navigate('/knowledge');
              }}
            >
              在知识库中查看
            </Text>
          )}
        </div>
      </Modal>
    </>
  );
}
