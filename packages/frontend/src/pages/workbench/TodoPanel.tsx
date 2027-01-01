import { TodoPanelIcon } from '../../components/ui/StatIcons';
import { Badge, Button, Checkbox, Segmented, Spin, Tag } from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckSquareOutlined,
  ClockCircleOutlined,
  DownOutlined,
  FileDoneOutlined,
  RightOutlined,
} from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { todoApi, type TodoItemRecord, type WorkbenchTodos } from '../../api';
import { PRIORITY_COLORS, PRIORITY_LABELS, STATUS_COLORS, STATUS_LABELS } from '../../utils';
import { relativeTime } from './format';

interface TodoPanelProps {
  todos: WorkbenchTodos | null;
  loading: boolean;
}

type Tab = 'tasks' | 'projects' | 'tickets' | 'approvals';


export default function TodoPanel({ todos, loading }: TodoPanelProps) {
  const navigate = useNavigate();
  const [tab, setTab] = useState<Tab>('tasks');
  // 下发待办（TodoTask/TodoItem）：与工单、审批一起汇总到工作台「我的待办」
  const [tasks, setTasks] = useState<TodoItemRecord[]>([]);
  const [taskCounts, setTaskCounts] = useState({ pending: 0, done: 0, total: 0 });
  const [taskLoading, setTaskLoading] = useState(false);
  const [toggling, setToggling] = useState<string | null>(null);
  // 已完成默认折叠，避免占满整块待办区域
  const [showDone, setShowDone] = useState(false);

  const loadTasks = useCallback(async () => {
    setTaskLoading(true);
    try {
      const result = await todoApi.my();
      setTasks(result.items ?? []);
      setTaskCounts(result.counts ?? { pending: 0, done: 0, total: 0 });
    } catch {
      // 请求层已统一提示，工作台不额外打断
    } finally {
      setTaskLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  /** 供 applyTaskPatch 读取最新列表（避免把 tasks 放进依赖里反复重建） */
  const tasksRef = useRef<TodoItemRecord[]>([]);
  useEffect(() => {
    tasksRef.current = tasks;
  }, [tasks]);

  /** 局部更新一条待办与计数，点击后立即看到剩余次数变化 */
  const applyTaskPatch = useCallback((id: string, patch: Partial<TodoItemRecord>) => {
    const nextTasks = tasksRef.current.map((row) => (row.id === id ? { ...row, ...patch } : row));
    tasksRef.current = nextTasks;
    setTasks(nextTasks);
    const done = nextTasks.filter((row) => row.status === 'done').length;
    setTaskCounts({ total: nextTasks.length, done, pending: nextTasks.length - done });
  }, []);

  const toggleTask = async (item: TodoItemRecord) => {
    const next = item.status !== 'done';
    const target = Math.max(1, item.targetCount || 1);
    // 乐观更新：先按 +1 / -1 显示，接口回来再以服务端为准
    const optimistic = next
      ? Math.min(target, (item.completedCount ?? 0) + 1)
      : Math.max(0, (item.completedCount ?? 0) - 1);
    applyTaskPatch(item.id, {
      completedCount: optimistic,
      status: optimistic >= target ? 'done' : 'pending',
    });

    setToggling(item.id);
    try {
      const result = await todoApi.toggle(item.id, next);
      applyTaskPatch(item.id, {
        completedCount: result.completedCount,
        status: result.status === 'done' ? 'done' : 'pending',
        completedAt: result.completedAt,
      });
    } catch {
      await loadTasks();
    } finally {
      setToggling(null);
    }
  };

  const ticketCount = todos?.tickets.total ?? 0;
  const approvalCount = todos?.approvals.total ?? 0;
  const projectTasks = todos?.projectTasks ?? { total: 0, overdue: 0, items: [] };
  const projectCount = projectTasks.total;
  const pendingTasks = tasks.filter((item) => item.status !== 'done');
  const doneTasks = tasks.filter((item) => item.status === 'done');

  const renderTask = (item: TodoItemRecord) => {
    const target = Math.max(1, item.targetCount ?? 1);
    const remain = Math.max(0, target - (item.completedCount ?? 0));
    const unfinished = item.status !== 'done';
    return (
      <div key={item.id} className="wb-list__item" style={{ cursor: 'default' }}>
        <Checkbox
          checked={!unfinished}
          // 记过次数但没做满：半选，提示「还差几次」
          indeterminate={unfinished && (item.completedCount ?? 0) > 0}
          disabled={toggling === item.id}
          onChange={() => void toggleTask(item)}
          style={{ marginInlineEnd: 2 }}
        />
        <div className="wb-list__main" onClick={() => navigate('/todos')} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}>
          <div
            className="wb-list__title"
            title={item.title}
            style={
              unfinished
                ? undefined
                : { textDecoration: 'line-through', opacity: 0.6 }
            }
          >
            {item.title}
          </div>
          <div className="wb-list__sub">
            <Tag bordered={false} color={item.recurrence === 'daily' ? 'blue' : 'default'}>
              {item.recurrence === 'daily' ? '每日' : '单次'}
            </Tag>
            {item.description && (
              <span
                style={{
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  maxWidth: 220,
                }}
              >
                {item.description}
              </span>
            )}
          </div>
        </div>
        <span
          style={{
            fontSize: 11,
            flex: 'none',
            color: unfinished
              ? target > 1
                ? '#7f4f21'
                : 'var(--servhub-muted-foreground)'
              : 'var(--servhub-muted-foreground)',
          }}
        >
          {unfinished ? (target > 1 ? `还剩 ${remain} 次` : '待完成') : '已完成'}
        </span>
      </div>
    );
  };

  useEffect(() => {
    if (loading || taskLoading) return;
    // 没有今日待办时，优先展示项目任务；再没有则按工单/审批顺序自动切换
    if (taskCounts.pending === 0 && projectCount > 0) {
      setTab('projects');
      return;
    }
    if (ticketCount === 0 && taskCounts.pending === 0 && projectCount === 0 && approvalCount > 0) {
      setTab('approvals');
    }
  }, [loading, taskLoading, ticketCount, taskCounts.pending, projectCount, approvalCount]);

  return (
    <section className="wb-card">
      <div className="wb-card__head">
        <span className="wb-card__head-icon"><TodoPanelIcon /></span>
        <span className="wb-card__title">我的待办</span>
        <div className="wb-card__extra">
          <Segmented
            size="small"
            className="wb-todo-seg"
            value={tab}
            onChange={(value) => setTab(value as Tab)}
            options={[
              { label: `待办 ${taskCounts.pending}`, value: 'tasks' },
              { label: `项目 ${projectCount}`, value: 'projects' },
              { label: `工单 ${ticketCount}`, value: 'tickets' },
              { label: `审批 ${approvalCount}`, value: 'approvals' },
            ]}
          />
        </div>
      </div>

      <div className="wb-card__body wb-card__body--flush">
        {tab === 'tasks' ? (
          <Spin spinning={taskLoading}>
            {tasks.length === 0 ? (
              <div className="wb-empty">今天没有待办任务</div>
            ) : (
              <div className="wb-list">
                {pendingTasks.length === 0 ? (
                  <div className="wb-empty" style={{ padding: '12px 14px' }}>
                    今天的待办都完成了
                  </div>
                ) : (
                  pendingTasks.map(renderTask)
                )}

                {/* 已完成折叠，默认收起，需要时再展开 */}
                {doneTasks.length > 0 && (
                  <div
                    className="wb-todo-done-toggle"
                    role="button"
                    tabIndex={0}
                    onClick={() => setShowDone((value) => !value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') setShowDone((value) => !value);
                    }}
                  >
                    <span>已完成 {doneTasks.length} 项</span>
                    <DownOutlined
                      style={{
                        fontSize: 12,
                        transform: showDone ? 'rotate(180deg)' : undefined,
                        transition: 'transform 0.2s',
                      }}
                    />
                  </div>
                )}
                {showDone && doneTasks.map(renderTask)}
              </div>
            )}
          </Spin>
        ) : tab === 'projects' ? (
          projectCount === 0 ? (
            <div className="wb-empty">暂无指派给我的项目任务</div>
          ) : (
            <div className="wb-list">
              {projectTasks.items.map((item) => (
                <div
                  key={item.id}
                  className="wb-list__item"
                  onClick={() => navigate('/operations/workspace')} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
                >
                  <div className="wb-list__main">
                    <div className="wb-list__title" title={item.title}>{item.title}</div>
                    <div className="wb-list__sub">
                      <span>{item.projectCode ? `${item.projectCode} · ` : ''}{item.projectName}</span>
                      <Tag bordered={false} color={item.priority === 'urgent' ? 'red' : item.priority === 'high' ? 'orange' : item.priority === 'medium' ? 'gold' : 'blue'} style={{ marginInlineEnd: 0 }}>
                        {item.priority === 'urgent' ? '紧急' : item.priority === 'high' ? '高' : item.priority === 'medium' ? '中' : '低'}
                      </Tag>
                      {item.overdue && (
                        <span style={{ color: 'var(--servhub-error, #d93f3f)' }}>
                          已逾期{item.dueDate ? ` ${new Date(item.dueDate).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })}` : ''}
                        </span>
                      )}
                    </div>
                  </div>
                  <span style={{ fontSize: 11, color: 'var(--servhub-muted-foreground)' }}>
                    {item.dueDate ? new Date(item.dueDate).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' }) : '未设截止'}
                  </span>
                </div>
              ))}
            </div>
          )
        ) : tab === 'tickets' ? (
          ticketCount === 0 ? (
            <div className="wb-empty">暂无待办工单，保持这个节奏</div>
          ) : (
            <div className="wb-list">
              {(todos?.tickets.items ?? []).map((item) => (
                <div
                  key={item.id}
                  className="wb-list__item"
                  onClick={() => navigate(`/tickets/${item.id}`)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
                >
                  <div className="wb-list__main">
                    <div className="wb-list__title" title={item.name}>{item.name}</div>
                    <div className="wb-list__sub">
                      {item.ticketNumber && <span>{item.ticketNumber}</span>}
                      <Tag
                        bordered={false}
                        color={STATUS_COLORS[item.status] ?? 'default'}
                        style={{ marginInlineEnd: 0 }}
                      >
                        {STATUS_LABELS[item.status] ?? item.status}
                      </Tag>
                      {item.priority && item.priority !== 'medium' && (
                        <Tag
                          bordered={false}
                          color={PRIORITY_COLORS[item.priority]}
                          style={{ marginInlineEnd: 0 }}
                        >
                          {PRIORITY_LABELS[item.priority] ?? item.priority}
                        </Tag>
                      )}
                      {item.overdue && (
                        <span style={{ color: 'var(--servhub-error, #d93f3f)' }}>
                          已逾期 {item.dueDate ? new Date(item.dueDate).toLocaleDateString() : ''}
                        </span>
                      )}
                    </div>
                  </div>
                  <span style={{ fontSize: 11, color: 'var(--servhub-muted-foreground)' }}>
                    {relativeTime(item.updatedAt)}
                  </span>
                </div>
              ))}
            </div>
          )
        ) : approvalCount === 0 ? (
          <div className="wb-empty">没有待我审核的流程</div>
        ) : (
          <div className="wb-list">
            {(todos?.approvals.items ?? []).map((item) => (
              <div
                key={item.id}
                className="wb-list__item"
                onClick={() => navigate('/approval')} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
              >
                <div className="wb-list__main">
                  <div className="wb-list__title" title={item.title}>{item.title}</div>
                  <div className="wb-list__sub">
                    <span>{item.applicantName || '提交人未知'}</span>
                    <i style={{ fontStyle: 'normal', opacity: 0.5 }}>·</i>
                    <span>
                      第 {item.currentLevel}/{item.totalLevels} 级审批
                    </span>
                  </div>
                </div>
                <span style={{ fontSize: 11, color: 'var(--servhub-muted-foreground)' }}>
                  {relativeTime(item.submittedAt)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="wb-card__foot">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          {tab === 'tasks' ? (
            <>
              <CheckSquareOutlined />
              今日待办 {taskCounts.pending} 项
              {taskCounts.done > 0 && (
                <Badge
                  count={`${taskCounts.done} 已完成`}
                  style={{ backgroundColor: '#5e9a22' }}
                />
              )}
            </>
          ) : tab === 'projects' ? (
            <>
              <FileDoneOutlined />
              项目任务 {projectCount} 个
              {projectTasks.overdue > 0 && (
                <Badge
                  count={`${projectTasks.overdue} 逾期`}
                  style={{ backgroundColor: 'var(--servhub-error, #d93f3f)' }}
                />
              )}
            </>
          ) : tab === 'tickets' ? (
            <>
              <ClockCircleOutlined />
              待办工单 {ticketCount} 个
              {todos && todos.tickets.overdue > 0 && (
                <Badge
                  count={`${todos.tickets.overdue} 逾期`}
                  style={{ backgroundColor: 'var(--servhub-error, #d93f3f)' }}
                />
              )}
            </>
          ) : (
            <>
              <FileDoneOutlined />
              待审核 {approvalCount} 个
            </>
          )}
        </span>
        <Button
          type="link"
          size="small"
          onClick={() =>
            navigate(
              tab === 'tasks' ? '/todos' : tab === 'projects' ? '/operations/workspace' : tab === 'tickets' ? '/tickets' : '/approval',
            )
          }
        >
          查看全部 <RightOutlined />
        </Button>
      </div>
    </section>
  );
}
