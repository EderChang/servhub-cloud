import { CHART_TYPE_GROUPS, CHART_TYPE_META } from './constants';
import type { ChartType } from './types';
import ChartTypeIcon from './ChartTypeIcon';

/** 图表类型选择网格：按分组展示所有数据图表类型 */
export default function ChartTypePicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (type: ChartType) => void;
}) {
  return (
    <div>
      {CHART_TYPE_GROUPS.map((group) => (
        <div key={group.label}>
          <div className="bic-chart-type-group-title">{group.label}</div>
          <div className="bic-chart-type-grid">
            {group.types.map((type) => {
              const meta = CHART_TYPE_META[type];
              return (
                <button
                  type="button"
                  key={type}
                  className={`bic-chart-type${value === type ? ' is-active' : ''}`}
                  title={meta.desc}
                  onClick={() => onChange(type)}
                >
                  <ChartTypeIcon type={type} size={22} />
                  <span>{meta.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
