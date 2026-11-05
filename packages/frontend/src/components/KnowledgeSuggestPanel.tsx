import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Empty, Input, Space, Spin, Tag, Tooltip, Typography, message } from 'antd';
import {
  BookOutlined,
  CopyOutlined,
  ImportOutlined,
  RobotOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { knowledgeApi, type KnowledgeAskResult, type KnowledgeSuggestItem } from '../api';

const { Text } = Typography;

interface KnowledgeSuggestPanelProps {
  /** 自动检索用的上下文（工单标题 + 问题描述等） */
  query: string;
  ticketId?: string;
  projectId?: string | null;
  /** 点「插入」时把纯文本回填到回复框 */
  onInsert: (text: string) => void;
}

/** 正文 HTML → 纯文本，插入回复时用 */
function htmlToText(html: string): string {
  const div = document.createElement('div');
  div.innerHTML = html ?? '';
  div.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
  div.querySelectorAll('p,div,li,h1,h2,h3,h4').forEach((el) => el.append('\n'));
  const text = (div.textContent ?? '').replace(/\n{3,}/g, '\n\n').trim();
  return text;
}

/**
 * 工单侧「知识速查」：把知识库接进客服作业流。
 * 以前坐席要离开工单、进知识库、翻树找文档；这里按工单上下文自动召回，一键插入回复。
 */
export default function KnowledgeSuggestPanel({
  query,
  ticketId,
  projectId,
  onInsert,
}: KnowledgeSuggestPanelProps) {
  const [keyword, setKeyword] = useState('');
  const [items, setItems] = useState<KnowledgeSuggestItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [activeQuery, setActiveQuery] = useState('');
  const [insertingId, setInsertingId] = useState<string | null>(null);
  // AI 建议回复
  const [aiLoading, setAiLoading] = useState(false);
  const [aiResult, setAiResult] = useState<KnowledgeAskResult | null>(null);
  const [aiError, setAiError] = useState('');
  const requestSeq = useRef(0);

  // 上下文变化时同步到输入框（用户手动改过则不覆盖）
  useEffect(() => {
    setKeyword((prev) => (prev.trim() ? prev : query));
  }, [query]);

  const search = useCallback(
    async (raw: string) => {
      const text = raw.trim();
      if (text.length < 2) {
        setItems([]);
        setActiveQuery('');
        return;
      }
      const seq = ++requestSeq.current;
      setLoading(true);
      setAiResult(null);
      setAiError('');
      try {
        const result = await knowledgeApi.suggest({
          q: text,
          limit: 6,
          ticketId,
          projectId: projectId ?? undefined,
          scene: 'ticket',
        });
        if (seq !== requestSeq.current) return;
        setItems(result ?? []);
        setActiveQuery(text);
      } catch (error: any) {
        if (seq !== requestSeq.current) return;
        setItems([]);
        message.error(error?.message ?? '知识检索失败');
      } finally {
        if (seq === requestSeq.current) setLoading(false);
      }
    },
    [projectId, ticketId],
  );

  // 打开面板先用工单上下文跑一次，之后按输入防抖
  useEffect(() => {
    const text = keyword.trim();
    if (text.length < 2) return;
    const timer = window.setTimeout(() => void search(text), 400);
    return () => window.clearTimeout(timer);
  }, [keyword, search]);

  const openDoc = (id: string) => {
    const base = import.meta.env.BASE_URL || '/';
    window.open(`${base.replace(/\/$/, '')}/knowledge?doc=${id}`, '_blank', 'noopener');
    void knowledgeApi.usage({ event: 'click', docId: id, query: activeQuery, scene: 'ticket', ticketId });
  };

  const insertDoc = async (item: KnowledgeSuggestItem) => {
    setInsertingId(item.id);
    try {
      const detail = await knowledgeApi.get(item.id);
      const text = htmlToText(detail.content ?? '');
      if (!text.trim()) {
        message.warning('这篇文档还没有正文内容');
        return;
      }
      onInsert(text);
      void knowledgeApi.usage({
        event: 'insert',
        docId: item.id,
        query: activeQuery,
        scene: 'ticket',
        ticketId,
      });
      message.success('已插入到回复框');
    } catch (error: any) {
      message.error(error?.message ?? '插入失败');
    } finally {
      setInsertingId(null);
    }
  };

  const generateReply = async () => {
    const text = keyword.trim();
    if (text.length < 2) {
      message.warning('先输入问题或让工单内容带出来');
      return;
    }
    setAiLoading(true);
    setAiError('');
    setAiResult(null);
    try {
      const result = await knowledgeApi.ask({
        q: text,
        mode: 'reply',
        ticketId,
        projectId: projectId ?? undefined,
      });
      if (result.reason === 'no_knowledge') {
        setAiError('知识库里没有可用的资料，先补一篇再来生成');
        return;
      }
      setAiResult(result);
      void knowledgeApi.usage({ event: 'click', query: text, scene: 'ask', ticketId });
    } catch (error: any) {
      const text2 = String(error?.message ?? 'AI 生成失败');
      setAiError(
        text2.includes('尚未配置')
          ? '还没有配置大模型：到「培训学院 → AI 设置」填好接口地址与模型即可使用'
          : text2,
      );
    } finally {
      setAiLoading(false);
    }
  };

  const hint = useMemo(() => {
    if (loading) return '检索中…';
    if (items.length > 0) return `找到 ${items.length} 篇相关知识`;
    if (activeQuery) return '没有命中知识库，建议把这个问题补成 FAQ';
    return '输入关键词，或直接用工单内容检索';
  }, [activeQuery, items.length, loading]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <Input
        allowClear
        value={keyword}
        prefix={<SearchOutlined style={{ color: 'var(--servhub-muted-foreground)' }} />}
        placeholder="搜知识 / 话术 / SOP"
        onChange={(event) => setKeyword(event.target.value)}
        onPressEnter={() => void search(keyword)}
      />

      <div style={{ margin: '8px 0 4px', display: 'flex', alignItems: 'center', gap: 8 }}>
        <Button
          size="small"
          icon={<RobotOutlined />}
          loading={aiLoading}
          onClick={() => void generateReply()}
        >
          AI 建议回复
        </Button>
        <span style={{ fontSize: 12, color: 'var(--servhub-muted-foreground)' }}>
          依据召回的资料生成话术草稿，需人工确认后发出
        </span>
      </div>

      {(aiResult || aiError) && (
        <Alert
          type={aiError ? 'warning' : 'info'}
          showIcon
          style={{ margin: '8px 0 4px' }}
          message={aiError ? '无法生成' : 'AI 建议回复（草稿）'}
          description={
            aiError ? (
              aiError
            ) : (
              <div>
                <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.7 }}>{aiResult?.answer}</div>
                <div style={{ marginTop: 8, display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 12, color: 'var(--servhub-muted-foreground)' }}>
                    参考资料：
                  </span>
                  {(aiResult?.sources ?? []).map((source) => (
                    <Tag key={source.id} bordered={false}>
                      {source.title}
                    </Tag>
                  ))}
                  <Button
                    size="small"
                    type="primary"
                    onClick={() => {
                      if (aiResult?.answer) {
                        onInsert(aiResult.answer);
                        message.success('已插入到回复框');
                      }
                    }}
                  >
                    插入回复
                  </Button>
                </div>
              </div>
            )
          }
          closable
          onClose={() => {
            setAiResult(null);
            setAiError('');
          }}
        />
      )}

      <div style={{ margin: '6px 0', fontSize: 12, color: 'var(--servhub-muted-foreground)' }}>
        {hint}
      </div>

      <div style={{ flex: 1, overflow: 'auto' }}>
        {loading && items.length === 0 ? (
          <div style={{ padding: 40, textAlign: 'center' }}>
            <Spin />
          </div>
        ) : items.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={
              <span style={{ fontSize: 12 }}>
                没有匹配的知识
                <br />
                可到「知识库」新建一篇，下次就能在这里召回
              </span>
            }
          >
            <Button
              size="small"
              icon={<BookOutlined />}
              onClick={() => {
                const base = import.meta.env.BASE_URL || '/';
                window.open(`${base.replace(/\/$/, '')}/knowledge`, '_blank', 'noopener');
              }}
            >
              打开知识库
            </Button>
          </Empty>
        ) : (
          <Space direction="vertical" size={8} style={{ width: '100%' }}>
            {items.map((item) => (
              <div
                key={item.id}
                style={{
                  border: '1px solid var(--servhub-border, #f0f0f0)',
                  borderRadius: 8,
                  padding: '10px 12px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <a
                    onClick={() => openDoc(item.id)}
                    style={{
                      flex: 1,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      fontWeight: 500,
                    }}
                    title={item.title}
                  >
                    {item.pinned ? '📌 ' : ''}
                    {item.title}
                  </a>
                </div>
                <div
                  style={{
                    marginTop: 4,
                    fontSize: 12,
                    color: 'var(--servhub-muted-foreground)',
                    display: '-webkit-box',
                    WebkitLineClamp: 2,
                    WebkitBoxOrient: 'vertical',
                    overflow: 'hidden',
                  }}
                >
                  {item.snippet || '暂无摘要'}
                </div>
                <div style={{ marginTop: 6, display: 'flex', alignItems: 'center', gap: 6 }}>
                  {item.category && (
                    <Tag bordered={false} style={{ margin: 0 }}>
                      {item.category}
                    </Tag>
                  )}
                  {(item.tags ?? []).slice(0, 2).map((tag: string) => (
                    <Tag key={tag} bordered={false} color="blue" style={{ margin: 0 }}>
                      {tag}
                    </Tag>
                  ))}
                  <span style={{ flex: 1 }} />
                  <Tooltip title="在新标签页打开原文">
                    <Button size="small" type="text" icon={<CopyOutlined />} onClick={() => openDoc(item.id)} />
                  </Tooltip>
                  <Button
                    size="small"
                    type="primary"
                    ghost
                    icon={<ImportOutlined />}
                    loading={insertingId === item.id}
                    onClick={() => void insertDoc(item)}
                  >
                    插入回复
                  </Button>
                </div>
              </div>
            ))}
          </Space>
        )}
      </div>

      <Text type="secondary" style={{ fontSize: 12, marginTop: 8 }}>
        召回依据：标题、正文、分类、标签；越常用的知识越容易被命中。
      </Text>
    </div>
  );
}
