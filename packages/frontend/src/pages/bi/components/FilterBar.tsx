import { Button, DatePicker, Radio, Tooltip } from 'antd';
import {
  ApartmentOutlined,
  CalendarOutlined,
  CloudUploadOutlined,
  CustomerServiceOutlined,
  DatabaseOutlined,
  ReloadOutlined,
  ShopOutlined,
} from '@ant-design/icons';
import type { ReactNode } from 'react';
import dayjs, { Dayjs } from 'dayjs';
import FieldFilter, { type FilterCondition, type FilterField, type FilterOptionsLoader } from './FieldFilter';
import ServhubSelect from '../../../components/ServhubSelect';

const { RangePicker } = DatePicker;

export type PeriodType = 'daily' | 'weekly' | 'monthly';

interface FilterBarProps {
  periodType: PeriodType;
  onPeriodTypeChange: (type: PeriodType) => void;
  dateRange: [Dayjs, Dayjs] | null;
  onDateRangeChange: (range: [Dayjs, Dayjs] | null) => void;
  projects?: Array<{ value: string; label: string }>;
  selectedProject: string;
  onProjectChange: (project: string) => void;
  shops: Array<{ value: string; label: string }>;
  selectedShop: string;
  onShopChange: (shop: string) => void;
  /** 客服看板：按客服维度筛选（客服名称来自表格列或维度映射） */
  agents?: Array<{ value: string; label: string }>;
  selectedAgent?: string;
  onAgentChange?: (agent: string) => void;
  datasetOptions: Array<{ value: string; label: string }>;
  selectedDataset: string;
  onDatasetChange: (dataset: string) => void;
  onUploadClick: () => void;
  onRefresh?: () => void;
  loading?: boolean;
  filterFields?: FilterField[];
  loadFilterOptions?: FilterOptionsLoader;
  activeFilters?: FilterCondition[];
  onFiltersChange?: (filters: FilterCondition[]) => void;
  extraActions?: React.ReactNode;
  trailingAction?: ReactNode;
}

const PERIOD_OPTIONS = [
  { label: '日', value: 'daily' as const },
  { label: '周', value: 'weekly' as const },
  { label: '月', value: 'monthly' as const },
];

const today = dayjs();
const thisWeekStart = today.subtract((today.day() + 6) % 7, 'day').startOf('day');

const DATE_PRESETS = [
  { label: '近7天', value: [today.subtract(6, 'day'), today] as [Dayjs, Dayjs] },
  { label: '近14天', value: [today.subtract(13, 'day'), today] as [Dayjs, Dayjs] },
  { label: '近30天', value: [today.subtract(29, 'day'), today] as [Dayjs, Dayjs] },
  { label: '近90天', value: [today.subtract(89, 'day'), today] as [Dayjs, Dayjs] },
  { label: '本周', value: [thisWeekStart, thisWeekStart.add(6, 'day').endOf('day')] as [Dayjs, Dayjs] },
  { label: '本月', value: [today.startOf('month'), today.endOf('month')] as [Dayjs, Dayjs] },
  { label: '上月', value: [today.subtract(1, 'month').startOf('month'), today.subtract(1, 'month').endOf('month')] as [Dayjs, Dayjs] },
];

export default function FilterBar({
  periodType,
  onPeriodTypeChange,
  dateRange,
  onDateRangeChange,
  projects = [],
  selectedProject,
  onProjectChange,
  shops,
  selectedShop,
  onShopChange,
  agents = [],
  selectedAgent = '',
  onAgentChange,
  datasetOptions,
  selectedDataset,
  onDatasetChange,
  onUploadClick,
  onRefresh,
  loading = false,
  filterFields = [],
  loadFilterOptions,
  activeFilters = [],
  onFiltersChange,
  extraActions,
  trailingAction,
}: FilterBarProps) {
  return (
    <section className="bi-filter-toolbar" aria-label="分析条件与看板操作">
      <div className="bi-filter-toolbar-heading">
        <div>
          <strong>分析条件</strong>
          <span>调整范围后，全部指标和图表会同步更新</span>
        </div>
        {activeFilters.length > 0 && (
          <span className="bi-filter-active-count">已启用 {activeFilters.length} 个字段筛选</span>
        )}
      </div>

      <div className="bi-filter-toolbar-content">
        <div className="bi-filter-fields">
          <label className="bi-filter-field bi-filter-field-period">
            <span className="bi-filter-label">统计粒度</span>
            <Radio.Group
              value={periodType}
              onChange={(event) => onPeriodTypeChange(event.target.value as PeriodType)}
              optionType="button"
              buttonStyle="solid"
              options={PERIOD_OPTIONS}
            />
          </label>

          <label className="bi-filter-field bi-filter-field-date">
            <span className="bi-filter-label"><CalendarOutlined /> 日期范围</span>
            <RangePicker
              value={dateRange}
              onChange={(value) => onDateRangeChange(value as [Dayjs, Dayjs] | null)}
              allowClear
              presets={DATE_PRESETS}
            />
          </label>

          {projects.length > 0 && (
            <label className="bi-filter-field bi-filter-field-project">
              <span className="bi-filter-label"><ApartmentOutlined /> 项目</span>
              <ServhubSelect
                value={selectedProject}
                onChange={onProjectChange}
                showSearch
                optionFilterProp="label"
                placeholder="选择项目"
                options={projects}
              />
            </label>
          )}

          <label className="bi-filter-field bi-filter-field-shop">
            <span className="bi-filter-label"><ShopOutlined /> 分析店铺</span>
            <ServhubSelect
              value={selectedShop}
              onChange={onShopChange}
              showSearch
              optionFilterProp="label"
              placeholder="选择店铺"
              options={shops}
            />
          </label>

          {agents.length > 0 && (
            <label className="bi-filter-field bi-filter-field-agent">
              <span className="bi-filter-label"><CustomerServiceOutlined /> 分析客服</span>
              <ServhubSelect
                value={selectedAgent}
                onChange={(value?: string) => onAgentChange?.(value || '')}
                showSearch
                optionFilterProp="label"
                allowClear
                placeholder="全部客服"
                options={agents}
              />
            </label>
          )}

          <label className="bi-filter-field bi-filter-field-dataset">
            <span className="bi-filter-label"><DatabaseOutlined /> 数据集</span>
            <ServhubSelect
              value={selectedDataset}
              onChange={onDatasetChange}
              showSearch
              optionFilterProp="label"
              allowClear
              placeholder="全部数据集（汇总）"
              options={datasetOptions}
            />
          </label>

          {filterFields.length > 0 && (
            <div className="bi-filter-field bi-filter-field-advanced">
              <span className="bi-filter-label">高级条件</span>
              <FieldFilter
                fields={filterFields}
                value={activeFilters}
                onChange={onFiltersChange}
                compact
                loadOptions={loadFilterOptions}
              />
            </div>
          )}
        </div>

        <div className="bi-filter-actions">
          {extraActions}
          {trailingAction}
          {onRefresh && (
            <Tooltip title="刷新数据">
              <Button
                icon={<ReloadOutlined />}
                onClick={onRefresh}
                loading={loading}
                aria-label="刷新数据"
              />
            </Tooltip>
          )}
          <Button icon={<CloudUploadOutlined />} type="primary" onClick={onUploadClick}>
            上传数据
          </Button>
        </div>
      </div>
    </section>
  );
}
