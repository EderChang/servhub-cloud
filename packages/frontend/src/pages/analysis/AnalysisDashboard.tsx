import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Button,
  DatePicker,
  Row,
  Select,
  Space,
  Tabs,
  message,
} from 'antd';
import {
  CameraOutlined,
  LineChartOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SettingOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { teamsApi } from '../../api';
import type { AnalysisQueryParams } from '../../api/analysis';
import { tabStore } from '../../components/PageTabs';
import OverviewPanel from './components/OverviewPanel';
import SlaPanel from './components/SlaPanel';
import DurationPanel from './components/DurationPanel';
import SlicePanel from './components/SlicePanel';
import FlowPanel from './components/FlowPanel';
import TimeSeriesPanel from './components/TimeSeriesPanel';
import EmployeePanel from './components/EmployeePanel';
import ServiceReports from '../livechat/ServiceReports';
import WorkHoursSettingsModal from './components/WorkHoursSettingsModal';
import KpiSettingsModal from './components/KpiSettingsModal';
import SlaPolicySettingsModal from './components/SlaPolicySettingsModal';
import type { ViewKey } from './kpiCatalog';

const { RangePicker } = DatePicker;

interface TeamOption {
  id: string;
  name: string;
}

const TAB_LABELS: Record<string, string> = {
  overview: '概览',
  sla: 'SLA 达标',
  duration: '全链路时长',
  slice: '工单切片',
  flow: '流转效率',
  timeseries: '时序负载',
  employee: '员工能效',
  service: '在线客服',
};

function snapshotEscape(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char] || char));
}

export default function AnalysisDashboard() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = (() => {
    const t = searchParams.get('tab');
    if (t && TAB_LABELS[t]) return t;
    if (t === 'settings') return 'overview';
    return 'overview';
  })();
  const [dateRange, setDateRange] = useState<[dayjs.Dayjs, dayjs.Dayjs]>([
    dayjs().subtract(30, 'day'),
    dayjs(),
  ]);

  // 进入分析看板页面时设置标签页标题
  useEffect(() => {
    tabStore.setPathLabel('/analysis', '项目效能看板');
  }, []);
  const [teamId, setTeamId] = useState<string | undefined>();
  const [teams, setTeams] = useState<TeamOption[]>([]);
  const [activeTab, setActiveTab] = useState<string>(initialTab);
  const [refreshKey, setRefreshKey] = useState(0);
  const [workHoursOpen, setWorkHoursOpen] = useState(searchParams.get('tab') === 'settings');
  const [kpiSettingsOpen, setKpiSettingsOpen] = useState(false);
  const [slaPolicyOpen, setSlaPolicyOpen] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);

  // 监听 tab URL 参数变化
  useEffect(() => {
    const t = searchParams.get('tab');
    if (!t) return;
    if (t === 'settings') {
      setWorkHoursOpen(true);
    } else if (TAB_LABELS[t]) {
      setActiveTab(t);
    }
  }, [searchParams]);

  const onTabChange = (key: string) => {
    setActiveTab(key);
    const next = new URLSearchParams(searchParams.toString());
    if (key) next.set('tab', key);
    else next.delete('tab');
    setSearchParams(next, { replace: true });
  };

  const openWorkHoursSettings = () => {
    setWorkHoursOpen(true);
    const next = new URLSearchParams(searchParams.toString());
    next.set('tab', 'settings');
    setSearchParams(next, { replace: true });
  };

  const closeWorkHoursSettings = () => {
    setWorkHoursOpen(false);
    const next = new URLSearchParams(searchParams.toString());
    if (next.get('tab') === 'settings') {
      next.delete('tab');
      setSearchParams(next, { replace: true });
    }
  };

  const openKpiSettings = () => {
    setKpiSettingsOpen(true);
  };

  const closeKpiSettings = () => {
    setKpiSettingsOpen(false);
  };

  // 加载团队列表
  useEffect(() => {
    let active = true;
    teamsApi
      .list({ page: 1, pageSize: 200 })
      .then((res) => {
        if (!active) return;
        setTeams(
          (res.items ?? []).map((t) => ({ id: t.id, name: t.name })),
        );
      })
      .catch(() => {
        if (active) setTeams([]);
      });
    return () => {
      active = false;
    };
  }, []);

  const queryParams: AnalysisQueryParams = useMemo(
    () => ({
      startDate: dateRange?.[0]?.format('YYYY-MM-DD'),
      endDate: dateRange?.[1]?.format('YYYY-MM-DD'),
      teamId: teamId || undefined,
    }),
    [dateRange, teamId],
  );

  const handleRefresh = () => setRefreshKey((k) => k + 1);

  const handleExportSnapshot = () => {
    const source = contentRef.current;
    if (!source) {
      message.warning('看板尚未渲染完成');
      return;
    }
    try {
      const clone = source.cloneNode(true) as HTMLElement;

      // 将 ECharts canvas 转为静态图片，保证快照所见即所得
      const sourceCanvases = Array.from(source.querySelectorAll('canvas'));
      const clonedCanvases = Array.from(clone.querySelectorAll('canvas'));
      sourceCanvases.forEach((canvas, index) => {
        const clonedCanvas = clonedCanvases[index];
        if (!clonedCanvas) return;
        try {
          const image = document.createElement('img');
          image.src = canvas.toDataURL('image/png');
          image.alt = '数据图表';
          image.style.cssText =
            clonedCanvas.getAttribute('style') ||
            'width:100%;height:100%;object-fit:contain;';
          image.style.maxWidth = '100%';
          clonedCanvas.replaceWith(image);
        } catch {
          clonedCanvas.remove();
        }
      });

      // 移除交互元素
      clone
        .querySelectorAll('button, .ant-tabs-nav-operations, .ant-spin-container')
        .forEach((el) => {
          if (el.tagName.toLowerCase() === 'button') el.remove();
        });

      const width = Math.ceil(source.getBoundingClientRect().width);
      const documentStyles = Array.from(document.styleSheets)
        .map((sheet) => {
          try {
            return Array.from(sheet.cssRules).map((rule) => rule.cssText).join('\n');
          } catch {
            return '';
          }
        })
        .join('\n');
      const theme = document.documentElement.getAttribute('data-theme') || 'light';
      const tabLabel = TAB_LABELS[activeTab] ?? '项目效能分析';
      const rangeText = `${dateRange?.[0]?.format('YYYY-MM-DD')} ~ ${dateRange?.[1]?.format('YYYY-MM-DD')}`;
      const teamName = teams.find((t) => t.id === teamId)?.name ?? '全部团队';
      const header = `<div style="padding:0 4px 12px;border-bottom:1px solid #f0f0f0;margin-bottom:12px">
        <div style="font-size:18px;font-weight:600">${snapshotEscape(tabLabel)} - 项目效能分析</div>
        <div style="color:#8c8c8c;font-size:12px;margin-top:4px">统计区间：${snapshotEscape(rangeText)} ｜ 团队：${snapshotEscape(teamName)} ｜ 生成时间：${dayjs().format('YYYY-MM-DD HH:mm:ss')}</div>
      </div>`;
      const html = `<!doctype html>
<html lang="zh-CN" data-theme="${snapshotEscape(theme)}">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${snapshotEscape(tabLabel)} - 项目效能分析快照</title>
<style>
${documentStyles}
html,body{margin:0;min-width:${width}px;background:#f0f2f5;overflow:auto}
body{padding:16px;font-family:"PingFang SC","Microsoft YaHei","微软雅黑","Noto Sans CJK SC","Source Han Sans SC",Arial,sans-serif}
.ant-tabs-nav{pointer-events:none!important}
.ant-tabs-tab{pointer-events:none!important}
.ant-table-cell{pointer-events:none!important}
</style>
</head>
<body>${header}${clone.outerHTML}</body>
</html>`;
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
      const url = window.URL.createObjectURL(blob as unknown as Blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `analysis_${activeTab}_snapshot_${dayjs().format('YYYYMMDD_HHmmss')}.html`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
      message.success('看板快照已导出');
    } catch (error) {
      console.error('导出看板快照失败', error);
      message.error('导出快照失败');
    }
  };

  const tabItems = [
    { key: 'overview', label: TAB_LABELS.overview, children: <OverviewPanel queryParams={queryParams} refreshKey={refreshKey} /> },
    { key: 'sla', label: TAB_LABELS.sla, children: <SlaPanel queryParams={queryParams} refreshKey={refreshKey} /> },
    { key: 'duration', label: TAB_LABELS.duration, children: <DurationPanel queryParams={queryParams} refreshKey={refreshKey} /> },
    { key: 'slice', label: TAB_LABELS.slice, children: <SlicePanel queryParams={queryParams} refreshKey={refreshKey} /> },
    { key: 'flow', label: TAB_LABELS.flow, children: <FlowPanel queryParams={queryParams} refreshKey={refreshKey} /> },
    { key: 'timeseries', label: TAB_LABELS.timeseries, children: <TimeSeriesPanel queryParams={queryParams} refreshKey={refreshKey} /> },
    { key: 'employee', label: TAB_LABELS.employee, children: <EmployeePanel queryParams={queryParams} refreshKey={refreshKey} /> },
    {
      key: 'service',
      label: TAB_LABELS.service,
      children: (
        <ServiceReports
          from={dateRange[0].startOf('day').toISOString()}
          to={dateRange[1].endOf('day').toISOString()}
          embedded
        />
      ),
    },
  ];

  return (
    <div style={{ padding: '20px 20px 12px' }}>
      <Row justify="end" align="middle" style={{ marginBottom: 16 }}>
        <Space wrap>
          <RangePicker
            value={dateRange}
            onChange={(v) => {
              if (v && v[0] && v[1]) {
                setDateRange([v[0], v[1]]);
              }
            }}
          />
          <Select
            style={{ width: 180 }}
            placeholder="选择团队"
            allowClear
            value={teamId}
            onChange={setTeamId}
            options={teams.map((t) => ({ label: t.name, value: t.id }))}
          />
          <Button icon={<ReloadOutlined />} onClick={handleRefresh}>
            刷新
          </Button>
          <Button icon={<CameraOutlined />} onClick={handleExportSnapshot}>
            导出快照
          </Button>
          <Button icon={<SettingOutlined />} onClick={openWorkHoursSettings}>
            工作时间设置
          </Button>
          <Button icon={<SafetyCertificateOutlined />} onClick={() => setSlaPolicyOpen(true)}>
            SLA 策略设置
          </Button>
          <Button icon={<LineChartOutlined />} onClick={openKpiSettings}>
            指标设置
          </Button>
        </Space>
      </Row>
      <div ref={contentRef}>
        <Tabs
          activeKey={activeTab}
          onChange={onTabChange}
          items={tabItems}
          destroyOnHidden={false}
        />
      </div>
      <WorkHoursSettingsModal
        open={workHoursOpen}
        onClose={closeWorkHoursSettings}
        onSaved={() => {
          closeWorkHoursSettings();
          handleRefresh();
        }}
      />
      <KpiSettingsModal
        open={kpiSettingsOpen}
        viewKey={(activeTab === 'service' ? 'overview' : activeTab) as ViewKey}
        onClose={closeKpiSettings}
        onSaved={() => {
          closeKpiSettings();
          handleRefresh();
        }}
      />
      <SlaPolicySettingsModal
        open={slaPolicyOpen}
        onClose={() => setSlaPolicyOpen(false)}
        teams={teams}
        onSaved={() => handleRefresh()}
      />
    </div>
  );
}
