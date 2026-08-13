import { useEffect, useMemo, useState } from 'react';
import {
  Button,
  DatePicker,
  Row,
  Select,
  Space,
  Tabs,
  Typography,
} from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { teamsApi } from '../../api';
import type { AnalysisQueryParams } from '../../api/analysis';
import OverviewPanel from './components/OverviewPanel';
import SlaPanel from './components/SlaPanel';
import DurationPanel from './components/DurationPanel';
import SlicePanel from './components/SlicePanel';
import FlowPanel from './components/FlowPanel';
import TimeSeriesPanel from './components/TimeSeriesPanel';

const { RangePicker } = DatePicker;
const { Title } = Typography;

interface TeamOption {
  id: string;
  name: string;
}

export default function AnalysisDashboard() {
  const [dateRange, setDateRange] = useState<[dayjs.Dayjs, dayjs.Dayjs]>([
    dayjs().subtract(30, 'day'),
    dayjs(),
  ]);
  const [teamId, setTeamId] = useState<string | undefined>();
  const [teams, setTeams] = useState<TeamOption[]>([]);
  const [activeTab, setActiveTab] = useState('overview');
  const [refreshKey, setRefreshKey] = useState(0);

  // 加载团队列表
  useEffect(() => {
    let active = true;
    teamsApi
      .list({ page: 1, pageSize: 1000 })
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

  const tabItems = [
    {
      key: 'overview',
      label: '概览',
      children: <OverviewPanel queryParams={queryParams} refreshKey={refreshKey} />,
    },
    {
      key: 'sla',
      label: 'SLA 达标',
      children: <SlaPanel queryParams={queryParams} refreshKey={refreshKey} />,
    },
    {
      key: 'duration',
      label: '全链路时长',
      children: <DurationPanel queryParams={queryParams} refreshKey={refreshKey} />,
    },
    {
      key: 'slice',
      label: '工单切片',
      children: <SlicePanel queryParams={queryParams} refreshKey={refreshKey} />,
    },
    {
      key: 'flow',
      label: '流转效率',
      children: <FlowPanel queryParams={queryParams} refreshKey={refreshKey} />,
    },
    {
      key: 'timeseries',
      label: '时序负载',
      children: <TimeSeriesPanel queryParams={queryParams} refreshKey={refreshKey} />,
    },
  ];

  return (
    <div style={{ padding: '20px 20px 12px' }}>
      <Row justify="space-between" align="middle" style={{ marginBottom: 16 }}>
        <Title level={4} style={{ margin: 0 }}>
          客服效能分析
        </Title>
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
        </Space>
      </Row>
      <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        items={tabItems}
        destroyInactiveTabPane={false}
      />
    </div>
  );
}
