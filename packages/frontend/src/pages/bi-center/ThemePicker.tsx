import { useState } from 'react';
import { Popover } from 'antd';
import { DownOutlined } from '@ant-design/icons';
import type { BoardTheme } from './themes';
import { BOARD_THEME_GROUPS, getBoardTheme } from './themes';

/** 主题色卡预览：画布底色 + 卡片 + 主色 / 分类色条，直观呈现结构色与色板 */
function ThemePreview({ theme }: { theme: BoardTheme }) {
  const primary = theme.primary || theme.accent;
  return (
    <span className="bic-theme-preview" style={{ background: theme.canvas }}>
      <span
        className="bic-theme-preview-card"
        style={{ background: theme.panel, borderColor: theme.panelBorder }}
      >
        <i style={{ background: primary }} />
        <i style={{ background: theme.palette[1] || primary }} />
        <i style={{ background: theme.palette[3] || primary }} />
      </span>
    </span>
  );
}

/** 看板主题色卡网格（新建看板弹窗与设计器主题下拉共用） */
export function ThemePicker({
  value,
  onChange,
  compact,
}: {
  value: string;
  onChange: (key: string) => void;
  compact?: boolean;
}) {
  return (
    <div
      className={`bic-theme-picker${compact ? ' is-compact' : ''}`}
      role="radiogroup"
      aria-label="看板主题风格"
    >
      {BOARD_THEME_GROUPS.map((group) => (
        <div className="bic-theme-group" key={group.key}>
          <div className="bic-theme-group-title">{group.label}</div>
          <div className="bic-theme-grid">
            {group.themes.map((theme) => {
              const active = theme.key === value;
              return (
                <button
                  key={theme.key}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  data-theme={theme.key}
                  className={`bic-theme-card${active ? ' is-active' : ''}`}
                  onClick={() => onChange(theme.key)}
                  title={`${theme.label} · ${theme.desc}`}
                >
                  <ThemePreview theme={theme} />
                  <span className="bic-theme-meta">
                    <span className="bic-theme-name">{theme.label}</span>
                    <span className="bic-theme-desc">{theme.desc}</span>
                  </span>
                  {active && <span className="bic-theme-check" aria-hidden>已选</span>}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

/** 紧凑主题选择：显示当前主题色卡，点击在浮层中切换（用于看板设计器右栏） */
export function ThemeSelect({
  value,
  onChange,
  width = 168,
}: {
  value: string;
  onChange: (key: string) => void;
  width?: number;
}) {
  const [open, setOpen] = useState(false);
  const current = getBoardTheme(value);
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      trigger="click"
      placement="bottomRight"
      destroyTooltipOnHide
      content={
        <div style={{ width: 344, maxHeight: 460, overflow: 'auto' }}>
          <ThemePicker
            value={value}
            onChange={(key) => {
              onChange(key);
              setOpen(false);
            }}
          />
        </div>
      }
    >
      <button
        type="button"
        className="bic-theme-select"
        style={{ width }}
        data-theme-current={current.key}
        aria-label="切换看板主题风格"
      >
        <ThemePreview theme={current} />
        <span className="bic-theme-select-text">
          <span className="bic-theme-name">{current.label}</span>
          <span className="bic-theme-desc">{current.desc}</span>
        </span>
        <DownOutlined className="bic-theme-select-arrow" />
      </button>
    </Popover>
  );
}
