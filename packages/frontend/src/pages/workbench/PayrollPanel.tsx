import { useState } from 'react';
import { Drawer, Empty, Skeleton, Tag, Tooltip } from 'antd';
import { WalletOutlined } from '@ant-design/icons';
import type { WorkbenchHr } from '../../api';

interface PayrollPanelProps {
  hr: WorkbenchHr | null;
  loading?: boolean;
}

const RATING_COLOR: Record<string, string> = {
  A: 'green',
  B: 'blue',
  C: 'gold',
  D: 'red',
};

function money(value: number): string {
  return `¥${value.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/** 我的薪酬：本月工资明细（含请假扣款）与最近一次绩效 */
export default function PayrollPanel({ hr, loading }: PayrollPanelProps) {
  const [open, setOpen] = useState(false);
  const payroll = hr?.payroll;
  const performance = hr?.performance;
  const items = payroll
    ? [
        { label: '基本工资', value: payroll.baseSalary },
        { label: '加班费', value: payroll.overtime },
        { label: '绩效奖金', value: payroll.bonus },
        {
          label: '请假扣款',
          value: -payroll.leaveDeduction,
          tip: '按请假类型的计薪规则自动核算',
        },
        { label: '其他扣款', value: -payroll.deduction },
        { label: '社保', value: -payroll.insurance },
        { label: '个税', value: -payroll.tax },
      ]
    : [];

  return (
    <section className="wb-card">
      <header className="wb-card__head">
        <span className="wb-card__head-icon">
          <WalletOutlined />
        </span>
        <span className="wb-card__title">我的薪酬</span>
        <div className="wb-card__extra">
          {payroll?.status === 'draft' && (
            <Tag bordered={false} color="gold">
              待确认
            </Tag>
          )}
          <button type="button" className="wb-link" onClick={() => setOpen(true)}>
            明细
          </button>
        </div>
      </header>

      <div className="wb-card__body">
        {loading ? (
          <Skeleton active paragraph={{ rows: 4 }} title={false} />
        ) : !hr?.hasEmployee ? (
          <div className="wb-empty">未绑定员工档案</div>
        ) : !payroll ? (
          <div className="wb-empty">本月工资尚未核算</div>
        ) : (
          <>
            <div className="wb-pay__total">
              <span className="wb-pay__total-label">{payroll.month} 实发</span>
              <span className="wb-pay__total-value">{money(payroll.netSalary)}</span>
            </div>
            <div className="wb-pay__list">
              {items.slice(0, 4).map((item) => (
                <div key={item.label} className="wb-pay__row">
                  <span className="wb-pay__label">
                    {item.label}
                    {item.tip && (
                      <Tooltip title={item.tip}>
                        <i className="wb-pay__tip">?</i>
                      </Tooltip>
                    )}
                  </span>
                  <span
                    className={`wb-pay__value${item.value < 0 ? ' wb-pay__value--minus' : ''}`}
                  >
                    {money(item.value)}
                  </span>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      <footer className="wb-card__foot">
        {performance ? (
          <span>
            最近绩效 {performance.month} · {performance.totalScore} 分
          </span>
        ) : (
          <span>暂无绩效记录</span>
        )}
        {performance && (
          <Tag bordered={false} color={RATING_COLOR[performance.rating] ?? 'default'}>
            {performance.rating}
          </Tag>
        )}
      </footer>

      <Drawer
        title="工资与绩效明细"
        open={open}
        onClose={() => setOpen(false)}
        width={460}
      >
        {!payroll ? (
          <Empty description="本月工资尚未核算" />
        ) : (
          <>
            <div className="wb-pay__total wb-pay__total--drawer">
              <span className="wb-pay__total-label">{payroll.month} 实发工资</span>
              <span className="wb-pay__total-value">{money(payroll.netSalary)}</span>
            </div>
            <div className="wb-pay__list">
              {items.map((item) => (
                <div key={item.label} className="wb-pay__row">
                  <span className="wb-pay__label">
                    {item.label}
                    {item.tip && (
                      <Tooltip title={item.tip}>
                        <i className="wb-pay__tip">?</i>
                      </Tooltip>
                    )}
                  </span>
                  <span
                    className={`wb-pay__value${item.value < 0 ? ' wb-pay__value--minus' : ''}`}
                  >
                    {money(item.value)}
                  </span>
                </div>
              ))}
            </div>
          </>
        )}

        <h4 className="wb-drawer__title">最近绩效</h4>
        {performance ? (
          <>
            <div className="wb-pay__row">
              <span className="wb-pay__label">{performance.month}</span>
              <span className="wb-pay__value">
                {performance.totalScore} 分 · {performance.rating}
              </span>
            </div>
            {Object.entries(performance.scores ?? {}).map(([key, value]) => (
              <div key={key} className="wb-pay__row">
                <span className="wb-pay__label">{key}</span>
                <span className="wb-pay__value">{value}</span>
              </div>
            ))}
          </>
        ) : (
          <Empty description="暂无绩效记录" image={Empty.PRESENTED_IMAGE_SIMPLE} />
        )}
      </Drawer>
    </section>
  );
}
