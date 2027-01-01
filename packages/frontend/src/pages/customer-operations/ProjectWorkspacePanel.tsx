import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Card, Col, DatePicker, Empty, Progress, Row, Space, Spin, Tag, Typography } from 'antd';
import { ReloadOutlined, RightOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { useNavigate } from 'react-router-dom';
import { customerOperationsApi, type MilestoneStatus, type WorkspaceOverview } from '../../api';
import { useAuthStore } from '../../stores/auth';
import BoardEmbed from './BoardEmbed';
import ProjectDetailDrawer from './ProjectDetailDrawer';
import OpsPageHeader from './OpsPageHeader';
import { PROJECT_HEALTH_META, hoursText } from './constants';
import './customer-operations.css';

/** 里程碑状态标签：与「我的任务」的优先级标签保持同一套视觉（彩色小标签 + 右侧日期） */
const MILESTONE_STATUS_META: Record<MilestoneStatus, { label: string; color: string }> = {
  overdue: { label: '逾期', color: 'red' },
  in_progress: { label: '进行中', color: 'blue' },
  pending: { label: '未开始', color: 'default' },
  completed: { label: '已完成', color: 'green' },
};

export default function ProjectWorkspacePanel() {
  const navigate = useNavigate();
  const { hasPermission, hasRole } = useAuthStore();
  const canRead = (entity: string) => hasRole('admin') || hasPermission(entity, 'read');
  const [period, setPeriod] = useState(dayjs());
  const [loading, setLoading] = useState(false);
  const [overview, setOverview] = useState<WorkspaceOverview | null>(null);
  const [detailProjectId, setDetailProjectId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<string | undefined>(undefined);
  const [detailOpen, setDetailOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const row = await customerOperationsApi.workspaceOverview({ period: period.format('YYYY-MM') });
      setOverview(row);
    } finally {
      setLoading(false);
    }
  }, [period]);

  useEffect(() => {
    void load();
  }, [load]);

  const openProject = (projectId: string, tab?: string) => {
    setDetailProjectId(projectId);
    setDetailTab(tab);
    setDetailOpen(true);
  };

  const kpis = useMemo(() => {
    if (!overview) return [];
    const { projects, milestones, tasks, timesheet, acceptances, quality, risks } = overview;
    return [
      {
        key: 'projects',
        label: '项目总数',
        value: projects.total,
        unit: '个',
        meta: (
          <>
            进行中 <b>{projects.active}</b> · 规划中 <b>{projects.planning}</b> · 暂停 <b>{projects.onHold}</b>
          </>
        ),
      },
      {
        key: 'milestones',
        label: '里程碑完成率',
        value: milestones.completionRate,
        unit: '%',
        meta: (
          <>
            已完成 {milestones.completed}/{milestones.total}
            {milestones.overdue > 0 && <span className="is-danger"> · 逾期 {milestones.overdue}</span>}
            {milestones.dueSoon > 0 && <span className="is-warning"> · 7 天内到期 {milestones.dueSoon}</span>}
          </>
        ),
      },
      {
        key: 'tasks',
        label: '任务完成率',
        value: tasks.completionRate,
        unit: '%',
        meta: (
          <>
            完成 {tasks.done}/{tasks.total}
            {tasks.overdue > 0 && <span className="is-danger"> · 逾期 {tasks.overdue}</span>}
            {tasks.dueSoon > 0 && <span className="is-warning"> · 临期 {tasks.dueSoon}</span>}
          </>
        ),
      },
      {
        key: 'timesheet',
        label: '本月登记工时',
        value: timesheet.hours,
        unit: 'h',
        meta: (
          <>
            可计费 {hoursText(timesheet.billableMinutes)} · {timesheet.members} 人 · {timesheet.entries} 条
          </>
        ),
      },
      {
        key: 'acceptances',
        label: '交付验收通过率',
        value: acceptances.passRate,
        unit: '%',
        meta: (
          <>
            共 {acceptances.total} 次
            {acceptances.failed > 0 && <span className="is-danger"> · 未通过 {acceptances.failed}</span>}
            {acceptances.conditional > 0 && <span className="is-warning"> · 有条件 {acceptances.conditional}</span>}
          </>
        ),
      },
      {
        key: 'quality',
        label: '项目质检通过率',
        value: quality.passRate,
        unit: '%',
        meta: (
          <>
            共 {quality.total} 次 · 平均分 <b>{quality.avgScore}</b>
          </>
        ),
      },
      {
        key: 'risks',
        label: '风险待办',
        value: risks.pending,
        unit: '项',
        meta: (
          <>
            严重 {risks.critical} · 高 {risks.high} · 处理中 {risks.processing}
          </>
        ),
      },
      {
        key: 'budget',
        label: '项目预算总额',
        value: Math.round(projects.budget / 10000).toLocaleString('zh-CN'),
        unit: '万元',
        meta: (
          <>
            已完成 <b>{projects.completed}</b> 个 · 健康项目 <b>{projects.health.healthy}</b>
          </>
        ),
      },
    ];
  }, [overview]);

  const canReadProjects = canRead('ProjectContract');
  const primaryKpis = ['projects', 'tasks', 'milestones', 'risks'].map((key) => kpis.find((item) => item.key === key)).filter(Boolean) as typeof kpis;
  const secondaryKpis = ['timesheet', 'acceptances', 'quality', 'budget'].map((key) => kpis.find((item) => item.key === key)).filter(Boolean) as typeof kpis;

  return (
    <div className="ops-page ops-vi">
      <OpsPageHeader
        title="项目工作台"
        description="汇总项目健康度、里程碑、任务与本月工时"
      >
        <DatePicker
          picker="month"
          value={period}
          onChange={(value) => value && setPeriod(value)}
          allowClear={false}
        />
        <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
          刷新
        </Button>
        {canReadProjects && (
          <Button type="link" style={{ paddingInline: 4 }} onClick={() => navigate('/operations/projects')}>
            查看项目与合同 <RightOutlined />
          </Button>
        )}
      </OpsPageHeader>

      {loading && !overview ? (
        <Card>
          <div className="ops-board-state"><Spin tip="正在加载项目工作台..." /></div>
        </Card>
      ) : !overview ? (
        <Card><Empty description="暂无工作台数据" /></Card>
      ) : (
        <>
          <div className="ops-kpi-grid ops-kpi-grid--primary">
            {primaryKpis.map((item) => (
              <div className="ops-kpi" key={item.key}>
                <div className="ops-kpi__body">
                  <div className="ops-kpi__label">{item.label}</div>
                  <div className="ops-kpi__value">
                    {item.value}
                    <small>{item.unit}</small>
                  </div>
                  <div className="ops-kpi__meta">{item.meta}</div>
                </div>
              </div>
            ))}
          </div>
          <div className="ops-metric-strip">
            {secondaryKpis.map((item) => (
              <div className="ops-metric-strip__item" key={item.key}>
                <span className="ops-metric-strip__label">{item.label}</span>
                <span className="ops-metric-strip__value">{item.value}<small>{item.unit}</small></span>
                <span className="ops-metric-strip__meta">{item.meta}</span>
              </div>
            ))}
          </div>

          <Row gutter={[16, 16]} align="stretch" className="ops-workspace-main">
            <Col xs={24} xl={17}>
              <div className="ops-main-stack">
              <Card
                title="项目健康度"
                size="small"
                extra={
                  <Space size={8}>
                    <Typography.Text type="secondary">
                      健康 {overview.projects.health.healthy} · 关注 {overview.projects.health.watch} · 风险 {overview.projects.health.at_risk}
                    </Typography.Text>
                    {canReadProjects && (
                      <Button type="link" size="small" style={{ paddingInline: 0 }} onClick={() => navigate('/operations/projects')}>
                        全部项目
                      </Button>
                    )}
                  </Space>
                }
              >
                {overview.projectHealth.length === 0 ? (
                  <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无进行中的项目" />
                ) : (
                  <div className="ops-health-grid">
                    {overview.projectHealth.map((project) => {
                      const health = PROJECT_HEALTH_META[project.health];
                      return (
                        <div
                          key={project.id}
                          className={`ops-health-card is-${project.health}`}
                          onClick={() => (canReadProjects ? openProject(project.id) : undefined)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
                        >
                          <div className="ops-health-head">
                            <div style={{ minWidth: 0 }}>
                              <div className="ops-health-name" title={project.name}>{project.name}</div>
                              <div className="ops-health-sub">
                                {project.code} · {project.customerName}
                              </div>
                            </div>
                            <Tag color={health.color} style={{ marginInlineEnd: 0, flexShrink: 0 }}>{health.label}</Tag>
                          </div>
                          <div className="ops-health-progress">
                            <Progress
                              percent={project.progress}
                              size="small"
                              strokeColor={
                                project.health === 'at_risk'
                                  ? 'var(--ops-danger)'
                                  : project.health === 'done'
                                    ? '#a3abb3'
                                    : 'var(--ops-bar)'
                              }
                            />
                          </div>
                          <div className="ops-health-stats">
                            <div className="ops-health-stat">里程碑<b>{project.milestoneCompleted}/{project.milestoneTotal}</b></div>
                            <div className="ops-health-stat">任务<b>{project.taskDone}/{project.taskTotal}</b></div>
                            <div className="ops-health-stat">
                              逾期任务
                              <b className={project.taskOverdue + project.milestoneOverdue > 0 ? 'is-danger' : undefined}>
                                {project.taskOverdue + project.milestoneOverdue}
                              </b>
                            </div>
                            <div className="ops-health-stat">本月工时<b>{hoursText(project.monthLoggedMinutes)}</b></div>
                          </div>
                          <div className="ops-health-foot">
                            <span>负责人：{project.ownerName || '-'}</span>
                            {project.endDate && <span>截止 {dayjs(project.endDate).format('YYYY-MM-DD')}</span>}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </Card>
              <Card
                className="ops-side-card ops-side-card--fill ops-side-card--milestones"
                title={`近期里程碑（${overview.upcomingMilestones.length}）`}
                size="small"
                extra={<Typography.Text type="secondary">未完成 · 按截止日</Typography.Text>}
              >
                {overview.upcomingMilestones.length === 0 ? (
                  <div className="ops-side-empty">暂无待交付里程碑</div>
                ) : (
                  <div className="ops-list ops-list--grid">
                    {overview.upcomingMilestones.map((item) => {
                      const statusMeta = MILESTONE_STATUS_META[item.status];
                      return (
                        <div
                          key={item.id}
                          className="ops-list-item ops-list-item--compact"
                          style={{ cursor: canReadProjects ? 'pointer' : 'default' }}
                          onClick={() => (canReadProjects ? openProject(item.projectId, 'milestones') : undefined)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
                        >
                          <div className="ops-list-main">
                            <div className="ops-list-title" title={item.name}>{item.name}</div>
                            <div className="ops-list-sub">
                              {item.projectCode ? `${item.projectCode} · ${item.projectName}` : item.projectName}
                            </div>
                          </div>
                          <div className="ops-list-side">
                            <Tag style={{ marginInlineEnd: 0 }} color={statusMeta.color}>{statusMeta.label}</Tag>
                            <span style={item.status === 'overdue' ? { color: 'var(--ops-danger)', fontWeight: 500 } : undefined}>
                              {item.dueDate ? dayjs(item.dueDate).format('MM-DD') : '-'}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </Card>
              </div>
            </Col>
            <Col xs={24} xl={7}>
              <div className="ops-side-stack">
                <Card
                  className="ops-side-card ops-side-card--fill"
                  title={`我的任务（${overview.myTasks.length}）`}
                  size="small"
                  extra={
                    <Typography.Text type="secondary">
                      待办/进行中/评审中 · 按截止日
                    </Typography.Text>
                  }
                >
                  {overview.myTasks.length === 0 ? (
                    <div className="ops-side-empty">暂无待处理任务</div>
                  ) : (
                    <div className="ops-list ops-list--scroll">
                      {overview.myTasks.map((task) => (
                        <div
                          key={task.id}
                          className="ops-list-item"
                          style={{ cursor: canReadProjects ? 'pointer' : 'default' }}
                          onClick={() => (canReadProjects ? openProject(task.projectId, 'tasks') : undefined)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
                        >
                          <div className="ops-list-main">
                            <div className="ops-list-title" title={task.title}>{task.title}</div>
                            <div className="ops-list-sub">{task.projectCode} · {task.projectName}</div>
                          </div>
                          <div className="ops-list-side">
                            <Tag
                              style={{ marginInlineEnd: 0 }}
                              color={task.priority === 'urgent' ? 'red' : task.priority === 'high' ? 'orange' : task.priority === 'medium' ? 'gold' : 'blue'}
                            >
                              {task.priority === 'urgent' ? '紧急' : task.priority === 'high' ? '高' : task.priority === 'medium' ? '中' : '低'}
                            </Tag>
                            {task.dueDate && (
                              <span style={task.overdue ? { color: 'var(--ops-danger)', fontWeight: 500 } : undefined}>
                                {task.overdue ? '逾期 ' : ''}
                                {dayjs(task.dueDate).format('MM-DD')}
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              </div>
            </Col>
          </Row>

          <BoardEmbed
            section="workbench"
            title="项目工作台看板"
            hint={canRead('BiDashboard') ? '内嵌新 BI 中心看板（由管理员在右上角「切换看板」中选择）。' : undefined}
          />
        </>
      )}

      <ProjectDetailDrawer
        open={detailOpen}
        projectId={detailProjectId}
        initialTab={detailTab}
        onClose={() => setDetailOpen(false)}
        onChanged={() => void load()}
      />
    </div>
  );
}
