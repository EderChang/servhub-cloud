import { Badge, Button, Checkbox, Segmented, Spin, Tag } from 'antd';
import { useCallback, useEffect, useState } from 'react';
import {
  CheckSquareOutlined,
  ClockCircleOutlined,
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

type Tab = 'tasks' | 'tickets' | 'approvals';


export default function TodoPanel({ todos, loading }: TodoPanelProps) {
  const navigate = useNavigate();
  const [tab, setTab] = useState<Tab>('tasks');
  // 下发待办（TodoTask/TodoItem）：与工单、审批一起汇总到工作台「我的待办」
  const [tasks, setTasks] = useState<TodoItemRecord[]>([]);
  const [taskCounts, setTaskCounts] = useState({ pending: 0, done: 0, total: 0 });
  const [taskLoading, setTaskLoading] = useState(false);
  const [toggling, setToggling] = useState<string | null>(null);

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

  const toggleTask = async (item: TodoItemRecord) => {
    setToggling(item.id);
    try {
      await todoApi.toggle(item.id, item.status !== 'done');
      await loadTasks();
    } finally {
      setToggling(null);
    }
  };

  const ticketCount = todos?.tickets.total ?? 0;
  const approvalCount = todos?.approvals.total ?? 0;
  const pendingTasks = tasks.filter((item) => item.status !== 'done');

  useEffect(() => {
    if (loading || taskLoading) return;
    // 没有今日待办、也没有待办工单时，若有待审审批则自动切到审批页
    if (ticketCount === 0 && taskCounts.pending === 0 && approvalCount > 0) {
      setTab('approvals');
    }
  }, [loading, taskLoading, ticketCount, taskCounts.pending, approvalCount]);

  return (
    <section className="wb-card">
      <div className="wb-card__head">
        <span className="wb-card__head-icon"><CheckSquareOutlined /></span>
        <span className="wb-card__title">我的待办</span>
        <div className="wb-card__extra">
          <Segmented
            size="small"
            className="wb-todo-seg"
            value={tab}
            onChange={(value) => setTab(value as Tab)}
            options={[
              { label: `任务 ${taskCounts.pending}`, value: 'tasks' },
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
                {tasks.map((item) => (
                  <div key={item.id} className="wb-list__item" style={{ cursor: 'default' }}>
                    <Checkbox
                      checked={item.status === 'done'}
                      disabled={toggling === item.id}
                      onChange={() => void toggleTask(item)}
                      style={{ marginInlineEnd: 2 }}
                    />
                    <div className="wb-list__main" onClick={() => navigate('/todos')}>
                      <div
                        className="wb-list__title"
                        title={item.title}
                        style={
                          item.status === 'done'
                            ? { textDecoration: 'line-through', opacity: 0.6 }
                            : undefined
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
                    <span style={{ fontSize: 11, color: 'var(--servhub-muted-foreground)' }}>
                      {item.status === 'done' ? '已完成' : '待完成'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Spin>
        ) : tab === 'tickets' ? (
          ticketCount === 0 ? (
            <div className="wb-empty">暂无待办工单，保持这个节奏</div>
          ) : (
            <div className="wb-list">
              {(todos?.tickets.items ?? []).map((item) => (
                <div
                  key={item.id}
                  className="wb-list__item"
                  onClick={() => navigate(`/tickets/${item.id}`)}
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
                        <span style={{ color: 'var(--servhub-error, #ea4335)' }}>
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
                onClick={() => navigate('/approval')}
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
                  style={{ backgroundColor: '#52c41a' }}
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
                  style={{ backgroundColor: 'var(--servhub-error, #ea4335)' }}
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
              tab === 'tasks' ? '/todos' : tab === 'tickets' ? '/tickets' : '/approval',
            )
          }
        >
          查看全部 <RightOutlined />
        </Button>
      </div>
    </section>
  );
}
