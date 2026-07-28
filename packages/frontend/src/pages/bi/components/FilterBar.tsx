import { Button, Select, DatePicker, Space, Radio } from 'antd';
import { ReloadOutlined, CloudUploadOutlined, SettingOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import dayjs, { Dayjs } from 'dayjs';
import FieldFilter, { type FilterCondition } from './FieldFilter';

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
  onUploadClick: () => void;
  onRefresh?: () => void;
  loading?: boolean;
  /** 可选筛选字段列表 */
  filterFields?: Array<{ value: string; label: string; type?: 'number' | 'string' }>;
  /** 当前活跃的字段筛选条件 */
  activeFilters?: FilterCondition[];
  onFiltersChange?: (filters: FilterCondition[]) => void;
  /** 右侧额外操作按钮 */
  extraActions?: React.ReactNode;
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
  onUploadClick,
  onRefresh,
  loading = false,
  filterFields = [],
  activeFilters = [],
  onFiltersChange,
  extraActions,
}: FilterBarProps) {
  const navigate = useNavigate();

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: 12,
        marginBottom: 16,
      }}
    >
      <Space size="middle" wrap>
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

        <Select
          value={selectedShop}
          onChange={onShopChange}
          style={{ width: 180 }}
          showSearch
          optionFilterProp="label"
          placeholder="选择店铺"
          options={shops}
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

      <Space size="small">
        {extraActions}
        {onRefresh && (
          <Button icon={<ReloadOutlined />} onClick={onRefresh} loading={loading}>
            刷新
          </Button>
        )}
        <Button icon={<CloudUploadOutlined />} type="primary" onClick={onUploadClick}>
          上传数据
        </Button>
        <Button icon={<SettingOutlined />} onClick={() => navigate('/bi/config')}>
          配置
        </Button>
      </Space>
    </div>
  );
}
