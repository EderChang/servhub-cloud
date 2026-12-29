import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Input,
  Popconfirm,
  Rate,
  Select,
  Spin,
  Tag,
  message as antdMessage,
} from 'antd';
import {
  CloseOutlined,
  CustomerServiceOutlined,
  PictureOutlined,
  ReloadOutlined,
  SendOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import ChatThread from './ChatThread';
import {
  chatPublicApi,
  type ChatConfig,
  type ChatMessage,
  type ChatFormField,
  type PublicChatAgent,
  type PublicSessionState,
} from '../../api/livechat';
import './consult-window.css';

const STORAGE = {
  visitorKey: 'servhub.chat.visitorKey',
  session: 'servhub.chat.sessionId',
  token: 'servhub.chat.token',
  name: 'servhub.chat.name',
  phone: 'servhub.chat.phone',
};

const SUBJECTS = ['产品咨询', '价格方案', '技术支持', '售后与续费'];

function readStorage(key: string): string {
  try {
    return localStorage.getItem(key) || '';
  } catch {
    return '';
  }
}

function writeStorage(key: string, value: string) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    /* 隐私模式禁用 localStorage 时忽略，访客仍可正常咨询 */
  }
}

function ensureVisitorKey(): string {
  const saved = readStorage(STORAGE.visitorKey);
  if (/^[A-Za-z0-9_-]{8,64}$/.test(saved)) return saved;
  const random =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
  const key = `v_${random}`;
  writeStorage(STORAGE.visitorKey, key);
  return key;
}

function mergeMessages(prev: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  if (incoming.length === 0) return prev;
  const map = new Map(prev.map((item) => [item.id, item]));
  incoming.forEach((item) => map.set(item.id, item));
  return Array.from(map.values()).sort(
    (a, b) => dayjs(a.createdAt).valueOf() - dayjs(b.createdAt).valueOf(),
  );
}

function formatWaiting(seconds: number): string {
  if (seconds < 60) return `${Math.max(1, seconds)} 秒`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes} 分钟`;
}

/**
 * 客户咨询窗口（访客端，免登录）。
 * 独立访问 /consult 即为完整窗口；官网嵌入用 /consult?embed=1（iframe），
 * 两种形态共用同一套会话与消息，访客刷新不会丢失对话。
 */
export default function ConsultWindow() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const embed = params.get('embed') === '1' || params.get('embed') === 'true';
  const [narrow, setNarrow] = useState(() => window.innerWidth <= 560);

  const [config, setConfig] = useState<ChatConfig | null>(null);
  const [phase, setPhase] = useState<'loading' | 'prechat' | 'chat'>('loading');
  const [session, setSession] = useState<PublicSessionState | null>(null);
  const [agent, setAgent] = useState<PublicChatAgent | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [token, setToken] = useState('');
  const [starting, setStarting] = useState(false);
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [draft, setDraft] = useState('');
  const [logoFailed, setLogoFailed] = useState(false);
  const [rated, setRated] = useState(false);
  const [rateScore, setRateScore] = useState(5);
  const [rateComment, setRateComment] = useState('');
  const [rateTags, setRateTags] = useState<string[]>([]);
  const [rating, setRating] = useState(false);

  const [subject, setSubject] = useState('');
  // 表单字段由接待台「客户窗口设置」决定，key -> 填写值
  const [formValues, setFormValues] = useState<Record<string, string>>(() => ({
    name: readStorage(STORAGE.name),
    phone: readStorage(STORAGE.phone),
  }));

  const formFields = useMemo<ChatFormField[]>(() => config?.formFields ?? [], [config]);
  const setFieldValue = (key: string, value: string) =>
    setFormValues((prev) => ({ ...prev, [key]: value }));

  const cursorRef = useRef('');
  const sendingRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onResize = () => setNarrow(window.innerWidth <= 560);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const applySnapshot = useCallback(
    (snapshot: {
      visitorToken: string;
      session: PublicSessionState;
      agent: PublicChatAgent | null;
      messages: ChatMessage[];
    }) => {
      setToken(snapshot.visitorToken);
      setSession(snapshot.session);
      setAgent(snapshot.agent);
      setMessages(snapshot.messages);
      const last = snapshot.messages[snapshot.messages.length - 1];
      cursorRef.current = last?.createdAt ?? '';
      setPhase('chat');
    },
    [],
  );

  // 初始化：拉配置 + 续接已有会话
  useEffect(() => {
    let alive = true;
    const loadConfig = () =>
      chatPublicApi
        .config()
        .then((data) => {
          if (alive) setConfig(data);
        })
        .catch(() => undefined);
    void loadConfig();
    // 服务状态会随坐席上下线变化，窗口开着时每 30 秒刷新一次
    const configTimer = window.setInterval(() => void loadConfig(), 30000);

    const sessionId = readStorage(STORAGE.session);
    const savedToken = readStorage(STORAGE.token);
    if (!sessionId || !savedToken) {
      setPhase('prechat');
      return () => {
        alive = false;
        window.clearInterval(configTimer);
      };
    }
    chatPublicApi
      .snapshot(sessionId, savedToken)
      .then((snapshot) => {
        if (!alive) return;
        writeStorage(STORAGE.session, snapshot.session.id);
        writeStorage(STORAGE.token, snapshot.visitorToken);
        applySnapshot(snapshot);
        setRated(Boolean(snapshot.session.rating));
      })
      .catch(() => {
        if (!alive) return;
        writeStorage(STORAGE.session, '');
        writeStorage(STORAGE.token, '');
        setPhase('prechat');
      });
    return () => {
      alive = false;
      window.clearInterval(configTimer);
    };
  }, [applySnapshot]);

  // 轮询新消息：2.5s 一次，只在会话未结束时进行
  useEffect(() => {
    if (phase !== 'chat' || !session || session.status === 'closed') return undefined;
    let stopped = false;
    const sessionId = session.id;

    const tick = async () => {
      try {
        const result = await chatPublicApi.messages(sessionId, token, cursorRef.current || undefined);
        if (stopped) return;
        if (result.messages.length > 0) {
          const last = result.messages[result.messages.length - 1];
          cursorRef.current = last.createdAt;
          setMessages((prev) => mergeMessages(prev, result.messages));
        }
        setAgent(result.agent ?? null);
        setSession((prev) =>
          prev
            ? { ...prev, status: result.status, queuePosition: result.queuePosition }
            : prev,
        );
      } catch {
        /* 网络抖动时静默，下一轮继续 */
      }
    };

    const timer = window.setInterval(tick, 2500);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [phase, session?.id, session?.status, token]);

  const startSession = async () => {
    if (starting) return;
    const values: Record<string, string> = {};
    formFields.forEach((field) => {
      values[field.key] = (formValues[field.key] ?? '').trim();
    });
    const missing = formFields.find((field) => field.required && !values[field.key]);
    if (missing) {
      antdMessage.warning(`请填写${missing.label}`);
      return;
    }
    const phoneField = formFields.find((field) => field.type === 'phone' || field.key === 'phone');
    const phone = phoneField ? values[phoneField.key] ?? '' : '';
    if (phone && !/^\d{6,20}$/.test(phone)) {
      antdMessage.warning('手机号格式不正确，可留空改为在线沟通');
      return;
    }
    const emailField = formFields.find((field) => field.type === 'email' || field.key === 'email');
    const email = emailField ? values[emailField.key] ?? '' : '';
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      antdMessage.warning('邮箱格式不正确');
      return;
    }
    setStarting(true);
    try {
      const snapshot = await chatPublicApi.start({
        visitorKey: ensureVisitorKey(),
        name: values.name || values.customerName || undefined,
        phone: phone || undefined,
        company: values.company || undefined,
        email: email || undefined,
        subject: subject || undefined,
        sourceUrl: window.location.href,
        referrer: document.referrer || undefined,
        firstMessage: values.message || undefined,
        formData: values,
      });
      writeStorage(STORAGE.session, snapshot.session.id);
      writeStorage(STORAGE.token, snapshot.visitorToken);
      writeStorage(STORAGE.name, values.name || '');
      writeStorage(STORAGE.phone, phone);
      applySnapshot(snapshot);
      setFormValues((prev) => ({ ...prev, message: '' }));
    } catch (error) {
      antdMessage.error((error as Error)?.message || '发起咨询失败，请稍后重试');
    } finally {
      setStarting(false);
    }
  };

  const sendMessage = async (content: string, contentType = 'text', fileId?: string) => {
    if (!session || sendingRef.current) return;
    const text = content.trim();
    if (!text && !fileId) return;
    sendingRef.current = true;
    setSending(true);
    try {
      const result = await chatPublicApi.send(session.id, token, {
        content: text,
        contentType,
        fileId,
      });
      cursorRef.current = result.message.createdAt;
      setMessages((prev) => mergeMessages(prev, [result.message]));
      setDraft('');
    } catch (error) {
      antdMessage.error((error as Error)?.message || '发送失败，请重试');
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const pickImage = async (file?: File) => {
    if (!file || !session) return;
    if (!file.type.startsWith('image/')) {
      antdMessage.warning('请选择图片文件');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      antdMessage.warning('图片不能超过 10MB');
      return;
    }
    setUploading(true);
    try {
      const uploaded = await chatPublicApi.upload(session.id, token, file);
      await sendMessage(uploaded.name, 'image', uploaded.id);
    } catch (error) {
      antdMessage.error((error as Error)?.message || '图片发送失败');
    } finally {
      setUploading(false);
    }
  };

  const closeSession = async () => {
    if (!session) return;
    try {
      await chatPublicApi.close(session.id, token);
      setSession((prev) => (prev ? { ...prev, status: 'closed', closedByType: 'visitor' } : prev));
    } catch (error) {
      antdMessage.error((error as Error)?.message || '操作失败，请稍后重试');
    }
  };

  const submitRating = async () => {
    if (!session) return;
    setRating(true);
    try {
      await chatPublicApi.rate(session.id, token, {
        score: rateScore,
        comment: rateComment.trim() || undefined,
        tags: rateTags,
      });
      setRated(true);
      setSession((prev) =>
        prev ? { ...prev, rating: rateScore, ratingComment: rateComment.trim() || null } : prev,
      );
      antdMessage.success('感谢您的评价');
    } catch (error) {
      antdMessage.error((error as Error)?.message || '评价失败');
    } finally {
      setRating(false);
    }
  };

  const resetToPrechat = () => {
    writeStorage(STORAGE.session, '');
    writeStorage(STORAGE.token, '');
    setSession(null);
    setAgent(null);
    setMessages([]);
    setToken('');
    setRated(false);
    setRateScore(5);
    setRateComment('');
    setRateTags([]);
    cursorRef.current = '';
    setPhase('prechat');
  };

  const statusText = (() => {
    if (!config) return '正在连接客服中心…';
    if (session?.status === 'closed') return '会话已结束';
    if (session?.status === 'serving') return agent ? `${agent.displayName} 为您服务中` : '客服为您服务中';
    if (session?.status === 'waiting') {
      return session.queuePosition > 0
        ? `正在排队，前面还有 ${session.queuePosition} 位`
        : '正在为您接入客服';
    }
    if (config.online) return config.subtitle;
    // 服务时段内但暂无客服在线：提示留言，而不是误报“非人工服务时段”
    if (config.inWorkingHours) return '客服暂时离开，可先留言';
    return '非人工服务时段 · 留言模式';
  })();

  const online =
    session?.status === 'serving' || session?.status === 'waiting'
      ? true
      : Boolean(config?.online);
  const visitorUnrated =
    session?.status === 'closed' && !session.rating && !rated && Boolean(config?.ratingEnabled);
  const canChat = phase === 'chat' && session && session.status !== 'closed';
  const showQuickQuestions =
    canChat &&
    (config?.quickQuestions?.length ?? 0) > 0 &&
    !messages.some((item) => item.senderType === 'visitor');

  return (
    <div className={`cw-page${embed || narrow ? ' is-embed' : ''}`}>
      <div className="cw-window">
        <header className="cw-header">
          <div className="cw-brand">
            {config?.brandLogo && !logoFailed ? (
              <img
                className="cw-logo"
                src={config.brandLogo}
                alt={config.brandName}
                onError={() => setLogoFailed(true)}
              />
            ) : (
              <span className="cw-logo-fallback">
                <CustomerServiceOutlined />
              </span>
            )}
            <div className="cw-brand-text">
              <div className="cw-title">{config?.title || '在线咨询'}</div>
              <div className="cw-status">
                <span className={`cw-dot${online ? ' is-online' : ''}`} />
                <span>{statusText}</span>
              </div>
            </div>
          </div>
          {canChat ? (
            <Popconfirm
              title="结束本次咨询？"
              description="结束后本次对话不可继续，需要可重新发起。"
              okText="结束咨询"
              cancelText="继续沟通"
              onConfirm={closeSession}
            >
              <button type="button" className="cw-header-action" title="结束咨询">
                <CloseOutlined />
              </button>
            </Popconfirm>
          ) : null}
        </header>

        {phase === 'loading' ? (
          <div className="cw-loading">
            <Spin />
          </div>
        ) : phase === 'prechat' ? (
          <div className="cw-prechat">
            <div className="cw-welcome-card">
              <div className="cw-welcome-title">{config?.brandName || '客策 ServHub'}</div>
              <div className="cw-welcome-text">
                {config?.welcome || '您好，请问有什么可以帮您？'}
              </div>
              {config && !config.online ? (
                <div className="cw-welcome-offline">
                  {config.inWorkingHours
                    ? '当前暂无客服在线，您可以先留言描述问题，客服上线后会第一时间回复。'
                    : config.offlineMessage}
                </div>
              ) : null}
            </div>

            <div className="cw-field">
              <div className="cw-field-label">咨询主题</div>
              <div className="cw-subjects">
                {SUBJECTS.map((item) => (
                  <button
                    key={item}
                    type="button"
                    className={`cw-chip${subject === item ? ' is-active' : ''}`}
                    onClick={() => setSubject(subject === item ? '' : item)}
                  >
                    {item}
                  </button>
                ))}
              </div>
            </div>

            <div className="cw-form-grid">
              {formFields.map((field) => (
                <div
                  key={field.key}
                  className={`cw-field${field.type === 'textarea' ? ' is-wide' : ''}`}
                >
                  <div className="cw-field-label">
                    {field.label}
                    {field.required ? <span className="cw-field-req">*</span> : null}
                  </div>
                  {field.type === 'textarea' ? (
                    <Input.TextArea
                      value={formValues[field.key] ?? ''}
                      onChange={(event) => setFieldValue(field.key, event.target.value)}
                      placeholder={field.placeholder || ''}
                      autoSize={{ minRows: 3, maxRows: 5 }}
                      maxLength={500}
                      showCount
                    />
                  ) : field.type === 'select' ? (
                    <Select
                      value={formValues[field.key] || undefined}
                      onChange={(value) => setFieldValue(field.key, value)}
                      placeholder={field.placeholder || `请选择${field.label}`}
                      options={(field.options ?? []).map((option) => ({ value: option, label: option }))}
                      allowClear
                    />
                  ) : (
                    <Input
                      value={formValues[field.key] ?? ''}
                      onChange={(event) =>
                        setFieldValue(
                          field.key,
                          field.type === 'phone'
                            ? event.target.value.replace(/[^\d]/g, '')
                            : event.target.value,
                        )
                      }
                      placeholder={field.placeholder || ''}
                      type={field.type === 'email' ? 'email' : 'text'}
                      maxLength={80}
                    />
                  )}
                </div>
              ))}
            </div>

            <Button
              type="primary"
              size="large"
              block
              loading={starting}
              onClick={startSession}
              icon={<CustomerServiceOutlined />}
            >
              开始咨询
            </Button>
            <div className="cw-note">
              点击开始即表示同意我们通过本次对话与您联系，信息仅用于客户服务。
            </div>
          </div>
        ) : (
          <>
            <div className="cw-body">
              <ChatThread
                messages={messages}
                perspective="visitor"
                otherName={agent?.displayName}
                emptyText="还没有消息"
              />
              {session?.status === 'waiting' ? (
                <div className="cw-queue">
                  {session.queuePosition > 0
                    ? `前方 ${session.queuePosition} 位客户正在等待，已为您排队`
                    : '已进入排队，请稍候片刻，客服马上接入'}
                  <span className="cw-queue-time">
                    已等待 {formatWaiting(Math.max(0, dayjs().diff(dayjs(session.queuedAt), 'second')))}
                  </span>
                </div>
              ) : null}
            </div>

            {visitorUnrated ? (
              <div className="cw-rating">
                <div className="cw-rating-title">本次服务您还满意吗？</div>
                <div className="cw-rating-sub">
                  {agent ? `${agent.displayName} 已结束本次会话` : '本次会话已结束'}
                </div>
                <Rate value={rateScore} onChange={setRateScore} />
                <div className="cw-rating-tags">
                  {(config?.ratingTags ?? []).map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      className={`cw-chip${rateTags.includes(tag) ? ' is-active' : ''}`}
                      onClick={() =>
                        setRateTags((prev) =>
                          prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag],
                        )
                      }
                    >
                      {tag}
                    </button>
                  ))}
                </div>
                <Input.TextArea
                  value={rateComment}
                  onChange={(event) => setRateComment(event.target.value)}
                  placeholder="补充说明（选填）"
                  autoSize={{ minRows: 2, maxRows: 3 }}
                  maxLength={200}
                />
                <Button type="primary" block loading={rating} onClick={submitRating}>
                  提交评价
                </Button>
                <button type="button" className="cw-link" onClick={resetToPrechat}>
                  暂不评价
                </button>
              </div>
            ) : session?.status === 'closed' ? (
              <div className="cw-closed">
                <div className="cw-closed-title">
                  {session.rating || rated ? '感谢您的评价' : '本次咨询已结束'}
                </div>
                <div className="cw-closed-sub">如有其他问题，可以随时重新发起咨询。</div>
                <Button type="primary" icon={<ReloadOutlined />} onClick={resetToPrechat}>
                  再次咨询
                </Button>
              </div>
            ) : (
              <>
                {showQuickQuestions ? (
                  <div className="cw-quick">
                    {(config?.quickQuestions ?? []).map((question) => (
                      <button
                        key={question}
                        type="button"
                        className="cw-chip"
                        onClick={() => sendMessage(question)}
                      >
                        {question}
                      </button>
                    ))}
                  </div>
                ) : null}
                <div className="cw-composer">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = '';
                      void pickImage(file);
                    }}
                  />
                  <button
                    type="button"
                    className="cw-icon-btn"
                    title="发送图片"
                    disabled={uploading || sending}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {uploading ? <Spin size="small" /> : <PictureOutlined />}
                  </button>
                  <Input.TextArea
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    onPressEnter={(event) => {
                      if (event.shiftKey) return;
                      event.preventDefault();
                      void sendMessage(draft);
                    }}
                    placeholder={
                      session?.status === 'waiting'
                        ? '客服接入前也可以先留言，接入后会第一时间看到'
                        : '请输入您的问题，Enter 发送 / Shift+Enter 换行'
                    }
                    autoSize={{ minRows: 1, maxRows: 4 }}
                    maxLength={2000}
                    variant="borderless"
                  />
                  <Button
                    type="primary"
                    shape="circle"
                    icon={<SendOutlined />}
                    loading={sending}
                    disabled={!draft.trim() || sending}
                    onClick={() => sendMessage(draft)}
                  />
                </div>
              </>
            )}
          </>
        )}
        <footer className="cw-footer">
          <Tag bordered={false} color="blue">
            {config?.brandName || '客策 ServHub'}
          </Tag>
          <span>在线咨询 · 消息仅用于本次服务</span>
        </footer>
      </div>
      {!embed && !narrow ? (
        <div className="cw-page-tip">
          `/consult?embed=1` 可直接嵌入官网，尺寸建议 400×640
        </div>
      ) : null}
    </div>
  );
}
