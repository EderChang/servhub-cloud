import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, Button, Spin, message } from 'antd';
import {
  ApiOutlined,
  AppstoreOutlined,
  BarChartOutlined,
  BulbOutlined,
  ClockCircleOutlined,
  DashboardOutlined,
  DatabaseOutlined,
  FileExcelOutlined,
  FundOutlined,
  LinkOutlined,
  PlusOutlined,
  ReloadOutlined,
  StarFilled,
  StarOutlined,
  TableOutlined,
} from '@ant-design/icons';
import { biCenterApi, errorText } from '../../api/biCenter';
import type { TemplateItem, VisitItem, WorkbenchOverview } from './types';
import { getBoardTheme } from './themes';
import { formatRelative } from './format';
import { chartTypeLabel } from './constants';
import { EmptyHint, resourcePath } from './ui';

const RESOURCE_ICONS: Record<string, React.ReactNode> = {
  connector: <ApiOutlined />,
  table: <TableOutlined />,
  chart: <BarChartOutlined />,
  board: <DashboardOutlined />,
};

const RESOURCE_LABELS: Record<string, string> = {
  connector: '数据源',
  table: '数据集',
  chart: '图表',
  board: '看板',
};

export default function Workbench() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [overview, setOverview] = useState<WorkbenchOverview | null>(null);
  const [templates, setTemplates] = useState<TemplateItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [applying, setApplying] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, tpl] = await Promise.all([biCenterApi.overview(), biCenterApi.templates()]);
      setOverview(ov);
      setTemplates(tpl);
      setError(null);
    } catch (e) {
      setError(errorText(e, '工作台数据加载失败'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openResource = (item: VisitItem) => {
    biCenterApi
      .touchVisit({ resourceType: item.resourceType, resourceId: item.resourceId })
      .catch(() => undefined);
    navigate(resourcePath(item.resourceType, item.resourceId));
  };

  const toggleFavorite = async (item: VisitItem) => {
    try {
      await biCenterApi.touchVisit({
        resourceType: item.resourceType,
        resourceId: item.resourceId,
        favorite: !item.favorite,
      });
      void load();
    } catch (e) {
      message.error(errorText(e, '操作失败'));
    }
  };

  const applyTemplate = async (tpl: TemplateItem) => {
    setApplying(tpl.key);
    try {
      const res = await biCenterApi.applyTemplate(tpl.key);
      message.success(`已套用模板「${tpl.name}」，并生成示例数据集与示例图表`);
      navigate(`/bi-center/boards/${res.boardId}`);
    } catch (e) {
      message.error(errorText(e, '套用模板失败'));
    } finally {
      setApplying(null);
    }
  };

  if (loading && !overview) {
    return (
      <div className="bic-page">
        <div className="bic-loading-block">
          <Spin tip="正在加载 BI 工作台..." />
        </div>
      </div>
    );
  }

  const counts = overview?.counts;
  const stats: Array<{
    key: keyof NonNullable<typeof counts>;
    label: string;
    value: number;
    foot: string;
    to: string;
    green?: boolean;
  }> = [
    { key: 'connectors', label: '数据源', value: counts?.connectors ?? 0, foot: 'MySQL / PostgreSQL / API', to: '/bi-center/connectors' },
    { key: 'tables', label: '数据集', value: counts?.tables ?? 0, foot: '上传文件或数据库导入', to: '/bi-center/tables' },
    { key: 'charts', label: '图表', value: counts?.charts ?? 0, foot: '16 类可视化图表', to: '/bi-center/charts' },
    { key: 'boards', label: '仪表板', value: counts?.boards ?? 0, foot: '多组件自由布局', to: '/bi-center/boards' },
    { key: 'screens', label: '数据大屏', value: counts?.screens ?? 0, foot: '1920 × 1080 大屏', to: '/bi-center/boards?kind=screen', green: true },
    { key: 'shares', label: '分享链接', value: counts?.shares ?? 0, foot: '密码 / 有效期 / 停用', to: '/bi-center/shares', green: true },
  ];

  const recent = overview?.recent ?? [];
  const favorites = overview?.favorites ?? [];
  const recentBoards = overview?.recentBoards ?? [];
  const recentCharts = overview?.recentCharts ?? [];

  return (
    <div className="bic-page">
      <div className="bic-toolbar">
        <div className="bic-toolbar-spacer" />
        <Button icon={<ReloadOutlined />} onClick={load} loading={loading}>刷新</Button>
        <Button icon={<BulbOutlined />} onClick={() => navigate('/bi-center/insight')}>数据洞察</Button>
        <Button icon={<AppstoreOutlined />} onClick={() => navigate('/bi-center/boards?create=1')}>新建看板</Button>
        <Button icon={<PlusOutlined />} onClick={() => navigate('/bi-center/charts?create=1')}>新建图表</Button>
        <Button type="primary" icon={<DatabaseOutlined />} onClick={() => navigate('/bi-center/tables?upload=1')}>上传数据</Button>
      </div>

      {error && (
        <Alert
          type="error"
          showIcon
          message={error}
          action={<Button size="small" onClick={load}>重试</Button>}
        />
      )}

      <div className="bic-stat-grid">
        {stats.map((item) => (
          <button
            key={item.key}
            type="button"
            className={`bic-stat-card${item.green ? ' is-green' : ''}`}
            onClick={() => navigate(item.to)}
          >
            <span className="bic-stat-label">{item.label}</span>
            <span className="bic-stat-value">{item.value}</span>
            <span className="bic-stat-foot" title={item.foot}>{item.foot}</span>
          </button>
        ))}
      </div>

      <div className="bic-section">
        <div className="bic-section-head">
          <div className="bic-section-title">
            模板中心
            <span className="bic-section-desc">一键套用示例模板；首次套用会自动生成示例数据集「示例数据 · 门店销售」与 7 个示例图表</span>
          </div>
        </div>
        <div className="bic-template-grid">
          {templates.map((tpl) => {
            const theme = getBoardTheme(tpl.theme);
            return (
              <div className="bic-template-card" key={tpl.key}>
                <div
                  className={`bic-template-preview${theme.dark ? ' is-dark' : ''}`}
                  style={{ background: theme.canvas, color: theme.palette[0] }}
                >
                  <i style={{ color: theme.palette[0] }} />
                  <i style={{ color: theme.palette[1] }} />
                  <i style={{ color: theme.palette[2] }} />
                </div>
                <div className="bic-template-head">
                  <span className="bic-template-name">{tpl.name}</span>
                  <span className={`bic-tag${tpl.kind === 'screen' ? ' is-green' : ' is-primary'}`}>
                    {tpl.kind === 'screen' ? '数据大屏' : '仪表板'}
                  </span>
                  <span className="bic-tag">{tpl.width} × {tpl.height}</span>
                </div>
                <div className="bic-template-desc">{tpl.description}</div>
                <div className="bic-template-foot">
                  <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                    {tpl.tags.map((tag) => <span className="bic-tag" key={tag}>{tag}</span>)}
                  </div>
                  <Button
                    size="small"
                    type="primary"
                    loading={applying === tpl.key}
                    disabled={Boolean(applying) && applying !== tpl.key}
                    onClick={() => applyTemplate(tpl)}
                  >
                    套用模板
                  </Button>
                </div>
              </div>
            );
          })}
          {templates.length === 0 && (
            <div className="bic-card" style={{ gridColumn: '1 / -1' }}>
              <EmptyHint text="暂无可用模板" />
            </div>
          )}
        </div>
      </div>

      <div className="bic-workbench-grid">
        <div className="bic-card" style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: 14 }}>
          <div className="bic-section">
            <div className="bic-section-head">
              <div className="bic-section-title">
                <ClockCircleOutlined style={{ color: 'var(--bic-primary)' }} />
                最近使用
              </div>
            </div>
            {recent.length === 0 ? (
              <EmptyHint text="还没有最近使用的资源。打开数据集、图表或看板后会记录在这里。" />
            ) : (
              <div className="bic-recent-list">
                {recent.map((item) => (
                  <div
                    key={item.id}
                    className="bic-recent-item"
                    role="button"
                    tabIndex={0}
                    onClick={() => openResource(item)}
                    onKeyDown={(e) => { if (e.key === 'Enter') openResource(item); }}
                  >
                    <span className="bic-recent-icon">{RESOURCE_ICONS[item.resourceType] ?? <FileExcelOutlined />}</span>
                    <span className="bic-recent-main">
                      <span className="bic-recent-name">{item.name}</span>
                      <span className="bic-recent-sub">{RESOURCE_LABELS[item.resourceType] ?? '资源'} · {item.subtitle}</span>
                    </span>
                    <span className="bic-recent-time">{formatRelative(item.visitedAt)}</span>
                    <button
                      type="button"
                      className={`bic-fav-btn${item.favorite ? ' is-active' : ''}`}
                      title={item.favorite ? '取消收藏' : '收藏'}
                      onClick={(e) => { e.stopPropagation(); void toggleFavorite(item); }}
                    >
                      {item.favorite ? <StarFilled /> : <StarOutlined />}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bic-section">
            <div className="bic-section-head">
              <div className="bic-section-title">
                <StarOutlined style={{ color: '#e8a400' }} />
                我的收藏
              </div>
            </div>
            {favorites.length === 0 ? (
              <EmptyHint text="点击最近使用右侧的星标即可收藏常用资源。" />
            ) : (
              <div className="bic-recent-list">
                {favorites.map((item) => (
                  <div
                    key={item.id}
                    className="bic-recent-item"
                    role="button"
                    tabIndex={0}
                    onClick={() => openResource(item)}
                    onKeyDown={(e) => { if (e.key === 'Enter') openResource(item); }}
                  >
                    <span className="bic-recent-icon">{RESOURCE_ICONS[item.resourceType] ?? <FileExcelOutlined />}</span>
                    <span className="bic-recent-main">
                      <span className="bic-recent-name">{item.name}</span>
                      <span className="bic-recent-sub">{RESOURCE_LABELS[item.resourceType] ?? '资源'} · {item.subtitle}</span>
                    </span>
                    <button
                      type="button"
                      className="bic-fav-btn is-active"
                      title="取消收藏"
                      onClick={(e) => { e.stopPropagation(); void toggleFavorite(item); }}
                    >
                      <StarFilled />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="bic-dual-lists">
          <div className="bic-card" style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 14 }}>
            <div className="bic-section-head">
              <div className="bic-section-title"><DashboardOutlined style={{ color: 'var(--bic-primary)' }} />最近更新的看板</div>
              <Button type="link" size="small" onClick={() => navigate('/bi-center/boards')}>全部</Button>
            </div>
            {recentBoards.length === 0 ? (
              <EmptyHint text="暂无看板" />
            ) : (
              <div className="bic-recent-list">
                {recentBoards.map((board) => (
                  <div
                    key={board.id}
                    className="bic-recent-item"
                    role="button"
                    tabIndex={0}
                    onClick={() => navigate(`/bi-center/boards/${board.id}`)}
                    onKeyDown={(e) => { if (e.key === 'Enter') navigate(`/bi-center/boards/${board.id}`); }}
                  >
                    <span className="bic-recent-icon"><FundOutlined /></span>
                    <span className="bic-recent-main">
                      <span className="bic-recent-name">{board.name}</span>
                      <span className="bic-recent-sub">
                        {board.kind === 'screen' ? '数据大屏' : '仪表板'} · {board.publishedAt ? '已发布' : '草稿'}
                      </span>
                    </span>
                    <span className="bic-recent-time">{formatRelative(board.updatedAt)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bic-card" style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 14 }}>
            <div className="bic-section-head">
              <div className="bic-section-title"><BarChartOutlined style={{ color: 'var(--bic-primary)' }} />最近更新的图表</div>
              <Button type="link" size="small" onClick={() => navigate('/bi-center/charts')}>全部</Button>
            </div>
            {recentCharts.length === 0 ? (
              <EmptyHint text="暂无图表" />
            ) : (
              <div className="bic-recent-list">
                {recentCharts.map((chart) => (
                  <div
                    key={chart.id}
                    className="bic-recent-item"
                    role="button"
                    tabIndex={0}
                    onClick={() => navigate(`/bi-center/charts/${chart.id}`)}
                    onKeyDown={(e) => { if (e.key === 'Enter') navigate(`/bi-center/charts/${chart.id}`); }}
                  >
                    <span className="bic-recent-icon"><BarChartOutlined /></span>
                    <span className="bic-recent-main">
                      <span className="bic-recent-name">{chart.name}</span>
                      <span className="bic-recent-sub">{chartTypeLabel(chart.chartType)}</span>
                    </span>
                    <span className="bic-recent-time">{formatRelative(chart.updatedAt)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="bic-inline-note">
        提示：分享链接仅展示看板“已发布”的快照版本，修改草稿不会影响已分享的页面；需要更新时请重新发布。
        <LinkOutlined style={{ marginLeft: 6 }} />
        <a onClick={() => navigate('/bi-center/shares')} style={{ marginLeft: 4 }} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}>前往分享管理</a>
      </div>
    </div>
  );
}
