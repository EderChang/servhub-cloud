import { Button, DatePicker, Space, Radio } from 'antd';
import { ReloadOutlined, CloudUploadOutlined } from '@ant-design/icons';
import type { ReactNode } from 'react';
import dayjs, { Dayjs } from 'dayjs';
import FieldFilter, { type FilterCondition } from './FieldFilter';
import ServhubSelect from '../../../components/ServhubSelect';

const { RangePicker } = DatePicker;

export type PeriodType = 'daily' | 'weekly' | 'monthly';

interface FilterBarProps {
  periodType: PeriodType;
  onPeriodTypeChange: (type: PeriodType) => void;
  dateRange: [Dayjs, Dayjs] | null;
  onDateRangeChange: (range: [Dayjs, Dayjs] | null) => void;
  shops: Array<{ value: string; label: string }>;
  selectedShop: string;
  onShopChange: (shop: string) => void;
  datasetOptions: Array<{ value: string; label: string }>;
  selectedDataset: string;
  onDatasetChange: (dataset: string) => void;
  onUploadClick: () => void;
  onRefresh?: () => void;
  loading?: boolean;
  filterFields?: Array<{ value: string; label: string; type?: 'number' | 'string' }>;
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
  shops,
  selectedShop,
  onShopChange,
  datasetOptions,
  selectedDataset,
  onDatasetChange,
  onUploadClick,
  onRefresh,
  loading = false,
  filterFields = [],
  activeFilters = [],
  onFiltersChange,
  extraActions,
  trailingAction,
}: FilterBarProps) {
  return (
    <div
      className="bi-filter-toolbar"
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'nowrap',
        gap: 12,
        marginBottom: 16,
      }}
    >
      <Space size="middle" wrap={false} style={{ flexWrap: 'nowrap' }}>
        <Radio.Group
          value={periodType}
          onChange={(e) => onPeriodTypeChange(e.target.value)}
          buttonStyle="solid"
        >
          {PERIOD_OPTIONS.map((opt) => (
            <Radio.Button key={opt.value} value={opt.value}>
              {opt.label}
            </Radio.Button>
          ))}
        </Radio.Group>

        <RangePicker
          value={dateRange}
          onChange={(v) => onDateRangeChange(v as [Dayjs, Dayjs] | null)}
          allowClear
          presets={DATE_PRESETS}
        />

        <ServhubSelect
          value={selectedShop}
          onChange={onShopChange}
          style={{ minWidth: 180 }}
          showSearch
          optionFilterProp="label"
          placeholder="选择店铺"
          options={shops}
        />

        <ServhubSelect
          value={selectedDataset}
          onChange={onDatasetChange}
          style={{ minWidth: 180 }}
          showSearch
          optionFilterProp="label"
          allowClear
          placeholder="全部数据集（汇总）"
          options={datasetOptions}
        />

        {filterFields.length > 0 && (
          <FieldFilter
            fields={filterFields}
            value={activeFilters}
            onChange={onFiltersChange}
            compact
          />
        )}
      </Space>

      <Space size="small" style={{ flexShrink: 0 }}>
        {extraActions}
        {onRefresh && (
          <Button icon={<ReloadOutlined />} onClick={onRefresh} loading={loading}>
            刷新
          </Button>
        )}
        <Button icon={<CloudUploadOutlined />} type="primary" onClick={onUploadClick}>
          上传数据
        </Button>
        {trailingAction}
      </Space>
    </div>
  );
}
