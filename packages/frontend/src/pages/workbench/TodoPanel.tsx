import { Badge, Button, Empty, Segmented, Tag } from 'antd';
import { useEffect, useState } from 'react';
import {
  CheckSquareOutlined,
  ClockCircleOutlined,
  FileDoneOutlined,
  RightOutlined,
} from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import type { WorkbenchTodos } from '../../api';
import { PRIORITY_COLORS, PRIORITY_LABELS, STATUS_COLORS, STATUS_LABELS } from '../../utils';
import { relativeTime } from './format';

interface TodoPanelProps {
  todos: WorkbenchTodos | null;
  loading: boolean;
}

type Tab = 'tickets' | 'approvals';


export default function TodoPanel({ todos, loading }: TodoPanelProps) {
  const navigate = useNavigate();
  const [tab, setTab] = useState<Tab>('tickets');

  useEffect(() => {
    // 工单为空但有待审审批时自动切到审批页
    if (!loading && todos && todos.tickets.total === 0 && todos.approvals.total > 0) {
      setTab('approvals');
    }
  }, [loading, todos]);

  const ticketCount = todos?.tickets.total ?? 0;
  const approvalCount = todos?.approvals.total ?? 0;

  return (
    <section className="wb-card">
      <div className="wb-card__head">
        <span className="wb-card__head-icon"><CheckSquareOutlined /></span>
        <span className="wb-card__title">我的待办</span>
        <div className="wb-card__extra">
          <Segmented
            size="small"
            value={tab}
            onChange={(value) => setTab(value as Tab)}
            options={[
              { label: `工单 ${ticketCount}`, value: 'tickets' },
              { label: `审批 ${approvalCount}`, value: 'approvals' },
            ]}
          />
        </div>
      </div>

      <div className="wb-card__body wb-card__body--flush">
        {tab === 'tickets' ? (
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
          {tab === 'tickets' ? (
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
          onClick={() => navigate(tab === 'tickets' ? '/tickets' : '/approval')}
        >
          查看全部 <RightOutlined />
        </Button>
      </div>
    </section>
  );
}
