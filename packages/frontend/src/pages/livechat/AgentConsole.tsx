import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type UIEvent } from 'react';
import {
  Badge,
  Button,
  Empty,
  Input,
  InputNumber,
  Modal,
  Popover,
  Rate,
  Select,
  Space,
  Spin,
  Tag,
  Tooltip,
  message as antdMessage,
} from 'antd';
import {
  BarChartOutlined,
  BellOutlined,
  CheckOutlined,
  CloseOutlined,
  CommentOutlined,
  CustomerServiceOutlined,
  ExportOutlined,
  FileTextOutlined,
  IdcardOutlined,
  LinkOutlined,
  PictureOutlined,
  PlusOutlined,
  QuestionCircleOutlined,
  ReloadOutlined,
  SendOutlined,
  SettingOutlined,
  SoundOutlined,
  ThunderboltOutlined,
  UserOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { withBase } from '../../utils/basePath';
import ChatThread from './ChatThread';
import {
  alertNewIncoming,
  installAlertAudioPrimer,
  notifyPermissionState,
  primeAlertAudio,
  requestNotifyPermission,
  testAlert,
  type AlertPermission,
} from './alertNotifier';
import { HistoryChatDrawer, TicketPeekDrawer } from './ConsolePeekDrawers';
import {
  CloseSessionDialog,
  ChatSettingsDrawer,
  EmbedCodeModal,
  QuickReplyDrawer,
  TransferDialog,
} from './ConsolePanels';
import {
  livechatApi,
  type ChatAgentInfo,
  type ChatCustomerInfo,
  type ChatMessage,
  type ChatOverview,
  type ChatQuickReply,
  type ChatSessionDetail,
  type ChatSessionSummary,
  type ChatSettings,
  type ChatTicketInfo,
} from '../../api/livechat';
import { hrmsApi } from '../../api';
import { useNavigate } from 'react-router-dom';
import './agent-console.css';

type TabKey = 'waiting' | 'serving' | 'closed';

/** 会话列表分页大小：滚到底部自动加载下一页 */
const LIST_PAGE_SIZE = 25;

/**
 * 增量合并列表：轮询只刷新第一页，已加载的后续页保留；
 * 新出现的会话按分组排序插入（待接入按排队时间升序，其余按最后消息倒序）。
 */
function mergeSessionRows(
  prev: ChatSessionSummary[],
  incoming: ChatSessionSummary[],
  waitingAsc: boolean,
): ChatSessionSummary[] {
  const incomingMap = new Map(incoming.map((item) => [item.id, item]));
  const merged = prev.map((item) => incomingMap.get(item.id) ?? item);
  const loaded = new Set(merged.map((item) => item.id));
  const additions = incoming.filter((item) => !loaded.has(item.id));
  return [...additions, ...merged].sort((a, b) =>
    waitingAsc ? a.queuedAt.localeCompare(b.queuedAt) : b.lastMessageAt.localeCompare(a.lastMessageAt),
  );
}

const TAB_LABELS: Array<{ key: TabKey; label: string }> = [
  { key: 'waiting', label: '待接入' },
  { key: 'serving', label: '接待中' },
  { key: 'closed', label: '已结束' },
];

function formatDuration(seconds: number): string {
  const value = Math.max(0, Math.floor(seconds || 0));
  if (value < 60) return `${value} 秒`;
  const minutes = Math.floor(value / 60);
  if (minutes < 60) return `${minutes} 分 ${value % 60} 秒`;
  const hours = Math.floor(minutes / 60);
  return `${hours} 小时 ${minutes % 60} 分`;
}

function elapsedSeconds(from?: string | null): number {
  if (!from) return 0;
  return Math.max(0, dayjs().diff(dayjs(from), 'second'));
}

function hostOf(url?: string): string {
  if (!url) return '';
  try {
    return new URL(url).host;
  } catch {
    return url.slice(0, 40);
  }
}

function visitorLabel(item: ChatSessionSummary | ChatSessionDetail | null): string {
  if (!item?.visitor) return '匿名访客';
  return (
    item.visitor.name ||
    item.visitor.company ||
    `访客 ${item.visitor.visitorKey?.slice(-4) ?? ''}`
  );
}

function mergeMessages(prev: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const map = new Map(prev.map((item) => [item.id, item]));
  incoming.forEach((item) => map.set(item.id, item));
  return Array.from(map.values()).sort(
    (a, b) => dayjs(a.createdAt).valueOf() - dayjs(b.createdAt).valueOf(),
  );
}

/**
 * 客服接待窗口（坐席端）。
 * 左：会话队列（待接入 / 接待中 / 已结束）+ 在线状态；中：对话区；右：客户资料与会话小结。
 * 消息通过 3 秒轮询同步，新排队会话会响提示音。
 */
export default function AgentConsole() {
  const navigate = useNavigate();
  const [tab, setTab] = useState<TabKey>('waiting');
  const [searchInput, setSearchInput] = useState('');
  const [searchKeyword, setSearchKeyword] = useState('');

  const [sessions, setSessions] = useState<ChatSessionSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ChatSessionDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [overview, setOverview] = useState<ChatOverview | null>(null);
  const [quickReplies, setQuickReplies] = useState<ChatQuickReply[]>([]);
  const [agents, setAgents] = useState<ChatAgentInfo[]>([]);
  const [settings, setSettings] = useState<ChatSettings | null>(null);
  const [origin, setOrigin] = useState(() => window.location.origin);

  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const [maxSessions, setMaxSessions] = useState(5);
  const [onDuty, setOnDuty] = useState(false);
  const [soundOn, setSoundOn] = useState(true);
  const [notifyPermission, setNotifyPermission] = useState<AlertPermission>('default');
  const [notifyHintClosed, setNotifyHintClosed] = useState(() => {
    try {
      return window.localStorage.getItem('servhub:livechat:notify-hint-closed') === '1';
    } catch {
      return false;
    }
  });

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [embedOpen, setEmbedOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);

  // 右侧卡片点开后弹出的详情：工单详情卡片 / 历史咨询聊天记录
  const [ticketPeekId, setTicketPeekId] = useState<string | null>(null);
  const [historyPeekId, setHistoryPeekId] = useState<string | null>(null);

  const [summaryDraft, setSummaryDraft] = useState('');
  const [tagsDraft, setTagsDraft] = useState<string[]>([]);

  // 右侧工单面板：发起工单 + 按工单号 / 客户名称引用
  const [ticketOpen, setTicketOpen] = useState(false);
  const [ticketSaving, setTicketSaving] = useState(false);
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketPriority, setTicketPriority] = useState('medium');
  const [ticketType, setTicketType] = useState('question');
  const [ticketDesc, setTicketDesc] = useState('');
  const [ticketKeyword, setTicketKeyword] = useState('');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupResult, setLookupResult] = useState<{
    customers: ChatCustomerInfo[];
    tickets: ChatTicketInfo[];
  } | null>(null);

  const fileRef = useRef<HTMLInputElement | null>(null);
  const knownWaitingRef = useRef<Set<string>>(new Set());
  const selfAcceptedRef = useRef<Set<string>>(new Set());
  const alertsReadyRef = useRef(false);
  const sendingRef = useRef(false);
  const activeIdRef = useRef<string | null>(null);

  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  useEffect(() => {
    setNotifyPermission(notifyPermissionState());
    return installAlertAudioPrimer();
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadDuty = async () => {
      try {
        const current = await hrmsApi.getAttendanceCurrent();
        if (cancelled) return;
        const duty = Boolean(current?.session) && current?.session?.status === 'online';
        setOnDuty(duty);
        void livechatApi.heartbeat({ online: duty }).catch(() => undefined);
      } catch {
        // 读取失败保留上一次状态，避免网络抖动误显示下线
      }
    };
    void loadDuty();
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadDuty();
    }, 30_000);
    const onChanged = () => void loadDuty();
    const onMessage = (event: MessageEvent) => {
      if ((event.data as { type?: string })?.type === 'servhub:attendance-changed') {
        void loadDuty();
      }
    };
    window.addEventListener('hrms-attendance-changed', onChanged);
    window.addEventListener('message', onMessage);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('hrms-attendance-changed', onChanged);
      window.removeEventListener('message', onMessage);
    };
  }, []);

  const loadOverview = useCallback(async () => {
    try {
      const data = await livechatApi.overview();
      setOverview(data);
      setMaxSessions((prev) => (data.myMaxSessions && data.myMaxSessions !== prev ? data.myMaxSessions : prev));
    } catch {
      /* 指标失败不打扰坐席 */
    }
  }, []);

  const loadList = useCallback(
    async (options?: { silent?: boolean; replace?: boolean; page?: number }) => {
      const targetPage = options?.page ?? 1;
      try {
        const data = await livechatApi.listSessions({
          status: tab,
          search: searchKeyword || undefined,
          page: targetPage,
          pageSize: LIST_PAGE_SIZE,
        });
        setTotal(data.total);
        setHasMore(targetPage * LIST_PAGE_SIZE < data.total);
        setPage(targetPage);
        const waitingAsc = tab === 'waiting';
        setSessions((prev) =>
          targetPage === 1 && options?.replace
            ? data.items
            : mergeSessionRows(prev, data.items, waitingAsc),
        );
        if (targetPage === 1 && options?.replace) {
          setActiveId((prev) => (prev && data.items.some((item) => item.id === prev) ? prev : null));
        }
      } catch {
        if (!options?.silent) antdMessage.error('会话列表加载失败');
      }
    },
    [tab, searchKeyword],
  );

  /** 滚到列表底部时续加载下一页（无限滚动） */
  const handleListScroll = (event: UIEvent<HTMLDivElement>) => {
    const el = event.currentTarget;
    if (!hasMore || loadingMore) return;
    if (el.scrollTop + el.clientHeight < el.scrollHeight - 40) return;
    setLoadingMore(true);
    void loadList({ page: page + 1, silent: true }).finally(() => setLoadingMore(false));
  };

  const loadDetail = useCallback(async (id: string) => {
    try {
      const data = await livechatApi.sessionDetail(id);
      setDetail(data);
    } catch {
      /* 被其他客服结束/转走时忽略，下一轮列表会更新 */
    }
  }, []);

  const loadQuickReplies = useCallback(async () => {
    try {
      const data = await livechatApi.quickReplies();
      setQuickReplies(data.items);
    } catch {
      /* 忽略 */
    }
  }, []);

  const loadAgents = useCallback(async () => {
    try {
      const data = await livechatApi.agents();
      setAgents(data.items);
    } catch {
      /* 忽略 */
    }
  }, []);

  const loadSettings = useCallback(async () => {
    try {
      const data = await livechatApi.getSettings();
      setSettings(data);
    } catch {
      /* 忽略 */
    }
  }, []);

  useEffect(() => {
    void loadOverview();
    void loadQuickReplies();
    void loadAgents();
    void loadSettings();
    void livechatApi
      .workbenchLink()
      .then((data) => {
        if (data?.origin) setOrigin(data.origin);
      })
      .catch(() => undefined);
  }, [loadOverview, loadQuickReplies, loadAgents, loadSettings]);

  // 切换分组 / 搜索：重置分页重新拉列表；当前会话若不在新列表里则取消选中
  useEffect(() => {
    void loadList({ replace: true });
  }, [loadList]);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearchKeyword(searchInput.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // 轮询：会话与指标 4 秒，当前会话 2.5 秒
  useEffect(() => {
    const fast = window.setInterval(() => {
      if (document.hidden) return;
      const id = activeIdRef.current;
      if (id) void loadDetail(id);
    }, 2500);
    let slowTicks = 0;
    const slow = window.setInterval(() => {
      // 前台 4 秒一轮；切到后台放慢到 8 秒继续轮询，保证新咨询仍能触发提示音与系统通知
      slowTicks += 1;
      if (document.hidden && slowTicks % 2 !== 0) return;
      void loadOverview();
      void loadList({ silent: true });
    }, 4000);
    const periodic = window.setInterval(() => {
      void loadAgents();
    }, 30000);
    return () => {
      window.clearInterval(fast);
      window.clearInterval(slow);
      window.clearInterval(periodic);
    };
  }, [loadDetail, loadOverview, loadList, loadAgents]);

  // 新咨询提醒：待接入队列或直接分配给我的会话出现新 id 时响铃并弹系统通知
  useEffect(() => {
    if (!overview) return;
    const known = knownWaitingRef.current;
    const queueIds = overview.queueIds ?? [];
    const mineIds = overview.myServingIds ?? [];
    const freshQueue = queueIds.filter((id) => !known.has(id));
    const freshMine = mineIds.filter((id) => !known.has(id) && !selfAcceptedRef.current.has(id));
    queueIds.forEach((id) => known.add(id));
    mineIds.forEach((id) => known.add(id));

    if (!alertsReadyRef.current) {
      alertsReadyRef.current = true;
      selfAcceptedRef.current.clear();
      return;
    }
    if (!soundOn) return;

    if (freshQueue.length > 0) {
      alertNewIncoming({ sessionId: freshQueue[0] });
      return;
    }
    if (freshMine.length > 0) {
      alertNewIncoming({ sessionId: freshMine[0], assigned: true });
    }
  }, [overview, soundOn]);

  // 切换会话时初始化小结草稿；列表为空时自动选中第一条
  useEffect(() => {
    if (!activeId && sessions.length > 0) {
      void selectSession(sessions[0].id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessions, activeId]);

  useEffect(() => {
    setSummaryDraft(detail?.summary ?? '');
    setTagsDraft(detail?.tags ?? []);
    // 只在切换会话时同步草稿，轮询刷新不覆盖正在编辑的内容
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail?.id]);

  const selectSession = useCallback(
    async (id: string) => {
      setActiveId(id);
      setDetailLoading(true);
      try {
        const data = await livechatApi.sessionDetail(id);
        setDetail(data);
      } catch (error) {
        antdMessage.error((error as Error)?.message || '会话加载失败');
        setDetail(null);
      } finally {
        setDetailLoading(false);
      }
      void loadList({ silent: true });
    },
    [loadList],
  );

  const acceptSession = async () => {
    if (!activeId) return;
    setAccepting(true);
    try {
      selfAcceptedRef.current.add(activeId);
      const data = await livechatApi.accept(activeId);
      setDetail(data);
      setTab('serving');
      antdMessage.success('已接入会话，可直接回复访客');
      void loadOverview();
      void loadList({ silent: true });
    } catch (error) {
      antdMessage.error((error as Error)?.message || '接入失败');
      void loadList({ silent: true });
    } finally {
      setAccepting(false);
    }
  };

  const sendMessage = async (content: string, contentType = 'text', fileId?: string) => {
    if (!detail || detail.status !== 'serving' || sendingRef.current) return;
    const text = content.trim();
    if (!text && !fileId) return;
    sendingRef.current = true;
    setSending(true);
    try {
      const result = await livechatApi.send(detail.id, { content: text, contentType, fileId });
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              messages: mergeMessages(prev.messages, [result.message]),
              lastMessagePreview: contentType === 'image' ? '[图片]' : text.slice(0, 60),
            }
          : prev,
      );
      setDraft('');
      void loadList({ silent: true });
    } catch (error) {
      antdMessage.error((error as Error)?.message || '发送失败');
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const pickFile = async (file?: File) => {
    if (!file || !detail) return;
    setUploading(true);
    try {
      const uploaded = await livechatApi.upload(file);
      await sendMessage(
        uploaded.name,
        uploaded.kind === 'image' ? 'image' : 'file',
        uploaded.id,
      );
    } catch (error) {
      antdMessage.error((error as Error)?.message || '附件发送失败');
    } finally {
      setUploading(false);
    }
  };

  const submitTransfer = async (agentId: string, note: string) => {
    if (!detail) return;
    try {
      await livechatApi.transfer(detail.id, { agentId, note: note || undefined });
      antdMessage.success('已转接，会话已交给对方');
      setTab('serving');
      setActiveId(null);
      setDetail(null);
      void loadList({ silent: true });
      void loadOverview();
    } catch (error) {
      antdMessage.error((error as Error)?.message || '转接失败');
      throw error;
    }
  };

  const submitClose = async (payload: { summary: string; tags: string[]; reason: string }) => {
    if (!detail) return;
    try {
      await livechatApi.close(detail.id, {
        reason: payload.reason,
        summary: payload.summary,
        tags: payload.tags,
      });
      antdMessage.success('会话已结束');
      setDetail((prev) => (prev ? { ...prev, status: 'closed' } : prev));
      void loadList({ silent: true });
      void loadOverview();
    } catch (error) {
      antdMessage.error((error as Error)?.message || '结束会话失败');
      throw error;
    }
  };

  const saveSummary = async () => {
    if (!detail) return;
    try {
      await livechatApi.updateSession(detail.id, { summary: summaryDraft, tags: tagsDraft });
      setDetail((prev) => (prev ? { ...prev, summary: summaryDraft, tags: tagsDraft } : prev));
      antdMessage.success('会话小结已保存');
    } catch (error) {
      antdMessage.error((error as Error)?.message || '保存失败');
    }
  };

  const changeMaxSessions = async (value: number) => {
    const next = Math.min(50, Math.max(1, Number(value) || 1));
    setMaxSessions(next);
    try {
      await livechatApi.heartbeat({ online: onDuty, maxSessions: next });
    } catch {
      /* 忽略 */
    }
  };

  const insertQuickReply = async (item: ChatQuickReply) => {
    setDraft((prev) => (prev ? `${prev}\n${item.content}` : item.content));
    void livechatApi.markQuickReplyUsed(item.id).catch(() => undefined);
  };

  const groupedQuickReplies = useMemo(() => {
    const map = new Map<string, ChatQuickReply[]>();
    quickReplies
      .filter((item) => item.enabled)
      .forEach((item) => {
        const list = map.get(item.category) ?? [];
        list.push(item);
        map.set(item.category, list);
      });
    return Array.from(map.entries());
  }, [quickReplies]);

  // ── 工单面板动作 ──
  const openCreateTicket = () => {
    if (!detail) return;
    setTicketSubject(`在线咨询：${visitorLabel(detail)}`);
    setTicketPriority('medium');
    setTicketType('question');
    setTicketDesc('');
    setTicketOpen(true);
  };

  const submitCreateTicket = async () => {
    if (!detail) return;
    if (!ticketSubject.trim()) {
      antdMessage.warning('请填写工单主题');
      return;
    }
    setTicketSaving(true);
    try {
      const data = await livechatApi.createTicket(detail.id, {
        subject: ticketSubject.trim(),
        priority: ticketPriority,
        type: ticketType,
        description: ticketDesc.trim() || undefined,
      });
      setDetail(data);
      setTicketOpen(false);
      setLookupResult(null);
      antdMessage.success(`工单 ${data.ticketNumber || ''} 已创建并关联客户`);
      void loadOverview();
      void loadList({ silent: true });
    } catch (error) {
      antdMessage.error((error as Error)?.message || '工单创建失败');
    } finally {
      setTicketSaving(false);
    }
  };

  const searchTicketRefs = async () => {
    if (!detail) return;
    const keyword = ticketKeyword.trim();
    if (!keyword) {
      antdMessage.warning('填写工单号或客户名称后再查询');
      return;
    }
    setLookupLoading(true);
    try {
      setLookupResult(await livechatApi.lookup(keyword));
    } catch (error) {
      antdMessage.error((error as Error)?.message || '查询失败');
    } finally {
      setLookupLoading(false);
    }
  };

  const linkExistingTicket = async (ticket?: ChatTicketInfo) => {
    if (!detail) return;
    const keyword = ticket ? undefined : ticketKeyword.trim();
    if (!ticket && !keyword) {
      antdMessage.warning('填写工单号或客户名称后再引用');
      return;
    }
    try {
      const data = await livechatApi.linkTicket(detail.id, ticket ? { ticketId: ticket.id } : { keyword });
      setDetail(data);
      setLookupResult(null);
      setTicketKeyword('');
      antdMessage.success(`已关联工单 ${data.ticketNumber || ''}`);
      void loadList({ silent: true });
    } catch (error) {
      antdMessage.error((error as Error)?.message || '引用工单失败');
    }
  };

  /** 访客按自定义表单填写的字段，按配置标题展示（基础字段已在客户资料里） */
  const extraFormRows = useMemo(() => {
    const values = detail?.formData ?? {};
    const baseKeys = new Set(['name', 'phone', 'company', 'email', 'message']);
    return Object.entries(values)
      .filter(([key, value]) => value && !baseKeys.has(key))
      .map(([key, value]) => {
        const field = settings?.formFields?.find((item) => item.key === key);
        return [field?.label || key, value] as [string, string];
      });
  }, [detail?.formData, settings?.formFields]);

  const canReply = Boolean(detail && detail.status === 'serving');
  const visitor = detail?.visitor;

  const kpiCards = [
    { key: 'waiting', label: '待接入', value: overview?.waiting ?? 0, hint: '公共排队池' },
    {
      key: 'serving',
      label: '我的接待',
      value: overview?.servingMine ?? 0,
      hint: `上限 ${maxSessions} 个`,
    },
    { key: 'today', label: '今日已结束', value: overview?.closedToday ?? 0, hint: '含访客主动结束' },
    {
      key: 'response',
      label: '平均首响',
      value: overview ? formatDuration(overview.avgResponseSec) : '—',
      hint: '近 7 天',
    },
    {
      key: 'rating',
      label: '满意度',
      value: overview?.satisfaction ? `${overview.satisfaction} ★` : '暂无',
      hint: overview?.ratingCount ? `${overview.ratingCount} 条评价` : '还没有评价',
    },
    { key: 'agents', label: '在线客服', value: overview?.onlineAgents ?? 0, hint: '5 分钟内活跃' },
  ];

  return (
    <div className="lc-console">
      {notifyPermission !== 'granted' && notifyPermission !== 'unsupported' && !notifyHintClosed ? (
        <div className="lc-notify-banner">
          <BellOutlined />
          <span>
            {notifyPermission === 'denied'
              ? '浏览器已阻止本页通知，请在地址栏站点设置中允许'
              : '新咨询提醒还没开启'}
          </span>
          {notifyPermission === 'default' ? (
            <Button
              size="small"
              type="link"
              onClick={async () => {
                primeAlertAudio();
                const result = await requestNotifyPermission();
                setNotifyPermission(result);
                if (result === 'granted') {
                  testAlert();
                } else if (result === 'denied') {
                  antdMessage.warning('浏览器拒绝了通知权限，请在地址栏站点设置里允许通知');
                }
              }}
            >
              开启通知
            </Button>
          ) : null}
          <Button
            size="small"
            type="text"
            icon={<CloseOutlined />}
            aria-label="不再提示"
            onClick={() => {
              setNotifyHintClosed(true);
              try {
                window.localStorage.setItem('servhub:livechat:notify-hint-closed', '1');
              } catch {
                /* 忽略 */
              }
            }}
          />
        </div>
      ) : null}
      <div className="lc-kpis">
        {kpiCards.map((card) => (
          <div key={card.key} className={`lc-kpi${card.key === 'waiting' && Number(card.value) > 0 ? ' is-warn' : ''}`}>
            <div className="lc-kpi-label">{card.label}</div>
            <div className="lc-kpi-value">{card.value}</div>
            <div className="lc-kpi-hint">{card.hint}</div>
          </div>
        ))}
        <div className="lc-kpi is-actions">
          <div className="lc-kpi-label">接待设置</div>
          <div className="lc-kpi-actions">
            <Tooltip title="新咨询提示音">
              <Button
                type="text"
                size="small"
                icon={<SoundOutlined style={{ color: soundOn ? '#1677ff' : '#b6bdc6' }} />}
                onClick={() => setSoundOn((prev) => !prev)}
              />
            </Tooltip>
            <Tooltip
              title={
                notifyPermission === 'granted'
                  ? '桌面通知已开启：新咨询会弹出系统通知'
                  : notifyPermission === 'unsupported'
                    ? '当前浏览器不支持桌面通知（需 https 或 localhost）'
                    : '开启桌面通知：新咨询会弹出系统通知（macOS / Windows 均支持）'
              }
            >
              <Button
                type="text"
                size="small"
                icon={
                  <BellOutlined
                    style={{
                      color:
                        notifyPermission === 'granted'
                          ? '#1677ff'
                          : notifyPermission === 'denied'
                            ? '#d4380d'
                            : '#b6bdc6',
                    }}
                  />
                }
                onClick={async () => {
                  primeAlertAudio();
                  const result = await requestNotifyPermission();
                  setNotifyPermission(result);
                  if (result === 'granted') {
                    testAlert();
                  } else if (result === 'denied') {
                    antdMessage.warning('浏览器拒绝了通知权限，请在地址栏站点设置里允许通知');
                  } else if (result === 'unsupported') {
                    antdMessage.warning('当前浏览器不支持桌面通知');
                  }
                }}
              />
            </Tooltip>
            <Tooltip title="快捷回复管理">
              <Button
                type="text"
                size="small"
                icon={<ThunderboltOutlined />}
                onClick={() => {
                  void loadQuickReplies();
                  setQuickOpen(true);
                }}
              />
            </Tooltip>
            <Tooltip title="客服报表">
              <Button
                type="text"
                size="small"
                icon={<BarChartOutlined />}
                onClick={() => window.open(withBase('/livechat-reports'), '_blank', 'noopener')}
              />
            </Tooltip>
            <Tooltip title="客户窗口设置">
              <Button
                type="text"
                size="small"
                icon={<SettingOutlined />}
                onClick={() => setSettingsOpen(true)}
              />
            </Tooltip>
            <Tooltip title="嵌入到官网">
              <Button
                type="text"
                size="small"
                icon={<LinkOutlined />}
                onClick={() => setEmbedOpen(true)}
              />
            </Tooltip>
            <Tooltip title="预览客户咨询窗口">
              <Button
                type="text"
                size="small"
                icon={<ExportOutlined />}
                onClick={() => window.open(`${import.meta.env.BASE_URL}consult?embed=1`, '_blank', 'noopener')}
              />
            </Tooltip>
            <Tooltip title="刷新">
              <Button
                type="text"
                size="small"
                icon={<ReloadOutlined />}
                onClick={() => {
                  void loadOverview();
                  void loadList({ silent: true });
                  if (activeId) void loadDetail(activeId);
                }}
              />
            </Tooltip>
          </div>
          <div className="lc-kpi-hint">随签到状态自动上线</div>
        </div>
      </div>

      {overview && !overview.inWorkingHours ? (
        <div className="lc-banner">
          当前不在人工服务时段：访客发起的咨询会进入排队，建议保持在线并在下个服务时段第一时间跟进。
        </div>
      ) : null}

      <div className="lc-main">
        <section className="lc-list">
          <div className="lc-list-head">
            <div className="lc-tabs">
              {TAB_LABELS.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  className={`lc-tab${tab === item.key ? ' is-active' : ''}`}
                  onClick={() => setTab(item.key)}
                >
                  {item.label}
                  {item.key === 'waiting' && overview?.waiting ? (
                    <Badge count={overview.waiting} size="small" />
                  ) : null}
                </button>
              ))}
            </div>
            <Input
              allowClear
              size="small"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="搜索客户 / 手机号 / 消息"
            />
          </div>

          <div className="lc-list-body" onScroll={handleListScroll}>
            {sessions.length === 0 ? (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={tab === 'waiting' ? '暂无待接入咨询' : tab === 'serving' ? '暂无进行中的会话' : '暂无已结束会话'}
              />
            ) : (
              sessions.map((item) => {
                const name = visitorLabel(item);
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`lc-session${activeId === item.id ? ' is-active' : ''}`}
                    onClick={() => void selectSession(item.id)}
                  >
                    <div className="lc-session-top">
                      <span className="lc-session-name">{name}</span>
                      <span className="lc-session-time">
                        {dayjs(item.lastMessageAt).format(item.status === 'waiting' ? 'HH:mm' : 'MM-DD HH:mm')}
                      </span>
                    </div>
                    <div className="lc-session-preview">{item.lastMessagePreview || '访客尚未发送消息'}</div>
                    <div className="lc-session-meta">
                      {item.status === 'waiting' ? (
                        <Tag color="gold" bordered={false}>
                          等待 {formatDuration(elapsedSeconds(item.queuedAt))}
                        </Tag>
                      ) : item.status === 'serving' ? (
                        <Tag color="blue" bordered={false}>
                          接待中 {formatDuration(elapsedSeconds(item.acceptedAt))}
                        </Tag>
                      ) : (
                        <Tag bordered={false}>已结束</Tag>
                      )}
                      {item.subject ? <Tag bordered={false}>{item.subject}</Tag> : null}
                      {item.visitor?.phone ? (
                        <span className="lc-session-phone">{item.visitor.phone}</span>
                      ) : null}
                      {item.agentUnread > 0 ? (
                        <Badge count={item.agentUnread} size="small" className="lc-session-unread" />
                      ) : null}
                    </div>
                  </button>
                );
              })
            )}
            {sessions.length > 0 && loadingMore ? (
              <div className="lc-list-more">
                <Spin size="small" />
              </div>
            ) : null}
          </div>

          <div className="lc-list-foot">
            <div className="lc-presence">
              <span className={onDuty ? 'lc-dot is-online' : 'lc-dot is-offline'} />
              <span className="lc-presence-text">{onDuty ? '在线接待' : '暂不接单'}</span>
              <Tooltip
                title={
                  onDuty
                    ? '已签到且状态为在线，系统会自动派单；签退或切换为小休/离开/会议等状态后停止派单'
                    : '仅「已签到且考勤状态为在线」时接单；未签到、已签退或小休/离开/饭点/会议/辅导/培训等状态不会收到新会话'
                }
              >
                <QuestionCircleOutlined className="lc-presence-help" />
              </Tooltip>
            </div>
            <div className="lc-presence-limit">
              同时接待上限
              <InputNumber
                size="small"
                min={1}
                max={50}
                value={maxSessions}
                onChange={(value) => void changeMaxSessions(Number(value))}
              />
            </div>
          </div>
        </section>

        <section className="lc-chat">
          {!detail ? (
            <div className="lc-chat-empty">
              {detailLoading ? (
                <Spin />
              ) : (
                <>
                  <CustomerServiceOutlined className="lc-chat-empty-icon" />
                  <div className="lc-chat-empty-title">从左侧选择一条会话开始接待</div>
                </>
              )}
            </div>
          ) : (
            <>
              <header className="lc-chat-head">
                <div className="lc-chat-head-main">
                  <div className="lc-chat-title">
                    {visitorLabel(detail)}
                    {detail.status === 'waiting' ? <Tag color="gold">待接入</Tag> : null}
                    {detail.status === 'serving' ? <Tag color="blue">接待中</Tag> : null}
                    {detail.status === 'closed' ? <Tag>已结束</Tag> : null}
                    {detail.visitor?.company ? (
                      <span className="lc-chat-company">{detail.visitor.company}</span>
                    ) : null}
                  </div>
                  <div className="lc-chat-meta">
                    <span>{detail.subject || '未选主题'}</span>
                    {detail.sourceUrl ? (
                      <span>
                        · 来源{' '}
                        <a href={detail.sourceUrl} target="_blank" rel="noopener noreferrer">
                          {hostOf(detail.sourceUrl)}
                        </a>
                      </span>
                    ) : null}
                    <span>· 已等待 {formatDuration(elapsedSeconds(detail.queuedAt))}</span>
                    <span>· 消息 {detail.messages.length} 条</span>
                    {detail.agent ? <span>· 接待 {detail.agent.displayName}</span> : null}
                    {detail.transferCount > 0 ? <span>· 已转接 {detail.transferCount} 次</span> : null}
                  </div>
                </div>
                <Space size={8}>
                  {detail.status === 'serving' ? (
                    <Button size="small" onClick={() => setTransferOpen(true)}>
                      转接
                    </Button>
                  ) : null}
                  {detail.status !== 'closed' ? (
                    <Button size="small" danger onClick={() => setCloseOpen(true)}>
                      结束会话
                    </Button>
                  ) : null}
                </Space>
              </header>

              <div className="lc-chat-body">
                <ChatThread
                  messages={detail.messages}
                  perspective="agent"
                  otherName={visitorLabel(detail)}
                  emptyText="访客还没有发送消息，可以先发一句问候"
                />
              </div>

              {detail.status === 'waiting' ? (
                <div className="lc-accept-bar">
                  <span>
                    访客已等待 {formatDuration(elapsedSeconds(detail.queuedAt))}
                    {detail.messages.length > 0 ? `，${detail.messages.length} 条消息待处理` : ''}
                  </span>
                  <Button type="primary" loading={accepting} onClick={acceptSession}>
                    接入会话
                  </Button>
                </div>
              ) : detail.status === 'closed' ? (
                <div className="lc-closed-bar">
                  <span>
                    会话已结束
                    {detail.rating ? ` · 访客评分 ${detail.rating} 星` : ' · 等待访客评价'}
                  </span>
                  <Button size="small" onClick={() => void selectSession(detail.id)}>
                    刷新
                  </Button>
                </div>
              ) : (
                <>
                  <div className="lc-quick-bar">
                    <Popover
                      trigger="click"
                      placement="topLeft"
                      content={
                        <div className="lc-quick-pop">
                          {groupedQuickReplies.length === 0 ? (
                            <div className="lc-quick-empty">还没有快捷回复，可在右上角「快捷回复管理」中添加</div>
                          ) : (
                            groupedQuickReplies.map(([category, list]) => (
                              <div key={category} className="lc-quick-pop-group">
                                <div className="lc-quick-pop-title">{category}</div>
                                {list.map((item) => (
                                  <button
                                    key={item.id}
                                    type="button"
                                    className="lc-quick-item"
                                    title={item.content}
                                    onClick={() => void insertQuickReply(item)}
                                  >
                                    {item.title}
                                  </button>
                                ))}
                              </div>
                            ))
                          )}
                        </div>
                      }
                    >
                      <Button size="small" icon={<ThunderboltOutlined />}>
                        快捷回复
                      </Button>
                    </Popover>
                    <span className="lc-quick-hint">点击插入输入框，Enter 发送 / Shift+Enter 换行</span>
                  </div>
                  <div className="lc-composer">
                    <input
                      ref={fileRef}
                      type="file"
                      hidden
                      accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.zip,.txt"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = '';
                        void pickFile(file);
                      }}
                    />
                    <Tooltip title="发送图片或文档">
                      <Button
                        icon={<PictureOutlined />}
                        loading={uploading}
                        disabled={!canReply || sending}
                        onClick={() => fileRef.current?.click()}
                      />
                    </Tooltip>
                    <Input.TextArea
                      value={draft}
                      onChange={(event) => setDraft(event.target.value)}
                      onPressEnter={(event) => {
                        if (event.shiftKey) return;
                        event.preventDefault();
                        void sendMessage(draft);
                      }}
                      placeholder="回复访客，可输入 / 粘贴文字，Enter 发送"
                      autoSize={{ minRows: 1, maxRows: 5 }}
                      maxLength={2000}
                      disabled={!canReply}
                    />
                    <Button
                      type="primary"
                      icon={<SendOutlined />}
                      loading={sending}
                      disabled={!canReply || !draft.trim() || sending}
                      onClick={() => void sendMessage(draft)}
                    >
                      发送
                    </Button>
                  </div>
                </>
              )}
            </>
          )}
        </section>

        <aside className="lc-side">
          {!detail ? (
            <div className="lc-side-empty">
              <CommentOutlined />
            </div>
          ) : (
            <>
              <section className="lc-side-section">
                <div className="lc-side-title">
                  <IdcardOutlined /> 客户档案
                </div>
                {detail.customer ? (
                  <dl className="lc-kv">
                    <dt>客户编号</dt>
                    <dd className="lc-mono">{detail.customer.number || '—'}</dd>
                    <dt>客户名称</dt>
                    <dd>{detail.customer.name}</dd>
                    <dt>手机号</dt>
                    <dd>{detail.customer.phone || '—'}</dd>
                    <dt>邮箱</dt>
                    <dd>{detail.customer.email || '—'}</dd>
                    <dt>公司</dt>
                    <dd>{detail.customer.company || '—'}</dd>
                    <dt>客户类型</dt>
                    <dd>{detail.customer.type || '—'}</dd>
                    {detail.customer.fields.map((item) => (
                      <Fragment key={item.key}>
                        <dt>{item.label}</dt>
                        <dd>{item.value}</dd>
                      </Fragment>
                    ))}
                  </dl>
                ) : (
                  <div className="lc-side-hint">
                    访客还没有填写可写入客户的字段，本次会话暂未生成客户档案
                  </div>
                )}
              </section>

              <section className="lc-side-section">
                <div className="lc-side-title">
                  <FileTextOutlined /> 工单
                </div>
                {detail.ticket ? (
                  <button
                    type="button"
                    className="lc-ticket-card lc-card-clickable"
                    onClick={() => setTicketPeekId(detail.ticket?.id ?? null)}
                    title="点击查看工单详情"
                  >
                    <div className="lc-ticket-head">
                      <span className="lc-mono">{detail.ticket.number || '—'}</span>
                      <Tag color="blue" bordered={false}>
                        {detail.ticket.statusLabel || detail.ticket.status || '处理中'}
                      </Tag>
                    </div>
                    <div className="lc-ticket-subject">{detail.ticket.subject}</div>
                    <div className="lc-ticket-meta">
                      {detail.ticket.customerName || '未关联客户'} ·{' '}
                      {detail.ticket.priorityLabel || detail.ticket.priority || '普通'} ·{' '}
                      {detail.ticket.createdAt ? dayjs(detail.ticket.createdAt).format('MM-DD HH:mm') : ''}
                    </div>
                  </button>
                ) : (
                  <>
                    <div className="lc-ticket-input">
                      <Input
                        size="small"
                        value={ticketKeyword}
                        onChange={(event) => setTicketKeyword(event.target.value)}
                        onPressEnter={() => void searchTicketRefs()}
                        placeholder="填工单号或客户名称，引用已有工单"
                        allowClear
                      />
                      <Button size="small" loading={lookupLoading} onClick={() => void searchTicketRefs()}>
                        查询
                      </Button>
                      <Button size="small" onClick={() => void linkExistingTicket()}>
                        直接引用
                      </Button>
                    </div>
                    {lookupResult ? (
                      lookupResult.tickets.length > 0 ? (
                        <div className="lc-ticket-list">
                          {lookupResult.tickets.map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              className="lc-ticket-item"
                              onClick={() => void linkExistingTicket(item)}
                            >
                              <span className="lc-mono">{item.number}</span>
                              <span className="lc-ticket-item-subject">{item.subject}</span>
                              <span className="lc-ticket-item-meta">
                                {item.customerName || '未关联客户'} · {item.statusLabel || item.status}
                              </span>
                            </button>
                          ))}
                        </div>
                      ) : (
                        <div className="lc-side-hint">
                          没有匹配的工单
                          {lookupResult.customers.length > 0
                            ? `；客户「${lookupResult.customers[0].name}」暂无工单，可直接发起`
                            : ''}
                        </div>
                      )
                    ) : null}
                  </>
                )}
                <Button
                  size="small"
                  type="primary"
                  ghost
                  icon={<PlusOutlined />}
                  onClick={openCreateTicket}
                    style={{ marginTop: 8 }}
                >
                  发起工单
                </Button>
              </section>

              <section className="lc-side-section">
                <div className="lc-side-title">
                  <UserOutlined /> 客户资料
                </div>
                <dl className="lc-kv">
                  <dt>称呼</dt>
                  <dd>{visitor?.name || '未填写'}</dd>
                  <dt>手机号</dt>
                  <dd>{visitor?.phone || '未填写'}</dd>
                  <dt>公司</dt>
                  <dd>{visitor?.company || '未填写'}</dd>
                  <dt>邮箱</dt>
                  <dd>{visitor?.email || '未填写'}</dd>
                  {extraFormRows.map(([label, value]) => (
                    <Fragment key={label}>
                      <dt>{label}</dt>
                      <dd>{value}</dd>
                    </Fragment>
                  ))}
                  <dt>访客标识</dt>
                  <dd className="lc-mono">{visitor?.visitorKey || '-'}</dd>
                  <dt>来源页面</dt>
                  <dd>{detail.sourceUrl ? hostOf(detail.sourceUrl) : '未记录'}</dd>
                  <dt>IP</dt>
                  <dd>{visitor?.ip || '未记录'}</dd>
                </dl>
              </section>

              <section className="lc-side-section">
                <div className="lc-side-title">
                  <CheckOutlined /> 本次会话
                </div>
                <dl className="lc-kv">
                  <dt>状态</dt>
                  <dd>
                    {detail.status === 'waiting' ? '待接入' : detail.status === 'serving' ? '接待中' : '已结束'}
                  </dd>
                  <dt>发起时间</dt>
                  <dd>{dayjs(detail.queuedAt).format('MM-DD HH:mm:ss')}</dd>
                  <dt>接入时间</dt>
                  <dd>{detail.acceptedAt ? dayjs(detail.acceptedAt).format('MM-DD HH:mm:ss') : '未接入'}</dd>
                  <dt>结束时间</dt>
                  <dd>{detail.closedAt ? dayjs(detail.closedAt).format('MM-DD HH:mm:ss') : '未结束'}</dd>
                  <dt>消息数</dt>
                  <dd>{detail.messages.length}</dd>
                </dl>
              </section>

              {detail.visitorHistory.length > 0 ? (
                <section className="lc-side-section">
                  <div className="lc-side-title">历史咨询（最近 {detail.visitorHistory.length} 次）</div>
                  <div className="lc-history">
                    {detail.visitorHistory.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className="lc-history-item lc-card-clickable"
                        onClick={() => setHistoryPeekId(item.id)}
                        title="点击查看这次咨询的聊天记录"
                      >
                        <div className="lc-history-top">
                          <span>{item.subject || '未选主题'}</span>
                          <span className="lc-history-time">
                            {item.closedAt ? dayjs(item.closedAt).format('MM-DD') : '进行中'}
                          </span>
                        </div>
                        <div className="lc-history-sub">
                          {item.agentName || '未接待'}
                          {item.rating ? ` · ${item.rating} 星` : ''}
                        </div>
                        {item.summary ? <div className="lc-history-summary">{item.summary}</div> : null}
                      </button>
                    ))}
                  </div>
                </section>
              ) : null}

              <section className="lc-side-section">
                <div className="lc-side-title">会话小结</div>
                <Input.TextArea
                  value={summaryDraft}
                  onChange={(event) => setSummaryDraft(event.target.value)}
                  autoSize={{ minRows: 3, maxRows: 6 }}
                  maxLength={1000}
                  placeholder="记录客户诉求、处理结果与后续动作"
                />
                <div className="lc-tags">
                  <Input
                    value={tagsDraft.join('、')}
                    onChange={(event) => {
                      const value = event.target.value;
                      setTagsDraft(
                        value
                          .split(/[、,，\s]+/)
                          .map((tag) => tag.trim())
                          .filter(Boolean),
                      );
                    }}
                    placeholder="标签用、分隔，如：售前、待回访"
                  />
                </div>
                <Button size="small" type="primary" ghost onClick={() => void saveSummary()}>
                  保存小结
                </Button>
              </section>

              {detail.rating ? (
                <section className="lc-side-section">
                  <div className="lc-side-title">满意度评价</div>
                  <Rate disabled value={detail.rating} />
                  {detail.ratingTags.length > 0 ? (
                    <div className="lc-rating-tags">
                      {detail.ratingTags.map((tag) => (
                        <Tag key={tag} bordered={false}>
                          {tag}
                        </Tag>
                      ))}
                    </div>
                  ) : null}
                  {detail.ratingComment ? (
                    <div className="lc-rating-comment">{detail.ratingComment}</div>
                  ) : null}
                </section>
              ) : null}
            </>
          )}
        </aside>
      </div>

      <div className="lc-foot-note">
        共 {total} 条会话 · 客户窗口地址 <code>{origin}/consult</code>
      </div>

      <Modal
        title="发起工单"
        open={ticketOpen}
        onCancel={() => setTicketOpen(false)}
        onOk={() => void submitCreateTicket()}
        confirmLoading={ticketSaving}
        okText="创建工单"
        destroyOnClose
      >
        <div className="lc-form-item">
          <label>工单主题</label>
          <Input
            value={ticketSubject}
            maxLength={200}
            onChange={(event) => setTicketSubject(event.target.value)}
          />
        </div>
        <div className="lc-form-row">
          <div className="lc-form-item">
            <label>优先级</label>
            <Select
              value={ticketPriority}
              onChange={setTicketPriority}
              options={[
                { value: 'low', label: '低' },
                { value: 'medium', label: '普通' },
                { value: 'high', label: '高' },
                { value: 'urgent', label: '紧急' },
              ]}
            />
          </div>
          <div className="lc-form-item">
            <label>工单类型</label>
            <Select
              value={ticketType}
              onChange={setTicketType}
              options={[
                { value: 'question', label: '咨询' },
                { value: 'incident', label: '故障' },
                { value: 'problem', label: '问题' },
                { value: 'change', label: '需求变更' },
                { value: 'complaint', label: '投诉' },
              ]}
            />
          </div>
        </div>
        <div className="lc-form-item">
          <label>问题描述（可留空，自动带入会话内容）</label>
          <Input.TextArea
            value={ticketDesc}
            onChange={(event) => setTicketDesc(event.target.value)}
            autoSize={{ minRows: 3, maxRows: 6 }}
            maxLength={2000}
            placeholder="记录客户诉求、期望处理方式"
          />
        </div>
        <div className="lc-ticket-tip">
          将写入「工单」实体并关联客户：{detail?.customer?.name || '（本次会话暂无客户档案）'}
        </div>
      </Modal>

      <ChatSettingsDrawer
        open={settingsOpen}
        settings={settings}
        onClose={() => setSettingsOpen(false)}
        onSaved={(next) => setSettings(next)}
      />
      <QuickReplyDrawer
        open={quickOpen}
        items={quickReplies}
        onClose={() => setQuickOpen(false)}
        onChanged={() => void loadQuickReplies()}
      />
      <EmbedCodeModal open={embedOpen} onClose={() => setEmbedOpen(false)} origin={origin} />
      <TransferDialog
        open={transferOpen}
        agents={agents}
        onClose={() => setTransferOpen(false)}
        onSubmit={submitTransfer}
      />
      <CloseSessionDialog
        open={closeOpen}
        initialSummary={summaryDraft}
        initialTags={tagsDraft}
        onClose={() => setCloseOpen(false)}
        onSubmit={submitClose}
      />
      <TicketPeekDrawer
        open={Boolean(ticketPeekId)}
        ticketId={ticketPeekId}
        customerName={detail?.ticket?.customerName}
        customerId={detail?.ticket?.customerId}
        onClose={() => setTicketPeekId(null)}
        onOpenFull={(ticketId) => navigate(`/tickets/${ticketId}`)}
        onOpenCustomer={(customerId) => navigate(`/record/Customer/${customerId}`)}
      />
      <HistoryChatDrawer
        open={Boolean(historyPeekId)}
        sessionId={historyPeekId}
        onClose={() => setHistoryPeekId(null)}
      />
    </div>
  );
}
