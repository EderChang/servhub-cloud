// 学习社区：帖子列表 + 详情抽屉 + 发帖 + 点赞 + 评论
import { useCallback, useEffect, useState } from 'react';
import {
  Avatar,
  Button,
  Card,
  Drawer,
  Empty,
  Input,
  List,
  Modal,
  Radio,
  Select,
  Skeleton,
  Space,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  LikeFilled,
  LikeOutlined,
  MessageOutlined,
  PlusOutlined,
  SendOutlined,
  TrophyFilled,
} from '@ant-design/icons';
import {
  trainingApi,
  type TrainingPostDetail,
  type TrainingPostItem,
} from '../../api';
import { BADGE_NAME_MAP, celebrateBadges, formatDateTime } from './shared';


const TOPICS = ['全部', '学习心得', '经验分享', '答疑互助', '吐槽灌水'];

function topicColor(topic?: string) {
  switch (topic) {
    case '学习心得': return 'blue';
    case '经验分享': return 'green';
    case '答疑互助': return 'orange';
    case '吐槽灌水': return 'purple';
    default: return 'default';
  }
}

export default function Community() {
  const [posts, setPosts] = useState<TrainingPostItem[] | null>(null);
  const [topic, setTopic] = useState('全部');
  const [detail, setDetail] = useState<TrainingPostDetail | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [commentSending, setCommentSending] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ topic: '学习心得', title: '', body: '' });

  const load = useCallback(() => {
    trainingApi.listPosts(topic === '全部' ? undefined : topic)
      .then(setPosts)
      .catch(() => setPosts([]));
  }, [topic]);

  useEffect(() => { load(); }, [load]);

  const openDetail = async (id: string) => {
    setDetailOpen(true);
    setDetailLoading(true);
    try {
      const d = await trainingApi.postDetail(id);
      setDetail(d);
    } catch {
      message.error('加载详情失败');
    } finally {
      setDetailLoading(false);
    }
  };

  const handleLike = async (post: Pick<TrainingPostItem, 'id' | 'liked'>) => {
    try {
      const res = await trainingApi.likePost(post.id);
      setPosts((prev) => (prev ?? []).map((p) =>
        p.id === post.id ? { ...p, liked: res.liked, likeCount: res.likeCount } : p));
      if (detail?.id === post.id) {
        setDetail((d) => (d ? { ...d, liked: res.liked, likeCount: res.likeCount } : d));
      }
    } catch {
      message.error('操作失败');
    }
  };

  const handleComment = async () => {
    if (!detail || !commentText.trim()) return;
    setCommentSending(true);
    try {
      const c = await trainingApi.commentPost(detail.id, commentText.trim());
      setDetail((d) => (d ? { ...d, comments: [...d.comments, c] } : d));
      setCommentText('');
      message.success('评论成功');
    } catch {
      message.error('评论失败');
    } finally {
      setCommentSending(false);
    }
  };

  const handleCreate = async () => {
    if (!form.title.trim() || !form.body.trim()) {
      message.warning('请填写标题和正文');
      return;
    }
    setCreating(true);
    try {
      const res = await trainingApi.createPost({
        topic: form.topic,
        title: form.title.trim(),
        body: form.body.trim(),
      });
      message.success('发布成功');
      celebrateBadges(res.newBadges, BADGE_NAME_MAP);
      setCreateOpen(false);
      setForm({ topic: '学习心得', title: '', body: '' });
      load();
    } catch {
      message.error('发布失败');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div style={{ maxWidth: 860, margin: '0 auto' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
        <Radio.Group
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          optionType="button"
          buttonStyle="solid"
        >
          {TOPICS.map((t) => <Radio.Button key={t} value={t}>{t}</Radio.Button>)}
        </Radio.Group>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
          发帖
        </Button>
      </div>

      {!posts && <Skeleton active paragraph={{ rows: 8 }} />}
      {posts && posts.length === 0 && <Empty description="还没有帖子，来发第一帖吧" />}

      {posts && posts.length > 0 && (
        <Card styles={{ body: { padding: 0 } }}>
          <List
            dataSource={posts}
            renderItem={(p) => (
              <List.Item
                style={{ padding: '14px 20px', cursor: 'pointer' }}
                onClick={() => openDetail(p.id)}
              >
                <div style={{ width: '100%' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                    {p.pinned && <Tag color="red">置顶</Tag>}
                    <Tag color={topicColor(p.topic)}>{p.topic || '闲聊'}</Tag>
                    <Typography.Text strong style={{ fontSize: 15, flex: 1 }}>{p.title}</Typography.Text>
                  </div>
                  <Typography.Paragraph
                    type="secondary"
                    style={{ marginBottom: 8 }}
                    ellipsis={{ rows: 2 }}
                  >
                    {p.body}
                  </Typography.Paragraph>
                  <Space size={16} style={{ color: '#8c8c8c', fontSize: 12 }}>
                    <span><Avatar size={18} style={{ background: '#0085d0', fontSize: 11 }}>{p.authorName?.charAt(0)}</Avatar> {p.authorName}</span>
                    <span
                      onClick={(e) => { e.stopPropagation(); void handleLike(p); }}
                      style={{ cursor: 'pointer', color: p.liked ? '#ff4d4f' : undefined }} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
                    >
                      {p.liked ? <LikeFilled /> : <LikeOutlined />} {p.likeCount}
                    </span>
                    <span><MessageOutlined /> {p.commentCount}</span>
                    <span>{formatDateTime(p.createdAt)}</span>
                  </Space>
                </div>
              </List.Item>
            )}
          />
        </Card>
      )}

      {/* 详情抽屉 */}
      <Drawer
        title={detail?.title ?? '帖子详情'}
        width={560}
        open={detailOpen}
        onClose={() => { setDetailOpen(false); setDetail(null); }}
      >
        {detailLoading && <Skeleton active paragraph={{ rows: 6 }} />}
        {!detailLoading && detail && (
          <>
            <Space style={{ marginBottom: 12 }}>
              <Tag color={topicColor(detail.topic)}>{detail.topic || '闲聊'}</Tag>
              <Typography.Text type="secondary">
                {detail.authorName} · {formatDateTime(detail.createdAt)}
              </Typography.Text>
            </Space>
            <Typography.Paragraph style={{ fontSize: 15, lineHeight: 1.8, whiteSpace: 'pre-wrap' }}>
              {detail.body}
            </Typography.Paragraph>
            <Button
              type={detail.liked ? 'primary' : 'default'}
              danger={detail.liked}
              icon={detail.liked ? <LikeFilled /> : <LikeOutlined />}
              onClick={() => handleLike(detail)}
            >
              {detail.liked ? '已赞' : '点赞'}（{detail.likeCount}）
            </Button>

            <Typography.Title level={5} style={{ marginTop: 24 }}>
              评论（{detail.comments.length}）
            </Typography.Title>
            {detail.comments.length === 0 && (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无评论" />
            )}
            <List
              dataSource={detail.comments}
              renderItem={(c) => (
                <List.Item key={c.id} style={{ padding: '10px 0' }}>
                  <List.Item.Meta
                    avatar={<Avatar style={{ background: '#0085d0' }}>{c.authorName?.charAt(0)}</Avatar>}
                    title={(
                      <Space size={8}>
                        <b>{c.authorName}</b>
                        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                          {formatDateTime(c.createdAt)}
                        </Typography.Text>
                      </Space>
                    )}
                    description={<span style={{ color: '#333' }}>{c.body}</span>}
                  />
                </List.Item>
              )}
            />
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <Input
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                placeholder="友善评论，理性讨论"
                onPressEnter={handleComment}
                maxLength={300}
              />
              <Button
                type="primary"
                icon={<SendOutlined />}
                loading={commentSending}
                disabled={!commentText.trim()}
                onClick={handleComment}
              >
                发送
              </Button>
            </div>
          </>
        )}
      </Drawer>

      {/* 发帖弹窗 */}
      <Modal
        title="发布新帖"
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        onOk={handleCreate}
        confirmLoading={creating}
        okText="发布"
        cancelText="取消"
      >
        <Space direction="vertical" style={{ width: '100%' }} size={12}>
          <Select
            value={form.topic}
            onChange={(v) => setForm((f) => ({ ...f, topic: v }))}
            options={TOPICS.filter((t) => t !== '全部').map((t) => ({ value: t, label: t }))}
            style={{ width: 200 }}
          />
          <Input
            value={form.title}
            onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
            placeholder="标题（必填）"
            maxLength={60}
            showCount
          />
          <Input.TextArea
            value={form.body}
            onChange={(e) => setForm((f) => ({ ...f, body: e.target.value }))}
            placeholder="正文内容（必填）"
            autoSize={{ minRows: 6, maxRows: 12 }}
            maxLength={3000}
            showCount
          />
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            <TrophyFilled style={{ color: '#d08a0a' }} /> 首次发帖可获得「乐于分享」徽章
          </Typography.Text>
        </Space>
      </Modal>
    </div>
  );
}
