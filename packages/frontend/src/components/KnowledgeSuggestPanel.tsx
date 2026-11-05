import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Empty, Input, Modal, Space, Spin, Tag, Tooltip, Typography, message } from 'antd';
import {
  BookOutlined,
  CopyOutlined,
  ImportOutlined,
  PlusOutlined,
  RobotOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { knowledgeApi, type KnowledgeAskResult, type KnowledgeSuggestItem } from '../api';
// 与「培训学院 → AI 设置」共用同一个弹窗与同一份配置（Setting: training.llm）
import { LlmConfigModal } from '../pages/training/QuestionTools';

const { Text } = Typography;

interface KnowledgeSuggestPanelProps {
  /** 自动检索用的上下文（工单标题 + 问题描述等） */
  query: string;
  ticketId?: string;
  projectId?: string | null;
  /** 点「插入」时把纯文本回填到回复框 */
  onInsert: (text: string) => void;
}

/** 纯文本 → 简单 HTML（快速创建用，保留段落与换行） */
function textToHtml(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map(
      (block) =>
        `<p>${block
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/\n/g, '<br/>')}</p>`,
    )
    .join('');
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
  // 抽屉内查看原文（不再新开标签页，避免新会话把当前登录顶掉）
  const [preview, setPreview] = useState<{ id: string; title: string; content: string } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  // 抽屉内快速创建
  const [createOpen, setCreateOpen] = useState(false);
  const [createTitle, setCreateTitle] = useState('');
  const [createContent, setCreateContent] = useState('');
  const [createTags, setCreateTags] = useState('');
  const [creating, setCreating] = useState(false);
  const [llmOpen, setLlmOpen] = useState(false);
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

  const openDoc = async (id: string) => {
    setPreviewLoading(true);
    try {
      const detail = await knowledgeApi.get(id);
      setPreview({
        id: detail.id,
        title: detail.title,
        content: detail.content ?? '',
      });
      void knowledgeApi.usage({
        event: 'click',
        docId: id,
        query: activeQuery,
        scene: 'ticket',
        ticketId,
      });
    } catch (error: any) {
      message.error(error?.message ?? '原文加载失败');
    } finally {
      setPreviewLoading(false);
    }
  };

  /** 在小窗里直接新建知识：标题 + 正文（可选标签），创建完立刻出结果 */
  const quickCreate = async () => {
    const title = createTitle.trim();
    if (!title) {
      message.warning('先写个标题，方便下次召回');
      return;
    }
    if (!createContent.trim()) {
      message.warning('把结论或话术写在正文里，检索和 AI 都靠它');
      return;
    }
    const tags = createTags
      .split(/[,，、\s]+/)
      .map((tag) => tag.trim())
      .filter(Boolean)
      .slice(0, 8);
    const content = textToHtml(createContent);
    setCreating(true);
    try {
      const created = await knowledgeApi.create({ title, content, tags });
      message.success('已创建，之后工单里就能召回这篇了');
      setCreateOpen(false);
      setCreateTitle('');
      setCreateContent('');
      setCreateTags('');
      setAiResult(null);
      setAiError('');
      // 立刻把新文档放到列表首位，同时用标题再检索一次
      setItems((prev) => [
        {
          id: created.id,
          title: created.title,
          snippet: createContent.trim().slice(0, 160),
          category: null,
          tags,
          projectId: null,
          pinned: false,
          version: 1,
          updatedAt: new Date().toISOString(),
          score: 1,
        },
        ...prev.filter((item) => item.id !== created.id),
      ]);
      setActiveQuery(title);
      setKeyword(title);
    } catch (error: any) {
      message.error(error?.message ?? '创建失败');
    } finally {
      setCreating(false);
    }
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
          data-tour="knowledge-ai-reply"
          size="small"
          icon={<RobotOutlined />}
          loading={aiLoading}
          onClick={() => void generateReply()}
        >
          AI 建议回复
        </Button>
        <Button
          data-tour="knowledge-new-doc"
          size="small"
          icon={<PlusOutlined />}
          onClick={() => setCreateOpen((v) => !v)}
        >
          新建知识
        </Button>
        <span style={{ fontSize: 12, color: 'var(--servhub-muted-foreground)' }}>
          工单里随手补一篇，下次就能召回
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
              <div>
                <div>{aiError}</div>
                <div style={{ marginTop: 8 }}>
                  <Button size="small" onClick={() => setLlmOpen(true)}>
                    配置模型
                  </Button>
                  <span style={{ marginLeft: 8, fontSize: 12, color: 'var(--servhub-muted-foreground)' }}>
                    与「培训学院 → AI 设置」是同一份配置，改一次两边都生效
                  </span>
                </div>
              </div>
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

      {createOpen && (
        <div
          style={{
            border: '1px solid var(--servhub-border, #f0f0f0)',
            borderRadius: 8,
            padding: 12,
            marginBottom: 8,
            background: 'var(--servhub-muted, #fafafa)',
          }}
        >
          <div style={{ fontWeight: 500, marginBottom: 8 }}>在小窗里补一篇知识</div>
          <Space direction="vertical" size={8} style={{ width: '100%' }}>
            <Input
              placeholder="标题，例如：退款多久能到账"
              value={createTitle}
              maxLength={60}
              onChange={(event) => setCreateTitle(event.target.value)}
            />
            <Input.TextArea
              rows={6}
              placeholder="正文：先写结论，再写步骤或统一口径。检索和 AI 回答都靠这段内容。"
              value={createContent}
              maxLength={4000}
              showCount
              onChange={(event) => setCreateContent(event.target.value)}
            />
            <Input
              placeholder="标签（可选，用逗号分隔，如：退款, 时效）"
              value={createTags}
              maxLength={120}
              onChange={(event) => setCreateTags(event.target.value)}
            />
            <Space>
              <Button type="primary" size="small" loading={creating} onClick={() => void quickCreate()}>
                创建
              </Button>
              <Button size="small" onClick={() => setCreateOpen(false)}>
                取消
              </Button>
              <Text type="secondary" style={{ fontSize: 12 }}>
                创建后自动进入当前检索结果
              </Text>
            </Space>
          </Space>
        </div>
      )}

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
                直接在下面补一篇，坐席下次就能召回
              </span>
            }
          >
            <Button size="small" type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
              快速创建知识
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
                    onClick={() => void openDoc(item.id)}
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
                  <Tooltip title="在这里查看原文">
                    <Button
                      size="small"
                      type="text"
                      icon={<CopyOutlined />}
                      loading={previewLoading}
                      onClick={() => void openDoc(item.id)}
                    />
                  </Tooltip>
                  <Button
                    data-tour="knowledge-insert"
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

      <LlmConfigModal
        open={llmOpen}
        onCancel={() => setLlmOpen(false)}
        onSaved={() => {
          setLlmOpen(false);
          setAiError('');
          message.success('模型配置已保存，可以再点一次「AI 建议回复」');
        }}
      />

      <Modal
        open={Boolean(preview)}
        title={preview?.title}
        width={720}
        onCancel={() => setPreview(null)}
        footer={[
          <Button key="close" onClick={() => setPreview(null)}>
            关闭
          </Button>,
          <Button
            key="insert"
            type="primary"
            onClick={() => {
              if (!preview) return;
              const text = htmlToText(preview.content);
              if (!text.trim()) {
                message.warning('这篇文档还没有正文');
                return;
              }
              onInsert(text);
              setPreview(null);
              message.success('已插入到回复框');
            }}
          >
            插入回复
          </Button>,
        ]}
      >
        <div
          className="kb-rich-text"
          style={{ maxHeight: '60vh', overflow: 'auto' }}
          dangerouslySetInnerHTML={{ __html: preview?.content ?? '' }}
        />
      </Modal>
    </div>
  );
}
